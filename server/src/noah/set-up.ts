import { z } from "@kampusone/contracts";
import { sql } from "drizzle-orm";
import { resolveAdminScope } from "../lib/admin-access";
import { database, firstRow } from "../lib/database";
import { accountParts, hasPart, partWords, type AccountPart } from "../lib/people-group";
import type { Bindings } from "../types";
import { inWords } from "./places";
import { findSchool, optional, school as schoolText, tool, type Screen, type Tool } from "./tools";
import { count } from "./words";

/* How far accounts are set up. Which screens somebody opened says nothing about it, so this reads the accounts themselves. */
type Person = { id: string; name: string; username: string | null } & Record<AccountPart, boolean>;
export type SetUp = { total: number; /** Accounts with all four. */ full: number; has: Record<AccountPart, number>; missing: Person[] };
/** Who has a timetable, a school, a department and a picture. `part` null asks for all four together. */
export async function setUp(env: Bindings, who: { scope: string | null; since?: string | null; until?: string | null }, part: AccountPart | null): Promise<SetUp> {
  const flags = sql.join(accountParts.map((item) => sql`${hasPart[item]} ${sql.identifier(item)}`), sql`,`), all = sql.join(accountParts.map((item) => sql`${sql.identifier(item)}`), sql` and `);
  return firstRow(await database(env).execute<SetUp>(sql`with them as (select u.id,coalesce(nullif(p.display_name,''),p.username,'Unnamed') name,p.username,u.created_at joined,${flags} from public.users u join public.profiles p on p.user_id=u.id and p.deleted_at is null
      where u.deleted_at is null and u.status::text='ACTIVE' and u.email_verified_at is not null and (${who.scope}::uuid is null or p.university_id=${who.scope}::uuid)
        and (${who.since ?? null}::timestamptz is null or u.created_at at time zone 'UTC'>=${who.since ?? null}::timestamptz) and (${who.until ?? null}::timestamptz is null or u.created_at at time zone 'UTC'<${who.until ?? null}::timestamptz))
    select (select count(*)::int from them) total,(select count(*)::int from them where ${all}) "full",(select jsonb_build_object(${sql.join(accountParts.map((item) => sql`${item}::text,count(*) filter (where ${sql.identifier(item)})`), sql`,`)}) from them) has,
      (select coalesce(jsonb_agg(to_jsonb(x)-'joined' order by x.joined desc,x.id),'[]') from (select * from them where not (${part ? sql`${sql.identifier(part)}` : all}) order by joined desc,id limit 30) x) missing`))!;
}
const lacks: Record<AccountPart, string> = { timetable: "no timetable", school: "no school", department: "no department or level", photo: "no picture" };
/** `joined` is "who joined today", or nothing for every account. `yesNo` is true for "do they all have one?". */
export function saySetUp({ total, full, has, missing }: SetUp, part: AccountPart | null, joined = "", yesNo = false): string {
  const them = (many: number) => count(many, "person", "people") + (joined ? " " + joined : ""), done = part ? has[part] : full, thing = part ? partWords[part].has : "everything filled in";
  if (!total) return joined ? `Nobody ${joined.replace(/^who /, "")}.` : "There are no accounts yet.";
  if (done === total) return `${yesNo ? "Yes. " : ""}${total === 1 ? `The one person${joined ? " " + joined : ""} has` : `All ${them(total)} have`} ${thing}.`;
  const lead = done ? `${yesNo ? "Not all. " : ""}${done} of the ${them(total)} ${done === 1 ? "has" : "have"} ${thing}.` : `${yesNo ? "No. " : ""}${total === 1 ? `The one person${joined ? " " + joined : ""} does not have ${thing} yet.` : `Of the ${them(total)}, nobody has ${thing} yet.`}`;
  const shown = missing.slice(0, total - done > 15 ? 10 : 15), left = total - done - shown.length;
  return lead + `\nStill missing${part ? "" : " something"}:\n` + shown.map((one) => { const gaps = accountParts.filter((item) => !one[item] && item !== part).map((item) => lacks[item]); return `- ${one.name}${one.username ? " (@" + one.username + ")" : ""}${gaps.length ? (part ? ", also " : ": ") + inWords(gaps) : ""}`; }).join("\n") + (left > 0 ? `\nand ${left} more.` : "");
}
/** Which part of an account the words are about. Null means the whole profile, undefined that they speak of something else. */
export function partIn(said: string): AccountPart | null | undefined {
  if (/\btime ?tables?\b/.test(said)) return "timetable";
  if (/\b(?:profile |display )?(?:pictures?|photos?|pics?|dp|avatars?)\b/.test(said)) return "photo";
  if (/\b(?:departments?|dept|faculty|faculties|levels?|course of study)\b/.test(said)) return "department";
  if (/\b(?:schools?|universit(?:y|ies)|campus)\b/.test(said)) return "school";
  return /\bprofiles?\b.*\b(?:complete(?:d|ly)?|finish(?:ed)?|done|filled?|full(?:y)?|set ?-?up)\b|\b(?:complete(?:d|ly)?|finish(?:ed)?|filled?|full(?:y)?|set ?-?up|incomplete)\b.*\b(?:profiles?|accounts?)\b|\b(?:onboard(?:ing|ed)|set ?-?up)\b/.test(said) ? null : undefined;
}

export const setUpTools: Tool[] = [
  tool("who_is_set_up", "Who has a timetable, school, department or picture in the account, and who lacks it: 'do all new users have their timetable uploaded'.", { part: { type: "string", enum: accountParts }, joined_hours: { type: "integer", description: "Only accounts that new" }, school: schoolText }, [],
    z.object({ part: z.enum(accountParts).nullish(), joined_hours: z.coerce.number().int().min(1).max(2160).nullish(), school: optional }), async (turn, value) => {
      const wanted = await findSchool(turn, value.school), scope = await resolveAdminScope(turn.env, turn.staff, wanted?.id, "users.view"), hours = value.joined_hours ?? 0;
      const found = await setUp(turn.env, { scope, since: hours ? new Date(Date.now() - hours * 3_600_000).toISOString() : null }, value.part ?? null);
      return { accounts: found.total, fullySetUp: found.full, have: found.has, stillMissing: found.missing.map(({ id, name, username, ...parts }) => ({ personId: id, name, username, lacks: accountParts.filter((item) => !parts[item]) })), inWords: saySetUp(found, value.part ?? null, hours ? "who joined in the last " + (hours === 1 ? "hour" : hours + " hours") : "", true) };
    }),
];

/* An order to write to people, read without a model. */
export type NoticeOrder = { everyone: boolean; hours: number | null; without: AccountPart | null; /** A school or a group of schools, as he names it. */ place: string | null; message: string; title: string; button: string | null; opens: Screen | null };
const cues = [/\b(?:telling|tell|asking|ask|reminding|remind|informing|inform|urging|urge|letting|let) (?:them|everyone|everybody|all of them)\b(?: know)?(?: (?=to\b)| (?:that|about))?[ ,:]*/i, /\b(?:saying|that says?|to say|say|with the (?:message|words|text))\b[ ,:]*/i, /\bthat\b(?! (?:sign|join|regist|have|has|haven|hasn|did|do|are|is|were|was|use|just|open|take|lead|bring|go|send)\w*)[ ,:]*/i, /\s(?=to (?:add|upload|complete|set|finish|update|check|open|join|buy|pay|download|verify|choose|fill|start|read|watch|try|come|submit|register)\b)/i, /:\s+(?=\S)/];
const places: [RegExp, Screen][] = [[/settings?/, "settings"], [/profiles?|account/, "profile"], [/time ?tables?/, "timetable"], [/c?gpa|results?|grades?/, "results"], [/stud(?:y|ying)|notebooks?/, "study"], [/kira/, "kira"], [/feeds?|posts?|timeline/, "feed"], [/stores?|market(?:place)?|shops?/, "store"], [/tutorials?|videos?/, "tutorials"], [/events?/, "events"], [/maps?/, "map"], [/messages?|chats?|dms?/, "messages"], [/calendar/, "calendar"], [/support|help/, "support"], [/notifications?|alerts?/, "alerts"]];
/** "In the last 24hrs", "today", "this week", in hours. */
export function hoursIn(text: string, now = new Date()): number | null {
  const said = text.toLowerCase(), hours = /\b(\d{1,3}) ?(?:h|hrs?|hours?)\b/.exec(said), days = /\b(\d{1,2}) ?days?\b/.exec(said), lagos = new Date(now.getTime() + 3_600_000).getUTCHours() + 1;
  return hours ? Number(hours[1]) : days ? Number(days[1]) * 24 : /\btoday\b|\bthis morning\b/.test(said) ? lagos : /\byesterday\b/.test(said) ? lagos + 24 : /\b(?:this|last|past) week\b/.test(said) ? 168 : /\b(?:this|last|past) month\b/.test(said) ? 720 : null;
}
export function readNotice(text: string): NoticeOrder | null {
  const plain = text.normalize("NFKC").replace(/[’‘`´]/g, "'").replace(/<?https?:\/\/\S+>?/g, " ").replace(/[ \t]+/g, " ").trim();
  const cue = cues.map((pattern) => pattern.exec(plain)).find((found) => found && plain.slice(found.index + found[0].length).trim().length >= 4);
  if (!cue) return null;
  const who = plain.slice(0, cue.index), after = plain.slice(cue.index + cue[0].length);
  // What he says about the button or about other people is no part of the message.
  const words = after.split(/\n|(?:[.;,]\s*|\s+(?:and|then)\s+|\s+)(?:also )?(?:add|put|include|attach|with|give it) (?:a |an |the )?["“']?[\w' ]{2,24}?["”']? ?button\b|[.;,]?\s+(?:and |also )*send (?:it |this )*(?:also )?to (?:this|that|the|my)\b/i)[0]!.replace(/[ ,]*\b(?:okay|ok|please|pls|abeg|too)\s*[.!]?$/i, "").trim();
  if (words.length < 4) return null;
  const order = /^to\s+/i.test(words), said = words.replace(/^to\s+/i, ""), yours = cue[0].match(/\b(?:them|everyone|everybody)\b/i) || order ? said.replace(/\bthey(?:'re| are)\b/gi, "you are").replace(/\bthey\b/gi, "you").replace(/\btheirs?\b/gi, (word) => (/s$/i.test(word) ? "yours" : "your")).replace(/\bthemselves\b/gi, "yourself").replace(/\bthem\b/gi, "you") : said;
  const aim = who.toLowerCase(), fresh = /\b(?:sign(?:ed|s)?[ -]?up|joined|registered|new(?:ly)? (?:users?|people|students?|accounts?|members?)|newcomers?)\b/.test(aim), open = /\b(?:without|no|not|never|haven't|hasn't|have not|has not|yet to|missing|lack(?:s|ing)?|don't have|dont have|havent|incomplete)\b/.test(aim) ? partIn(aim) : undefined;
  const thing = open ? { timetable: "your timetable", school: "your school", department: "your department and level", photo: "a profile picture" }[open] : null;
  const message = ((order ? "Please " : "") + (thing && yours.length < 40 ? yours.replace(/\b(?:it|them)\b/i, thing) : yours)).replace(/\bset-up\b/gi, "set up").replace(/^./, (letter) => letter.toUpperCase()).replace(/([^.!?…])$/, "$1.").slice(0, 600);
  const named = /\bbutton (?:(?:called|named|saying|labell?ed|with) )?["“']?((?!that\b|which\b|to\b)[\w' ]{2,24}?)["”']? (?:that|which|to|and)\b([^\n.]{0,80})/i.exec(plain), button = named ?? /\b(?:add|put|include|attach|with|give it) (?:a |an |the )?["“']?((?!an? )[\w' ]{2,24}?)["”']? ?button\b([^\n.]{0,80})/i.exec(plain), where = button ? places.find(([pattern]) => new RegExp("\\b(?:" + pattern.source + ")\\b", "i").test(button[2]!))?.[1] ?? null : null;
  const place = /\b(?:students?|users?|people|everyone|everybody|members|those) (?:in|at|from|of) (?:the )?((?!kampusone|the app|last|past)[\p{L}][\p{L} ,&'-]{1,60}?)\s*$/iu.exec(who.replace(/[ ,]*\b(?:and|please|pls|with|an?|about it)\s*$/i, ""))?.[1]?.trim() ?? null;
  return {
    everyone: !fresh && !open && !place && /\b(?:everyone|everybody|all|every (?:user|student|one|person))\b/.test(aim), hours: fresh ? hoursIn(aim) ?? 168 : null, without: open ?? null, place, message, button: button && where ? button[1]!.trim().replace(/^./, (letter) => letter.toUpperCase()) : null, opens: where,
    title: /\b(?:time ?tables?|profile|school|department|set(?:ting)? up)\b/i.test(message) && order ? "Finish setting up KampusOne" : message.length > 60 ? message.slice(0, 57).replace(/\s+\S*$/, "") + "…" : message.replace(/\.$/, ""),
  };
}
