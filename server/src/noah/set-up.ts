import { z } from "@kampusone/contracts";
import { sql } from "drizzle-orm";
import { resolveAdminScope } from "../lib/admin-access";
import { database, firstRow } from "../lib/database";
import { accountParts, hasPart, partWords, type AccountPart } from "../lib/people-group";
import type { Bindings } from "../types";
import { inWords } from "./places";
import { findSchool, optional, school as schoolText, tool, type Tool } from "./tools";
import { count } from "./words";

/* How far accounts are set up. Which screens somebody opened says nothing about it, so this reads the accounts themselves. */
type Person = { id: string; name: string; username: string | null } & Record<AccountPart, boolean>;
export type SetUp = { total: number; /** Accounts with all four. */ full: number; has: Record<AccountPart, number>; missing: Person[] };
/** Who has a timetable, a school, a department and a picture. `part` null asks for all four together. */
export async function setUp(env: Bindings, who: { scope: string | null; since?: string | null; until?: string | null; /** Only these accounts. */ people?: string[] | null }, part: AccountPart | null): Promise<SetUp> {
  const flags = sql.join(accountParts.map((item) => sql`${hasPart[item]} ${sql.identifier(item)}`), sql`,`), all = sql.join(accountParts.map((item) => sql`${sql.identifier(item)}`), sql` and `);
  return firstRow(await database(env).execute<SetUp>(sql`with them as (select u.id,coalesce(nullif(p.display_name,''),p.username,'Unnamed') name,p.username,u.created_at joined,${flags} from public.users u join public.profiles p on p.user_id=u.id and p.deleted_at is null
      where u.deleted_at is null and u.status::text='ACTIVE' and u.email_verified_at is not null and (${who.scope}::uuid is null or p.university_id=${who.scope}::uuid)
        ${who.people ? sql`and u.id=any(${sql.param(who.people.slice(0, 500))}::uuid[])` : sql``} and (${who.since ?? null}::timestamptz is null or u.created_at at time zone 'UTC'>=${who.since ?? null}::timestamptz) and (${who.until ?? null}::timestamptz is null or u.created_at at time zone 'UTC'<${who.until ?? null}::timestamptz))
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
