import { sql } from "drizzle-orm";
import { database, firstRow } from "../lib/database";
import { resolveAdminScope } from "../lib/admin-access";
import { AppError } from "../lib/errors";
import { roomAgain } from "../lib/ai-allowance";
import { ourName } from "../lib/our-name";
import { emailTemplates } from "../lib/email-templates";
import { arrivalsState } from "../services/mail-arrivals";
import { listStories, moveStory, postStories, skipStories } from "./newsroom";
import { noahSettings } from "./settings";
import { ownerInSlack } from "./support";
import { readLater } from "./when";
import type { Bindings } from "../types";
import { insightPeriod, type PeriodKey } from "../lib/insights";
import { linksIn, type LinkTarget } from "../lib/open-link";
import { cancelAction, confirmAction, noticeOf, noticeState, prepare, repeatNotice } from "./actions";
import { aboutBoosts, lift, startBoost, wishOf } from "./boosts";
import type { Act } from "./acts";
import { thinkingState } from "./model";
import { addToList, allTags, finishOnList, openList, tagPeople, withTag } from "./notes";
import { activeSellers, countThings, countableWords, crowd, newestPosts, schoolsInUse, takings, waiting } from "./numbers";
import { shortNames } from "./places";
import { LATER, waitingFollowUps } from "./reminders";
import { clockOf, quoted, sayResult, whenWas } from "./say";
import { judge } from "./moderation";
import { postedLately } from "./headlines";
import { newsSources } from "./news";
import { aimIn, hoursIn, readNotice, titleFor, toReader } from "./notice-words";
import { partIn, saySetUp, setUp } from "./set-up";
import { sayVisits, visitors, type Cohort } from "./visits";
import { askEyes, picturesNow, voiceNow } from "./senses";
import { pageFor } from "./pages";
import { rankFor, rankWords } from "./ranks";
import { buckets, size, storageReport } from "./storage";
import { voiceFault } from "../services/kira-voice";
import { findSchool, noticeCard, onePerson, readersNamed, type Turn } from "./tools";
import { count, naira } from "./words";

/** A page of the dashboard that belongs to an answer. */
export type Link = { title: string; path: string };
/** Who an answer was about, so that "this user" means something in the next message. */
export type About = { cohort?: Cohort; scan?: { days: number; school?: string }; headlines?: { ids: string[]; period?: "today" | "yesterday" }; /** Campus stories that just went out. */ stories?: string[]; person?: { id: string; name: string }; /** He was asked for the words of a notice to this person. */ asks?: "notice" };
export type Past = { role: "user" | "assistant"; content: string; at: string; data: { actions?: { id: string; title: string }[]; about?: About; failed?: boolean; found?: { kind: string; id: string }[]; pictures?: { url: string; words: string }[]; code?: boolean } };
export type Memory = { history: Past[]; acts: Act[]; name: string };
export type Quick = { text: string; links?: Link[]; about?: About; /** Prepared changes that were just confirmed or cancelled in words. */ settled?: string[] };
type Run = (name: string, input: Record<string, unknown>) => Promise<unknown>;
type Q = {
  turn: Turn; memory: Memory; run: Run; /** True before the model is asked: then only what is beyond doubt is answered here. */ sure: boolean;
  /** The message in small letters, without links and without words like "please". */ flat: string; asks: boolean; links: LinkTarget[]; seed: number;
};

const flatten = (text: string) => text.normalize("NFKC").toLowerCase().replace(/:\+1:|👍/g, " ok ").replace(/:[a-z][a-z0-9_+-]{1,40}:/g, " ").replace(/<?(?:https?|kampusone):\/\/[^\s<>]+>?/g, " ").replace(/[’‘`´]/g, "'").replace(/[^\p{L}\p{N}'@?%:_. -]+/gu, " ").replace(/[.:-](?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
const before = /^(?:(?:hey|hi|hello|yo|oh|ohh|ah|ahh|eh|ehn|um|uh|like|okay|ok|okk|oya|so|and|but|please|pls|plz|abeg|noah|bro|boss|guy|sharp|well|then|just|kindly|also|quickly|hmm|abi|btw|by the way)\b[ ,]*)+(?=[\p{L}\p{N}@])/u;
const after = /(?:[ ,]*\b(?:please|pls|plz|abeg|noah|bro|boss|sir|okay|ok|o|na|jare|for me|asap|thanks|thank you)\b)+(?=\s*\?*$)/;
const pick = (q: Pick<Q, "seed">, options: string[]) => options[q.seed % options.length]!;
/** Words that change nothing about what is asked. What is left after them decides whether a question is really the simple one. */
const common = new Set("a an the our my we us i you do does did have has had got get is are was were be been there in on at to of for with it its that this now right currently at moment so far please pls kindly tell me give show see what what's whats how much many number total count altogether overall all any and or not yet up total. today yesterday this week month year last past days day hours morning so currently active registered existing app platform kampusone campus one users user people students student accounts account members member persons using use joined join signed sign registered open opened online since launch started ever time go going doing look looking like can could want wanna know check just new fresh really actually exactly status update used uses how's hows who's whos where's when's when here there dey dem una don na wan wetin inside abi sef".split(" "));
const leftover = (text: string, extra?: RegExp) => text.replace(/\?/g, " ").split(" ").filter((word) => word && !common.has(word) && !/^\d+$/.test(word) && !(extra && extra.test(word))).join(" ");

const spans: [RegExp, PeriodKey, string][] = [
  [/\b(?:since|from) yesterday\b|\byesterday (?:and|till|until|to) (?:today|now)\b|\btoday and yesterday\b/, "2d", "since yesterday"], [/\b(?:last|past) (?:24 ?-?(?:h|hrs?|hours?)|day)\b/, "24h", "in the last 24 hours"],
  [/\byesterday\b/, "yesterday", "yesterday"], [/\btoday\b|\bsince (?:this )?morning\b|\bthis morning\b/, "today", "today"], [/\blast month\b/, "last_month", "last month"], [/\bthis month\b/, "month", "this month"],
  [/\b(?:this|last|past) week\b|\b(?:7|seven) days\b|\bweekly\b/, "7d", "in the last 7 days"], [/\b(?:30|thirty) days\b|\bpast month\b/, "30d", "in the last 30 days"], [/\b(?:90|ninety) days\b|\b(?:three|3) months\b/, "90d", "in the last 90 days"], [/\bthis year\b/, "year", "this year"],
  [/\ball time\b|\bever\b|\boverall\b|\bso far\b|\baltogether\b|\bsince (?:we )?(?:launch(?:ed)?|started)\b|\bin total\b/, "all", "so far"],
];
/** What the same length of time before is called, so that a comparison says with what. */
const earlier: Partial<Record<PeriodKey, string>> = { yesterday: "the day before", "2d": "in the 2 days before", "24h": "in the 24 hours before", "7d": "in the 7 days before", "30d": "in the 30 days before", "90d": "in the 90 days before", month: "in the whole of last month", last_month: "the month before", year: "the year before" };
const spanOf = (text: string) => { const found = spans.find(([words]) => words.test(text)); return found ? { key: found[1], words: found[2] } : null; };
/** The school that the rest of a question names. Null means every school, undefined means the words are something else. */
async function schoolIn(q: Q, words: string) {
  const name = words.trim();
  if (!name) return null;
  if (name.split(" ").length > 6 || !new RegExp("\\b(?:in|at|from|for|of|to)\\s+(?:the )?" + name.split(" ")[0]!.replace(/[^\p{L}\p{N}]/gu, ".")).test(q.flat)) return undefined;
  return findSchool(q.turn, name).catch(() => undefined);
}
const short = (name: string | null | undefined) => (name ? shortNames({ id: "", name })[0] ?? name : null);
const names = (people: { name: string; school: string | null }[]) => people.slice(0, 5).map((person) => person.name + (person.school ? " (" + short(person.school) + ")" : "")).join(", ") + (people.length > 5 ? " and more" : "");
const recent = (past: Past, minutes: number) => Date.now() - Date.parse(past.at) < minutes * 60_000;
const lately = (q: Q, minutes = 45, most = 6) => q.memory.history.filter((past) => past.role === "user" && recent(past, minutes)).slice(-most);

/* What Noah prepared or did. */
const mailWord = /\b(?:e ?-?mails?|mails?|campaigns?|broadcasts?)\b/, order = /^(?:send|write|prepare|compose|draft|resend|forward|reply|create|make)\b|^(?:e-?mail|mail) (?:to|them|everyone|everybody|all|him|her|the|my|our|every)\b|\b(?:can|could|will|should|want|need) (?:you |to |u )*(?:send|write|prepare|compose|draft|email|mail)\b|\bsend (?:an?|another|them|everyone|everybody|all|him|her) /;
const movement = /\b(?:going|gone|go|deliver(?:ed|y|ing|s)?|receiv(?:e|ed|ing)|recieved?|reach(?:ed)?|got|get|gotten|sent|sending|finish(?:ed)?|done|complete(?:d)?|status|update|far|progress|open(?:ed)?|read|land(?:ed)?|enter(?:ed)?|bounc(?:e|ed)|fail(?:ed)?|perform(?:ing)?|doing|out)\b/;
export async function mailState(env: Bindings, act: Act, seed = 0): Promise<string> {
  const title = quoted(act.subject ?? act.title, 90), all = act.people ?? 0, went = act.accepted ?? 0, there = act.delivered ?? 0, lost = act.failed ?? 0;
  if (act.status === "PENDING") return act.expired ? `${title} never went out. It expired before you confirmed it. Say the word and I will prepare it again.` : `${title} has not gone out yet. It is ready for ${count(all, "person", "people")} and waits for you: write “send it” or press Confirm.`;
  if (act.status === "CANCELLED" || act.campaign === "CANCELLED") return went ? `${title} was stopped after ${went} of ${all} had already gone out.` : `${title} was cancelled, so nobody got it.`;
  if (act.status === "FAILED") return `${title} did not go out: ${act.error ?? "the mail service gave no reason"}`;
  if (act.campaign !== "COMPLETED") return `${title} is on its way: ${went} of ${all} so far. I will tell you when the last one is out.`;
  const failed = lost ? (await database(env).execute<{ name: string }>(sql`select coalesce(p.display_name,'someone') name from app_private.email_recipients r left join public.profiles p on p.user_id=r.user_id where r.campaign_id=${act.campaign_id}::uuid and not r.is_test and r.status in ('BOUNCED','COMPLAINED','FAILED') order by 1 limit 6`)).rows.map((row) => row.name) : [];
  const out = pick({ seed }, [`${title} is out: all ${all} went, ${whenWas(act.decided_at)}.`, `Done. ${title} went to all ${count(all, "person", "people")}, ${whenWas(act.decided_at)}.`, `It is finished. ${count(went, "person", "people")} of ${all} were sent ${title}, ${whenWas(act.decided_at)}.`]);
  return (went < all && lost ? `${title} went to ${went} of ${all}, ${whenWas(act.decided_at)}.` : out)
    + (there ? there >= went ? lost ? ` ${there} have it in their inbox.` : " Everybody has it in their inbox." : ` ${there} have it in their inbox so far, and I am waiting to hear about the rest.` : (await arrivalsState(env)).blocked ? " Whether each one landed I cannot see: our Resend key may only send. With a full access key under Controls, Connections, Answers by email, I can." : " The mail service took them and has not said yet which ones landed. I ask it every minute.")
    + (lost ? ` It could not reach ${failed.length ? failed.join(", ") : count(lost, "address", "addresses")}.` : "");
}
const actWords = (act: Act) => (act.kind === "email" ? "the email " + quoted(act.subject ?? act.title, 70) : act.title.charAt(0).toLowerCase() + act.title.slice(1));

const agree = /^(?:(?:yes|yeah|yep|yea|yh|sure|correct|perfect|good|great|nice|fine|cool|looks good|e good|okay|ok|alright|oya)[ ,]*)*(?:yes|yeah|yep|yea|yh|confirm(?:ed)?|approved?|proceed|go ahead|carry on|do it|make it happen|send|post|publish|release|oya)(?: (?:it|them|am|all|both|out|now|then|to them|to everyone|to everybody|the email|the mail|the post|the notice|sharp sharp|\d{1,2}))*$/;
const refuse = /^(?:no|nope|nah|cancel|stop|don't|dont|do not|leave it|forget it|drop it|never ?mind|abort|scrap)\b/;
/** "Send it", "yes", "go ahead": a yes and nothing else. */
export function saysYes(text: string) {
  const first = flatten(text), said = (first.replace(before, "").replace(after, "").trim() || first).replace(/\?+$/, "").trim();
  return agree.test(said) && said.split(" ").length <= 9;
}
async function decide(q: Q): Promise<Quick | null> {
  const said = q.flat.replace(/\?+$/, "").trim();
  if (q.asks || !(agree.test(said) || refuse.test(said)) || said.split(" ").length > 9) return null;
  const open = q.memory.acts.filter((act) => act.here && act.status === "PENDING" && !act.expired);
  if (!open.length) return q.sure ? null : { text: "Nothing is waiting for your yes at the moment." };
  // A bare "yes", "do it" or "no" answers the last thing Noah said. It never sends something older that still waits.
  const last = [...q.memory.history].reverse().find((past) => past.role === "assistant"), asked = open.some((act) => last?.data.actions?.some((action) => action.id === act.id)) || open.length === 1 && /“send it”/.test(last?.content ?? "");
  if (!asked && /^(?:send|post|publish) (?:it|them|both)$/.test(said)) return { text: "There is an older draft waiting. Please confirm the exact draft on its card." };
  if (!asked && !/\b(?:send|sending|confirm(?:ed)?|approved?|post|posting|publish|release|cancel|scrap|abort|drop)\b/.test(said)) return null;
  // The card he is looking at comes first. An older one only counts when it is the only one.
  const shown = new Set([...q.memory.history].reverse().find((past) => past.role === "assistant" && past.data.actions?.length)?.data.actions?.map((action) => action.id) ?? []), near = open.filter((act) => shown.has(act.id));
  const wanted = near.length ? near : open, place = /\b(\d{1,2})$/.exec(said)?.[1], every = /\b(?:all|both|them)\b/.test(said);
  const chosen = place ? [wanted[Number(place) - 1]].filter((act): act is Act => Boolean(act)) : wanted.length === 1 || every ? wanted : [];
  if (refuse.test(said)) {
    if (/\b(?:yet|wait|first|hold)\b/.test(said)) return { text: "Okay, it stays where it is. Write “send it” when you are ready." };
    if (leftover(said, /^(?:no|nope|nah|cancel|stop|don't|dont|not|leave|forget|drop|nevermind|never|mind|abort|scrap|send|sending|post|posting|them|am|email|mail|notice|again|anymore|abeg)$/)) return null;
    if (!chosen.length) return { text: "Which one should I drop?\n" + wanted.map((act, index) => `${index + 1}. ${actWords(act)}`).join("\n") };
    for (const act of chosen) await cancelAction(q.turn.env, q.turn.staff, act.id);
    return { text: pick(q, ["Cancelled. ", "Dropped. ", "Okay, I threw it away. "]) + "Nothing went out: " + chosen.map(actWords).join("; ") + ".", settled: chosen.map((act) => act.id) };
  }
  if (!chosen.length) return { text: `${count(wanted.length, "thing")} are waiting for you:\n${wanted.map((act, index) => `${index + 1}. ${actWords(act)}`).join("\n")}\nWrite “send 1”, or “send all”.` };
  const results: string[] = [];
  for (const act of chosen) {
    const card = await confirmAction(q.turn.env, q.turn.staff, act.id);
    results.push(card.status === "DONE" ? (card.result ?? "Done.").replace(/ ?Delivery shows in Email\.?/, "") + (act.kind === "email" ? " I will tell you when the last one is out." : "") : card.status === "FAILED" ? "That did not work: " + card.result : card.result ?? "It is being carried out now.");
  }
  return { text: results.join("\n"), settled: chosen.map((act) => act.id) };
}
/** "Send it again", "yes resend it cus I didn't get anything": a notice he has seen needs no second drawing up and no second yes. An email becomes a follow-up, which takes thought. */
async function onceMore(q: Q): Promise<Quick | null> {
  const said = q.flat.replace(/\?+$/, "").replace(/ (?:cus|cuz|cos|coz|bcos|because|cause|since|as) .*$/, "").replace(/^(?:(?:yes|yeah|yh|yep|ok|okay|oya|please|pls) )+/, "").trim();
  if (!/^(?:re-?send|(?:send|post|push)(?: (?:it|this|that|them|am|the (?:notice|notification|message)))? (?:again|once more|one more time|another time))(?: (?:it|this|that|them|am|now|again|the (?:notice|notification|message)))*$/.test(said)) return null;
  const last = q.memory.acts.find((act) => act.here && act.status !== "CANCELLED");
  if (last?.kind !== "notice" || !["DONE", "PENDING"].includes(last.status)) return null;
  if (last.status === "PENDING" && !last.expired) { const first = await confirmAction(q.turn.env, q.turn.staff, last.id); return { text: "It had not gone out yet, it was still waiting for your yes. " + (first.result ?? ""), settled: [last.id] }; }
  const card = await repeatNotice(q.turn.env, q.turn.staff, q.turn.threadId, last.id);
  return card ? { text: card.status === "DONE" ? `Sent again, ${quoted(card.preview.lines.find((entry) => entry.label === "Title")?.value ?? card.title, 90)}. ${(card.result ?? "").replace(/^Sent/, "It went")}`.trim() : "That did not work: " + (card.result ?? "no reason was given"), settled: [card.id] } : null;
}
/** The person behind a name. Two of them, or a wrong @username, is an answer. A word that is nobody's name belongs to another kind of sentence. */
async function named(q: Q, name: string): Promise<{ id: string; name: string } | { text: string } | null> {
  return onePerson(q.turn, name, null).catch((error: unknown) => (error instanceof AppError && (name.startsWith("@") || /^Several people/.test(error.message)) ? { text: error.message } : null));
}
/** "I didn't get anything": when it went out, to whom, on how many phones, and who has opened it. */
async function arrived(q: Q): Promise<Quick | null> {
  const last = q.memory.acts.find((act) => act.here && act.kind === "notice" && act.status !== "CANCELLED"), said = q.flat.replace(/\?+$/, "").trim();
  if (!last || !(/\b(?:did ?n['’]?t|did not|have ?n['’]?t|have not|never|not|no)\b.{0,24}\b(?:see|seen|get|got|gotten|receive|received|recieve|recieved|come|came|enter|entered|show|showing)\b/.test(said) && /\b(?:notif\w*|notice|alert|push|anything|nothing|it|any)\b/.test(said) || /^(?:did|have|has|who|how many)\b.{0,30}\b(?:see|seen|read|open|opened|get|gotten|got|receive|received)\b.{0,20}\b(?:it|notif\w*|notice|message|them)$/.test(said)) || mailWord.test(said) || said.split(" ").length > 14) return null;
  if (last.status === "PENDING") return { text: last.expired ? "It never went out: it expired before you confirmed it." : "It has not gone out yet. It waits for you: write “send it” or press Confirm." };
  const state = last.status === "DONE" ? await noticeState(q.turn.env, last.id) : null;
  if (!state?.total) return null;
  const all = state.total, one = all === 1;
  return { text: `${quoted(state.title, 80)} went to ${state.names.join(", ")}${all > state.names.length ? " and " + (all - state.names.length) + " more" : ""}, ${whenWas(last.decided_at)}. ${state.pushed ? (one ? "It was sent to the phone" : `${state.pushed} of ${all} got it on the phone`) : one ? "No phone is signed in on that account, so nothing rang" : "None of them has a phone signed in, so nothing rang"}. ${state.read ? (one ? "It was opened in the app." : `${state.read} opened it in the app.`) : "In the app it stands under notifications, not opened yet."}${state.pushed ? "" : " For another account write “send it to @username”."}` };
}
/** "Send to Gideon too @warrior", "send it to the new 4 users since yesterday": words he has read, for the people he names now. */
async function sendTo(q: Q): Promise<Quick | null> {
  const last = q.memory.acts.find((act) => act.here && act.status !== "CANCELLED"), aim = last?.kind === "notice" && ["PENDING", "DONE"].includes(last.status) && Date.now() - Date.parse(last.decided_at ?? last.created_at) < 3 * 3_600_000 ? aimIn(q.turn.question) : null;
  if (!last || !aim) return null;
  const { env, staff } = q.turn, old = await noticeOf(env, staff, last.id), waits = last.status === "PENDING" && !last.expired, keep = waits && aim.too;
  if (!old || keep && !old.payload.userIds.length && !old.payload.group || keep && old.payload.group && aim.since || aim.everyone && waits && !old.payload.userIds.length && !old.payload.group && !old.payload.schoolId) return null;
  const people: string[] = [];
  for (const name of aim.names) { const found = await named(q, name); if (!found || "text" in found) return found; people.push(found.id); }
  const group = aim.since ? { name: "people who joined " + aim.since.words, since: aim.since.at } : keep ? old.payload.group : undefined, opens = old.preview.lines.find((line) => line.label === "Button" || line.label === "Opens");
  const card = await noticeCard(q.turn, { title: ourName(old.payload.title), message: ourName(old.payload.body), userIds: aim.everyone ? [] : [...new Set([...(keep ? old.payload.userIds : []), ...people])], schoolId: null, group, label: "all schools", template:old.payload.template, imageId:old.payload.imageId, path: old.payload.path, ...(opens ? { opens } : {}) });
  if ("error" in card) return { text: card.error };
  const line = (label: string) => card.preview.lines.find((entry) => entry.label === label)?.value ?? "", total = Number(line("People")), fresh = total - people.length, title = quoted(line("Title"), 90);
  const made = await prepare(env, staff, q.turn.threadId, card), dropped = waits ? [last.id] : [];
  if (waits) await cancelAction(env, staff, last.id, "Replaced by a newer version.");
  // A few people he names get it at once. A crowd, or another number than he expects, he sees first.
  const other = aim.expects && aim.since && fresh !== aim.expects ? ` You said ${aim.expects} new ${aim.expects === 1 ? "person" : "people"}, and I find ${fresh}.` : "";
  if (!aim.now || aim.everyone || total > 25 || other) { q.turn.actions.push(made); return { text: `${title} is ready for ${aim.everyone ? "everyone, " + count(total, "person", "people") : line("To")}.${other} ${line("Phones")}\nWrite “send it” and it goes out.`, settled: dropped }; }
  const sent = await confirmAction(env, staff, made.id);
  return { text: sent.status === "DONE" ? `${title}: ${(sent.result ?? "").replace(/^Sent/, "sent")}\nTo ${line("To")}.` : "That did not work: " + (sent.result ?? "no reason was given"), settled: [...dropped, made.id] };
}
/** "@warrior" alone, or "@warrior is the username": he shows whom he means. */
async function mention(q: Q): Promise<Quick | null> {
  const handle = /^(?:(?:the |his |her |my )?(?:user ?name|handle|id)(?: is|:)? )?@([a-z0-9_.]{2,30})(?: (?:is |na )?(?:the |his |her |my )?(?:user ?name|handle|account|person|one))?$/.exec(q.flat.replace(/\?+$/, "").trim())?.[1], found = handle ? await onePerson(q.turn, "@" + handle, null).catch((error: unknown) => (error instanceof AppError ? error.message : null)) : null;
  // "Is the user name", "for Gideon": he writes in pieces, and the piece before said who it is.
  const last = q.memory.history.at(-1), person = last?.role === "assistant" && recent(last, 10) ? last.data.about?.person : undefined, piece = q.flat.replace(/\?+$/, "").trim();
  if (!handle && person && !last!.data.about!.asks && (/^(?:(?:it|that|this) )?(?:is|'s|na) (?:the |his |her |my )?(?:user ?name|handle)(?: (?:for|of) .{2,40})?$/.test(piece) || piece === "for " + person.name.toLowerCase())) return { text: `Yes, I have ${person.name}. What should I do?`, about: { person } };
  if (!found) return null;
  if (typeof found === "string") return { text: `Nobody has the username @${handle}.` };
  return { text: `That is ${found.name}${found.username ? " (@" + found.username + ")" : ""}, ${short(found.school) ?? "no school yet"}. Tell me what to do with this account.`, about: { person: { id: found.id, name: found.name } }, links: [{ title: "Open the full record", path: "/admin/people?person=" + found.id }] };
}
const pronoun = "(?:him|her|them|this (?:user|person|one)|that (?:user|person|one))";
/** "Send him a notification" without words: he is asked for them, with the name, so nobody mixes two people up. */
async function askWords(q: Q): Promise<Quick | null> {
  if (!new RegExp(`^(?:send|give|drop|push|write) (?:to )?${pronoun} (?:an? |the )?(?:in-? ?app |push )*(?:notification|notice|message|alert)s?(?: (?:too|also))?$`).test(q.flat.replace(/\?+$/, "").trim())) return null;
  const person = [...q.memory.history].reverse().find((past) => past.data.about?.person && recent(past, 60))?.data.about?.person;
  return person ? { text: `What should it say to ${person.name}?`, about: { person, asks: "notice" } } : null;
}
async function aboutMail(q: Q): Promise<Quick | null> {
  if (!mailWord.test(q.flat) || !movement.test(q.flat) || order.test(q.flat) || !(q.asks || /^(?:how|status|update|e don|the|any|did|has|have|is|are|was|tell)\b|^(?:e-?mail|mail)s? (?:status|update|progress)$/.test(q.flat))) return null;
  // Questions about one named person, the wording or the numbers of opens need more than this.
  if (q.sure && leftover(q.flat, /^(?:e|email|emails|mail|mails|campaign|campaigns|broadcast|broadcasts|gone|deliver|delivered|delivery|delivering|receive|received|recieve|recieved|receiving|reach|reached|gotten|sent|send|sending|finish|finished|done|complete|completed|progress|far|land|landed|enter|entered|bounce|bounced|fail|failed|perform|performing|out|everyone|everybody|they|them|he|she|don|response|last|latest|successfully|properly|well|when|did|if|read)$/)) return null;
  const mails = q.memory.acts.filter((act) => act.kind === "email"), here = mails.find((act) => act.here && act.status !== "CANCELLED") ?? mails.find((act) => act.status !== "CANCELLED") ?? mails[0];
  if (!here) return q.sure && q.memory.history.length > 2 ? null : { text: "I have not sent an email in the last days. Tell me who it is for and what it should say, and I will prepare it." };
  const fresh = q.memory.acts.filter((act) => act.kind === "email" && act.id !== here.id && act.status === "DONE" && Date.now() - Date.parse(act.created_at) < 86_400_000).length;
  return { text: await mailState(q.turn.env, here, q.seed) + (fresh ? ` I sent ${count(fresh, "other email")} in the last day.` : ""), links: [{ title: "Open Email", path: "/admin/content/email" }] };
}
async function isItDone(q: Q): Promise<Quick | null> {
  // "Lemme know when you're done": the message at the end comes by itself, so this only says what is still moving.
  if (/^(?:let me know|lemme know|tell me|inform me|notify me|update me|ping me|call me|text me)(?: (?:when|once|if|as soon as)) (?:you(?:'re| are| don)?|it(?:'s| is)?|they(?:'re| are)?|that(?:'s| is)?|everything(?:'s| is)?|all)? ?(?:all )?(?:done|finish(?:ed)?|through|ready|complete(?:d)?|sent|out|gone|over)(?: (?:sending|with it|it|the (?:email|mail)))?$/.test(q.flat.replace(/\?+$/, "").trim())) {
    const act = q.memory.acts.find((entry) => entry.here && entry.kind === "email") ?? q.memory.acts.find((entry) => entry.kind === "email");
    if (act?.status === "PENDING" && !act.expired) return { text: await mailState(q.turn.env, act, q.seed) };
    if (act?.status === "DONE" && act.campaign !== "COMPLETED") return { text: await mailState(q.turn.env, act, q.seed) };
    if (act?.status === "DONE" && Date.now() - Date.parse(act.decided_at ?? act.created_at) < 6 * 3_600_000) return { text: "It is done already. " + await mailState(q.turn.env, act, q.seed) };
    return { text: pick(q, ["I will. You get a message here as soon as it is done.", "Sure, I write here the moment it is finished."]) };
  }
  if (!/^(?:are you|is it|is that|have you|did you|has it|did it|e don|you don|how far with)\b.{0,40}\b(?:done|finish(?:ed)?|ready|complete(?:d)?|sent|send it|gone|do it|did it|go|work(?:ed)?|that|it)$|^(?:done|finished|e don do|you don finish|don finish)$/.test(q.flat.replace(/\?+$/, "").trim())) return null;
  const last = q.memory.acts.find((act) => act.here) ?? q.memory.acts[0];
  if (!last) return q.sure ? null : { text: "Yes. Nothing is running at the moment." };
  if (last.kind === "email") return { text: await mailState(q.turn.env, last, q.seed) };
  const state = last.status === "PENDING" ? last.expired ? "It expired before you confirmed it, so nothing happened." : "Not yet. It waits for you: write “send it” or press Confirm." : last.status === "DONE" ? "Yes. " + (last.message ?? "It is done.") : last.status === "CANCELLED" ? "No, it was cancelled." : last.status === "FAILED" ? "No, it failed: " + (last.error ?? "no reason was given") : "It is being carried out right now.";
  return { text: `${last.title}: ${state}` };
}

/* Links, taking things down and putting them back. */
const down = /\b(?:take|pull|bring|taking)\b[^?]{0,40}\bdown\b|\b(?:remove|delete|unpublish|hide|comot|commot)\b[^?]{0,24}\b(?:posts?|it|am|this|that|videos?|comments?|products?|story|event|materials?|tutorials?|groups?|page|content|picture|photo|link)\b|\b(?:remove|delete|comot)\b (?:the )?(?:numbers? |no\.? )?(?:\d{1,2}\b|all\b|both\b|them\b)/;
const back = /\b(?:put|bring|take)\b[^?]{0,24}\bback\b|\brestore\b|\bundo\b|\breinstate\b/;
const thing = /^(?:take|taking|pull|bring|put|back|down|remove|delete|unpublish|hide|comot|commot|restore|undo|reinstate|post|posts|am|it|them|video|videos|comment|comments|product|products|story|event|material|materials|tutorial|tutorials|group|chat|community|page|content|picture|photo|link|immediately|here|asap|again|too|as|well|from|feed|one|then|quick|quickly|fast|let|let's|lets|should|must|need|here's|na|sef)$/;
const pointing = /^(?:this|that|it|here|see|na)?\s*(?:is|it is|the|na|one|am)?\s*(?:the|this)?\s*(?:post|link|one|video|it|group|product|thing)?$/;
const why = /\b(?:because|bcos|cos|cuz|since|reason|as|for|it's|its|he's|she's|they|he|she|e)\b\s+(.{4,})$/;
/** Words that talk about a change instead of ordering it now. "Can you" and "will you" are polite orders. */
const talksAbout = /^(?:how|why|who|whom|when|where|what|which|if|whether|did|do i|do we|does|was|were|is|are|am|has|have|had|should|shall|must|may|might|(?:would|could|can|will) (?!you\b|u\b)|(?:we|they|he|she) (?:should|may|might|could|can|would))\b|\b(?:don't|dont|do not|never|not|no need|instead of|without|before|after|until|unless|if|tomorrow|tonight|later|maybe|perhaps)\b/;
/** "How about this post", "is this one okay": he wants my opinion on what is behind the link. */
const judging = /^(?:so |and |but |ok(?:ay)? |then )*(?:(?:how|what) about|what of)\b|\b(?:offensive|okay|fine|bad|allowed|appropriate|inappropriate|against (?:the|our)|rules?|guid?e?lines?|violat\w*|abusive|insult\w*)\b|\bwhat do (?:you|u) (?:think|see|say)\b|^(?:check|judge|review|rate|look at|see) (?:this|that|it|the)\b/;
const ruled: Record<string, string> = { THREAT: "It threatens somebody", HARASSMENT: "It insults or attacks a person", PROFANITY: "It uses strong swearing", SEXUAL: "It is sexual", SCAM: "It looks like a scam", HATE: "It attacks a group of people", RECRUITMENT: "It recruits for a cult or a gang" };
const scanned = /^I checked \d[\d,]* public texts? from/;
async function opinion(q: Q): Promise<Quick | null> {
  const opened = await q.run("open_link", {}) as Record<string, unknown>, words = sayResult("open_link", opened);
  if (!words || opened.error || opened.group || opened.person) return null;
  const { finding, read } = await judge(q.turn.env, [opened.title, opened.words].filter(Boolean).join("\n")), live = /^live/.test(String(opened.state ?? ""));
  const missed = finding && q.memory.history.some((past) => past.role === "assistant" && scanned.test(past.content) && recent(past, 60) && !past.content.includes(String(opened.id)));
  return { text: words + "\n" + (finding ? `${ruled[finding.label] ?? finding.reason}, so it breaks our rules.${missed ? " My check should have caught that." : ""}${live ? " Write “take it down” and it goes, with that reason." : ""}`
    : read ? `I find nothing in ${opened.hasPicture ? "its words" : "it"} that breaks our rules.${opened.hasPicture ? " Write “look at the picture” and I check that too." : ""}${live ? " If you want it down anyway, write “take it down because …”." : ""}`
    : "No forbidden word is in it. What it means I could not check, because no AI model is free at the moment.") };
}
/** What I listed for him last, so that "take down 1 and 3" and "take it down" mean what he sees. Null when there is no such list. */
function fromList(q: Q): { kind: string; id: string }[] | null {
  const past = q.memory.history.slice(-8), shown = [...past].reverse().find((entry) => entry.role === "assistant" && recent(entry, 60) && entry.data.found?.length), numbers = [...q.flat.matchAll(/(?<![\w/-])\d{1,2}(?![\w/-])/g)].map(([number]) => Number(number));
  if (!shown) return null;
  // Do not apply numbers from the latest conversation to an old moderation list.
  if (shown !== past.at(-1)) return numbers.length || /\b(?:all|both|them)\b/.test(q.flat) ? [] : null;
  const found = shown.data.found!;
  if (numbers.length) return numbers.some((n) => !found[n - 1]) ? [] : [...new Set(numbers)].map((n) => found[n - 1]!);
  if (/\b(?:all|both|them|everything|those|these)\b/.test(q.flat)) return found;
  // "Take it down" is about the last thing we spoke of.
  return shown !== past.at(-1) ? null : found.length === 1 ? found : [];
}
async function links(q: Q): Promise<Quick | null> {
  const order = !talksAbout.test(q.flat), wantsDown = order && down.test(q.flat), wantsBack = order && back.test(q.flat) && !/\btake\b.{0,20}\bdown\b/.test(q.flat);
  // A link from half an hour ago may be a different post than the one he is looking at now.
  const inWords = linksIn(lately(q, wantsBack ? 4320 : 30, 8).map((past) => past.content).join("\n")).at(-1), target = q.links.at(-1) ?? inWords;
  // He means what I just listed for him, by number or as a whole.
  const chosen = wantsDown && !q.links.length ? fromList(q) : null;
  if (chosen) {
    if (!chosen.length) return { text: "Which one of the list do you mean? Write its number, or “take down all”." };
    const said: string[] = [];
    for (const item of chosen.slice(0, 8)) { q.turn.said += "\n" + item.id; said.push(sayResult("take_down", await q.run("take_down", { kind: item.kind, id: item.id })) ?? "It is down."); }
    return { text: said.join("\n") };
  }
  const isPost = target?.type === "content" && target.kind === "POST";
  // "Promote him" is about a person. "Boost" is always about a post.
  if (order && !wantsDown && !wantsBack && lift.test(q.flat) && target && (isPost || /\bb+o+u?s+t/.test(q.flat)) && (q.links.length || /\b(?:it|this|that|am|the (?:post|video|link))\b/.test(q.flat))) {
    if (!isPost) return { text: "Only a post in the feed can be boosted, and that link is something else. Press Share on the post and paste its link." };
    return { text: await startBoost(q.turn, target.id, wishOf(q.turn.question.toLowerCase().replace(/<?(?:https?|kampusone):\/\/[^\s<>]+>?/g, " "))), links: [{ title: "Open the feed", path: "/admin/content/feed" }] };
  }
  if (!wantsDown && !wantsBack && q.links.at(-1)?.type === "content" && judging.test(q.flat)) return opinion(q);
  // The link came alone. If he ordered a takedown just before without a link, this is the missing half of it.
  if (!wantsDown && !wantsBack) {
    // "This is the post", after the link already did it.
    const before = q.memory.history.at(-1);
    if (!q.links.length && /^(?:yes )?(?:this|that|na this|na that) (?:is|be|one)\b.{0,24}$/.test(q.flat) && before?.role === "assistant" && recent(before, 10) && /^It is (?:already )?down/.test(before.content)) return { text: "Yes, that one. It is down." };
    if (!q.links.length || !pointing.test(q.flat) && leftover(q.flat, /^(?:here|see|look|at|check|open|link|post|one|out|na|video)$/)) return null;
    const asked = [...lately(q, 20, 3)].reverse().find((past) => down.test(flatten(past.content)) && !linksIn(past.content).length), dealt = asked ? q.memory.history.slice(q.memory.history.indexOf(asked) + 1).some((past) => past.role === "assistant" && /^It is (?:already )?down/.test(past.content)) : false;
    if (asked && !dealt && q.links.at(-1)!.type !== "person") return takeDown(q, flatten(asked.content));
    const opened = await q.run("open_link", {}) as Record<string, unknown>, words = sayResult("open_link", opened);
    if (!words) return null;
    const live = /^live/.test(String(opened.state ?? "")), person = q.links.at(-1)!.type === "person" ? q.links.at(-1)! : null;
    if (person) return record(q, person.id);
    return { text: words + (opened.error ? "" : live || (opened.group as { state?: string } | undefined)?.state === "open" ? pick(q, ["\nWhat should I do with it? “Take it down” is enough.", "\nTell me what you want: take it down, boost it, or look into the person."]) : "\nWrite “put it back” if it should return.") };
  }
  if (target?.type === "message") return { text: "That link is a private message, and I never open those. The person who got it can report it in the app." };
  if (!target) return q.sure && q.memory.history.length ? null : { text: wantsBack ? "Which one? Paste its link and I will put it back." : "Which one? Press Share on it in the app and paste the link here. The order alone does not tell me which post you mean." };
  if (wantsBack) {
    if (q.sure && leftover(q.flat, thing)) return null;
    return { text: sayResult("put_back", await q.run("put_back", {})) ?? "It is back." };
  }
  if (target.type === "person") return q.sure ? null : { text: "That link is a person, not a post. Do you want me to suspend the account? Tell me for how long and why." };
  const reason = why.exec(q.flat.replace(down, " "))?.[1];
  // His reason deserves good wording, so the model does it. Without the model the person reads the reason as he wrote it.
  if (q.sure && (reason || leftover(q.flat, thing))) return null;
  return takeDown(q, q.flat, reason);
}
/** "How is the boost going", "stop the boost". */
async function boosting(q: Q): Promise<Quick | null> {
  const words = await aboutBoosts(q.turn, q.flat.replace(/\?+$/, "").trim());
  return words ? { text: words, links: [{ title: "Open the feed", path: "/admin/content/feed" }] } : null;
}
async function takeDown(q: Q, asked: string, reason = why.exec(asked.replace(down, " "))?.[1]): Promise<Quick | null> {
  const result = await q.run("take_down", reason ? { reason: "This was removed by the KampusOne team. The reason: " + reason.replace(/\?+$/, "").trim() + "." } : {});
  return { text: (sayResult("take_down", result) ?? "It is down.") + (!reason && (result as { takenDown?: boolean }).takenDown ? " Give me a reason and I will tell them more." : "") };
}

/* What stands in public. */

const checkWord = /\b(?:audit|scan|check|monitor|inspect|moderate|go through|look (?:through|into|at)|search|sweep)\b/, publicWord = /\b(?:feeds?|posts?|content|comments?|timeline|app|everything|everywhere|products?|platform)\b/, badWord = /\b(?:offensive|bad|inappropriate|insult\w*|abus\w*|threat\w*|nud\w*|sexual|violat\w*|guid?e?lines?|rules?|harass\w*|swear\w*|scams?|hate|harmful|toxic)\b/;
/** "Audit the feeds", "any offensive posts?", "check again": the whole look, at once and with what I could not read. */
async function audit(q: Q): Promise<Quick | null> {
  const said = q.flat.replace(/\?+$/, "").trim(), before = q.memory.history.at(-1), again = before?.role === "assistant" && recent(before, 60) && (scanned.test(before.content) || /\b(?:scan|offensive|breaks? the rules)\b/i.test(before.content)) && /^(?:(?:check|scan|look|audit|search|try)(?: (?:it|them|that|the feeds?|well|properly|very well))*(?: (?:again|once more|one more time))?|again|are you sure|you sure)$/.test(said);
  const asks = checkWord.test(said) && (publicWord.test(said) && badWord.test(said) || /\b(?:audit|scan|moderate)\b.*\b(?:feeds?|posts?|content|app|timeline)\b/.test(said)) || /^(?:is there |are there |do we have )?(?:any|show(?: me)?|find|list)(?: \w+)? (?:offensive|bad|inappropriate|abusive|harmful|flagged)\b.*\b(?:posts?|content|comments?|ones?|things?)\b/.test(said);
  if (!again && !asks || q.links.length || /\b(?:email|kira|code|bug|picture|image|support|student results?)\b/.test(said)) return null;
  const previous = again ? before?.data.about?.scan : undefined;
  const requested = /\b(?:last |past )?(\d{1,3}) days?\b/.exec(said);
  const days = previous?.days ?? (requested ? Number(requested[1]) : { today: 1, yesterday: 2, "7d": 7, "30d": 30, month: 31, "90d": 90, all: 365 }[(spanOf(said)?.key ?? "7d") as string] ?? 7);
  const named = /\b(?:at|in|from) (?!the\b)([a-z][\w -]{1,65}?)(?= (?:for|today|yesterday|over|last|during|in|and)\b|$)/.exec(said)?.[1];
  const school = previous?.school ?? (named ? (await findSchool(q.turn, named))?.name : undefined);
  const scan = { days, ...(school ? { school } : {}) };
  return { text: sayResult("scan_content", await q.run("scan_content", scan)) ?? "I could not check the posts just now.", links: [{ title: "Open Moderation", path: "/admin/moderation" }], about: { scan } };
}

/* People. */

const signIn = /\b(?:log(?:ged|s|ging)?[ -]?(?:ins?|on)|sign(?:ed|s|ing)?[ -]?ins?)\b/;
const signUp = /\b(?:sign(?:ed|s|ing)?[ -]?ups?|joined|registered|registrations?|new (?:users?|students?|accounts?))\b/;
const inApp = /\b(?:(?:open(?:ed)?|us(?:ed?|ing)|visit(?:ed)?|enter(?:ed)?|was on|were on|been on|came (?:on|to)) (?:the |our |to )?(?:app|kampusone)|came online|active|online)\b/;
const notVisits = /\b(?:can|cannot|can['’]?t|cant|unable|problems?|issues?|errors?|fail\w*|passwords?|otp|codes?|how (?:do|to|can|should)|staff|admins?|dashboard|sellers?|vendors?|riders?|agents?|plans?|subscri\w*|most|least|campaigns?|e-?mails?|streaks?|google|apple|kira|products?|accounts?)\b/;
const wholeFollow = /^(?:(?:and|so|okay|ok|but|also) )*(?:who(?: (?:are|were) (?:they|those|these|the (?:people|users)))?|names?|(?:the|their) names?|(?:what|wetin) (?:are|is|be) (?:their|the|dem) (?:names?|schools?)|who and (?:what|which|where)(?: (?:school|university|campus)s?)?|(?:what|which) schools?(?: (?:are|do|did|is) (?:they|those)(?: from)?)?|(?:the|their) (?:names?|schools?) and (?:names?|schools?)|(?:list|show|name|give)(?: me)? (?:them|their names?|the names?|names?|the list)|from (?:what|which) schools?|where are they from|(?:the )?(?:ones|people|users) that (?:logged|signed) in|logged in too|who (?:logged in|signed in|used the app|opened it))$/;
/** "Their profile info": everything that says who they are, not only a name. */
const profileWords = /^(?:(?:and|so|okay|ok|but|also) )*(?:(?:show|give|tell|send|drop|get|see|open|check|what(?:'s| is| are)|i (?:want|need)) (?:me |us )?)?(?:(?:the|their|dem|all|full|complete|more) )*(?:profiles?(?: (?:info(?:rmation)?|details?|data))?|info(?:rmation)?|details?|bios?|records?|user (?:info|details)|everything|more)(?: (?:of|about|on) (?:them|these|those|dem|the (?:people|users|students)))?(?: too)?$/;
/** Keep the actual metric, school and cutoff for a drill down. Never infer a filter from numbers in a previous answer. */
async function visits(q: Q): Promise<Quick | null> {
  const said = q.flat.replace(/\?+$/, "").trim(), last = q.memory.history.at(-1);
  const prior = last?.role === "assistant" && recent(last, 45) && !last.data.failed ? last.data.about?.cohort : undefined;
  const full = profileWords.test(said), details = full || wholeFollow.test(said) || /^(?:(?:show|give|tell) me )?(?:the |their )?(?:devices?|details|more|names? and (?:their )?schools?|what time|how long|breakdown|the rest)(?: too)?$/.test(said);
  const changePeriod = /^(?:(?:how|what) about |for )?(?:today|yesterday|(?:last|this) (?:week|month)|this year|(?:last |past )?(?:7|30|90) days)(?: too)?$/.test(said);
  const changeSchool = prior && /^(?:what about |how about |only )?(?:for |at |in |from )([a-z][\w -]{1,65})$/.exec(said)?.[1];
  const refresh = /^(?:check again|refresh|update|now|what about now)$/.test(said);
  const kind = signIn.test(said) ? "signins" : signUp.test(said) ? "registrations" : inApp.test(said) ? (/\bonline\b|\bnow\b/.test(said) && !spanOf(said) ? "online" : "activity") : null;
  const switched = /^(?:(?:what|how) about )?(?:(?:who |those (?:who |that ))?(?:logged in|signed in|used the app|signed up|joined|registered)|sign[ -]?(?:ups?|ins?)|logins?|new users?)(?: too| instead)?$/.test(said);
  const follows = Boolean(prior && (details || changePeriod || changeSchool || switched || refresh));
  if (!follows && (!kind || notVisits.test(said.replace(signUp, " ")) || !(/\b(?:who|whose|which|names?|list|show|how many|hw many|number of|anyone|anybody|ppl|people|users?|students?|total)\b/.test(said) || spanOf(said) || switched))) return null;
  if (kind === "activity" && !spanOf(said) && !/\b(?:app|kampusone)\b/.test(said)) return null;
  if (signIn.test(said) && signUp.test(said)) return null;
  const span = spanOf(said);
  const previous = follows ? prior : undefined;
  const rest = follows ? (changePeriod ? "" : changeSchool || "") : leftover(said.replace(signIn, " ").replace(signUp, " ").replace(inApp, " "), /^(?:who|whose|which|names?|list|show|how|many|hw|number|anyone|anybody|people|ppl|users?|students?|person|persons|today|yesterday|since|till|until|week|month|days?|hours?|hrs?|24h|24hrs|last|past|this|morning|their|them|schools?|what|give|tell|see|too|also|only|exactly|so|far|right|currently|from|about|that)$/);
  const school = await schoolIn(q, rest);
  if (school === undefined) return null;
  const scope = await resolveAdminScope(q.turn.env, q.turn.staff, school?.id ?? previous?.scope ?? undefined, "users.view");
  const where = school ? " at " + (short(school.name) ?? school.name) : previous?.where ?? "";
  const metric = kind ?? (changePeriod && previous?.metric === "online" ? "activity" : previous?.metric ?? "activity");
  const cohort: Cohort = {
    metric, scope, where, period: span?.key ?? previous?.period ?? "today", words: span?.words ?? previous?.words ?? "today",
    asOf: previous && !refresh && !changePeriod ? previous.asOf : Date.now(),
  };
  const links = [{ title: "Open People", path: "/admin/people" }];
  try {
    let found = await visitors(q.turn.env, cohort, full);
    // Nobody was there when he asked first. Who came since then is what he wants to know now.
    if (!found.total && previous && details && cohort.asOf < Date.now() - 60_000) { cohort.asOf = Date.now(); found = await visitors(q.turn.env, cohort, full); }
    const limit = full ? 10 : details ? 30 : /\b(?:how many|hw many|number of)\b/.test(said) && found.total > 8 ? 5 : 12, one = full && found.total === 1 ? found.people[0] : undefined;
    return { text: sayVisits(found, cohort, limit, full), links: one ? [{ title: "Open the full record", path: "/admin/people?person=" + one.id }] : links, about: { cohort, ...(one ? { person: { id: one.id, name: one.name } } : {}) } };
  } catch {
    return { text: "I couldn't read that activity report just now. The count is unavailable.", links, about: { cohort } };
  }
}
/** "Do all new users have their timetable uploaded?", "who has no school?" */
async function setUpNow(q: Q): Promise<Quick | null> {
  const said = q.flat.replace(/\?+$/, "").trim(), part = partIn(said), last = q.memory.history.at(-1), prior = last?.role === "assistant" && recent(last, 45) ? last.data.about?.cohort : undefined;
  if (part === undefined || !(q.asks || /^(?:who|which|list|show|how many|hw many|do|have|has|did|is|are|check|users?|people|students?)\b/.test(said)) || /^(?:can|could|will|would|should|how (?:do|to|can)|why|when|where)\b/.test(said)) return null;
  if (!/\b(?:upload(?:ed)?|add(?:ed)?|set(?: ?-?up)?|fill(?:ed)?|have|has|had|got|put|chosen|chose|choose|pick(?:ed)?|select(?:ed)?|complete(?:d|ly)?|finish(?:ed)?|without|missing|lack(?:s|ing)?|no|not|incomplete|onboarded)\b/.test(said) || !/\b(?:users?|students?|people|ppl|everyone|everybody|they|them|who|accounts?|members?|all)\b/.test(said)) return null;
  // "How many schools have users?" counts schools, not accounts.
  const subject = said.search(/\b(?:users?|students?|people|ppl|everyone|everybody|they|them|who|accounts?|members?|all)\b/), thing = said.search(/\b(?:time ?tables?|pictures?|photos?|pics?|dp|avatars?|departments?|dept|facult\w+|levels?|schools?|universit\w+|campus)\b/);
  if (thing >= 0 && thing < subject && !/\b(?:no|without|missing)\b/.test(said)) return null;
  const span = spanOf(said), fresh = signUp.test(said) || /\bnew(?:ly)?\b/.test(said) || /\b(?:they|them)\b/.test(said) && prior?.metric === "registrations", hours = hoursIn(said);
  const rest = leftover(said.replace(signUp, " "), /^(?:time|tables?|timetables?|profiles?|pictures?|photos?|pics?|dp|avatars?|departments?|dept|faculty|faculties|levels?|courses?|schools?|universit(?:y|ies)|campus|upload(?:ed)?|add(?:ed)?|sets?|set-up|fill(?:ed)?|complete(?:d|ly)?|finish(?:ed)?|without|missing|lacks?|lacking|no|incomplete|onboarded|new|newly|who|whose|which|list|how|many|hw|everyone|everybody|they|them|their|ppl|put|chosen|chose|choose|pick(?:ed)?|select(?:ed)?|still|already|any|anyone|them|those|last|past|hrs?|h|hours?|days?|week|month|full|fully|properly|well|done|don't|doesn't|haven't|hasn't|havent|hasnt|dont|details?|info|yet)$/);
  const school = await schoolIn(q, rest);
  if (school === undefined) return null;
  const window = hours && !span ? { start: new Date(Date.now() - hours * 3_600_000).toISOString(), end: null, words: `in the last ${hours} hours` } : fresh || span ? (({ key, words }) => ({ ...insightPeriod(key), words }))(span ?? (prior?.metric === "registrations" ? { key: prior.period, words: prior.words } : { key: "7d" as const, words: "in the last 7 days" })) : null;
  // "Have they completed their profile now?", an hour after his notice, is about the people who got it.
  const wrote = !window && !school && /\b(?:they|them|their|those|these)\b/.test(said) && !/\b(?:all|every\w*|users?|students?|people|ppl|accounts?|members?)\b/.test(said) ? q.memory.acts.find((act) => act.here && act.kind === "notice" && act.status === "DONE" && Date.now() - Date.parse(act.decided_at ?? act.created_at) < 48 * 3_600_000) : undefined;
  const people = wrote ? (await noticeOf(q.turn.env, q.turn.staff, wrote.id))?.payload.userIds ?? [] : [];
  const scope = await resolveAdminScope(q.turn.env, q.turn.staff, school?.id, "users.view"), found = await setUp(q.turn.env, { scope, since: window?.start ?? null, until: window?.end ?? null, people: people.length ? people : null }, part);
  return { text: saySetUp(found, part, [school ? "at " + (short(school.name) ?? school.name) : "", window ? "who joined " + window.words : "", people.length ? "you wrote to" : ""].filter(Boolean).join(" "), /^(?:do|does|did|have|has|is|are|all|every)\b/.test(said)), links: [{ title: "Open People", path: "/admin/people" }] };
}
const him = /^(?:this|that|the|same)? ?(?:user|person|student|guy|girl|account|one|him|her|them|he|she|his|hers)$/;
async function record(q: Q, query: string): Promise<Quick | null> {
  const found = await onePerson(q.turn, query, null).catch((error: unknown) => (error instanceof AppError ? error.message : null));
  if (!found || typeof found === "string") return found && (!q.sure || query.startsWith("@")) ? { text: found } : null;
  const result = await q.run("customer_record", { person: found.id });
  return { text: sayResult("customer_record", result) ?? found.name, about: { person: { id: found.id, name: found.name } }, links: [{ title: "Open the full record", path: "/admin/people?person=" + found.id }] };
}
/** A bare name could refer to somebody in the conversation, not an account. */
export function ambiguousIdentityQuestion(question: string): boolean {
  const flat = flatten(question).replace(before, "").replace(after, "").trim();
  const name = /^(?:who is|who's|whos|do you know|tell me about)\s+(.{2,60})$/.exec(flat)?.[1]?.replace(/\?+$/, "").trim();
  return Boolean(name && name.split(" ").length <= 3 && !/@|\b(?:user|student|account|profile|record|person|username|you|your|our|the|a|an|noah|kira|waiting|online|active|tagged|joined|best|top|most)\b/.test(name) && !him.test(name));
}
async function person(q: Q): Promise<Quick | null> {
  if (ambiguousIdentityQuestion(q.turn.question)) return q.sure ? null : { text: "Who do you mean in this conversation? If you mean a KampusOne account, give me its name or @username." };
  const strong = /^(?:give me|show me|show|get|get me|send me|open|see|check|pull(?: up)?|find|i want|i need|what(?:'s| is| are)|tell me)?\s*(?:me )?(?:all |the |full |complete |every |everything |entire )*(?:records?|details?|info(?:rmation)?|profile|data|history|file|everything|activity)\b(?: (?:for|of|about|on|from|we have on|you have on|that you have on))*\s+(.{2,60})$/.exec(q.flat)
    ?? /^(?:the )?(?:user|person|student|account)(?: that is| who is| that's)?(?: named| called| with the username| with username| name)\s+(.{2,60})$/.exec(q.flat);
  const weak = /^(?:who is|who's|whos|do we have|find|look up|search(?: for)?|do you know|tell me about|look for)\s+(?:the user |user |a user (?:named|called) |someone (?:named|called) )?(.{2,60})$/.exec(q.flat);
  const wanted = (strong ?? weak)?.[1]?.replace(/\?+$/, "").replace(/^(?:the )?(?:user|person|student|account)\s+(?=@|\S{3,})/, (words) => (him.test((strong ?? weak)![1]!.replace(/\?+$/, "").trim()) ? words : "")).trim();
  if (!wanted) return null;
  if (him.test(wanted)) {
    const last = [...q.memory.history].reverse().find((past) => past.data.about?.person)?.data.about?.person;
    return last ? record(q, last.id) : q.sure ? null : { text: "Who do you mean? Give me the name, the @username, or the link of the profile." };
  }
  if (/^(?:kira|you|your|noah|the owner|the boss|online|waiting)\b/.test(wanted) || !strong && (wanted.split(" ").length > 3 || /\b(?:the|a|an|our|best|top|most|highest|new|online|active|seller|sellers|users|students|people|joined)\b/.test(wanted))) return null;
  return record(q, wanted);
}

/* Numbers. */
const crowdWord = /\b(?:users?|people|students?|accounts?|members?|persons?|customers?|sign ?ups?|registrations?|downloads?)\b/, howMany = /\bhow many\b|\bnumber of\b|\btotal (?:number|users?|people|students?|accounts?|members?)\b|\buser count\b|\bcount of\b|\bhw many\b/;
async function crowds(q: Q): Promise<Quick | null> {
  const online = /\b(?:online|on the app now|using the app (?:right )?now|active (?:right )?now)\b/.test(q.flat), joined = /\b(?:who|which)\b.*\b(?:joined|signed up|registered)\b|^(?:any |the |show me |list |see |our )*(?:new|newest|latest|recent) (?:users?|people|students?|accounts?|members?|sign ?ups?)\b|\b(?:joined|signed up|registered|new users?|new students?|new people|new accounts?|new members?)\b/.test(q.flat);
  if (!(howMany.test(q.flat) && crowdWord.test(q.flat) || online || joined && (q.asks || /^(?:any|the|show|list|see|new|newest|latest|recent|who)/.test(q.flat)))) return null;
  const span = spanOf(q.flat), rest = leftover(q.flat.replace(howMany, " ").replace(crowdWord, " "), /^(?:who|which|list|newest|latest|recent|names?|customers?|persons?|downloads?|registrations?|signups?|ups|our|they|now)$/), school = await schoolIn(q, rest);
  if (school === undefined) return null;
  const where = school ? " at " + (short(school.name) ?? school.name) : "";
  if (online && !joined) { const seen = await crowd(q.turn.env, "today", school?.id ?? null); return { text: `${seen.now ? count(seen.now, "person is", "people are") + " in the app right now" : "Nobody is in the app this minute"}${where}. ${count(seen.opened, "person has", "people have")} opened it today.` }; }
  if (joined || span && /\bjoin|\bsign(?:ed)? ?up|\bregister|\bnew\b/.test(q.flat)) {
    const key = span ?? { key: "7d" as const, words: "in the last 7 days" }, seen = await crowd(q.turn.env, key.key, school?.id ?? null);
    return { text: `${seen.joined ? count(seen.joined, "person", "people") : "Nobody"} joined${where} ${key.words}${seen.joined ? ": " + names(seen.newest) : ""}.${seen.before && earlier[key.key] ? ` It was ${seen.before} ${earlier[key.key]}.` : ""} That makes ${count(seen.active, "active account")}.`, links: [{ title: "Open People", path: "/admin/people" }] };
  }
  const [today, week] = await Promise.all([crowd(q.turn.env, "today", school?.id ?? null), crowd(q.turn.env, "7d", school?.id ?? null)]), all = count(today.active, "active user");
  if (span && span.key !== "all") { const seen = span.key === "today" ? today : span.key === "7d" ? week : await crowd(q.turn.env, span.key, school?.id ?? null); return { text: `${count(seen.opened, "person", "people")} used the app${where} ${span.words}, and ${seen.joined ? count(seen.joined, "new person", "new people") : "nobody new"} joined. In all there are ${all}.` }; }
  return { text: pick(q, [`We have ${all}${where}.`, `${all}${where}, as of ${clockOf(Date.now())}.`, `Right now there are ${all}${where}.`]) + ` ${today.joined ? count(today.joined, "person", "people") + " joined today" : "Nobody joined today yet"}, ${week.joined} in the last 7 days. ${count(today.opened, "person", "people")} opened the app today${today.now ? ", " + today.now + " of them right now" : ""}.` };
}
const moneyWord = /\b(?:revenue|sales?|income|earn(?:ings?)?|turnover|profits?|sold|gross|payments?|money|cash|commission|service charges?|made|make|earned|generated)\b/;
async function money(q: Q): Promise<Quick | null> {
  if (!moneyWord.test(q.flat) || !(q.asks || /^(?:how|what|show|any|our|total|today|todays|today's|sales?|revenue|income|give|tell)\b/.test(q.flat))) return null;
  const rest = leftover(q.flat, /^(?:revenue|sales?|income|earnings?|turnover|profits?|sold|gross|payments?|money|cash|commission|service|charges?|made|make|earned|generated|today's|todays|come|came|into|business|naira|well|amount|enter|entered|earn|earning|vendors?|sellers?|tutors?|riders?)$/), school = await schoolIn(q, rest);
  if (school === undefined) return null;
  // "How much did vendors make" asks for the other side of the same money.
  if (/\b(?:vendors?|sellers?|tutors?|riders?)\b/.test(q.flat)) {
    if (!/\b(?:made|make|earn(?:ed|ing|ings)?|got|get|income|money|revenue)\b/.test(q.flat)) return null;
    const time = spanOf(q.flat) ?? { key: "all" as const, words: "so far" }, sold = await takings(q.turn.env, time.key, school?.id ?? null);
    return { text: sold.payments ? `${naira(sold.gross - sold.keeps)} went to sellers, tutors and riders ${time.words}, out of ${naira(sold.gross)} from ${count(sold.payments, "payment")}. You kept ${naira(sold.keeps)}.` : `No payment ${time.words}, so sellers earned nothing yet.`, links: [{ title: "Open Money", path: "/admin/finance" }] };
  }
  const span = spanOf(q.flat), id = school?.id ?? null, where = school ? " at " + (short(school.name) ?? school.name) : "", types: Record<string, string> = { STORE: "the marketplace", COLLECTION: "collections", KIRA: "Kira plans", MATERIAL: "study materials", TUTORIAL: "tutorials", WRITING_REPORT: "writing reports" };
  const link = [{ title: "Open Money", path: "/admin/finance" }];
  if (span && span.key !== "all") {
    const [sold, last] = await Promise.all([takings(q.turn.env, span.key, id), span.key === "today" ? takings(q.turn.env, "yesterday", id) : null]), best = sold.kinds[0];
    const compare = last ? (last.gross ? ` Yesterday it was ${naira(last.gross)} in the whole day.` : "") : sold.before && earlier[span.key] ? ` It was ${naira(sold.before)} ${earlier[span.key]}.` : "";
    return { text: sold.payments ? `${naira(sold.gross)} came in${where} ${span.words}, from ${count(sold.payments, "payment")}. You keep ${naira(sold.keeps)}.${sold.kinds.length > 1 && best ? " Most of it from " + (types[best.kind] ?? best.kind.toLowerCase()) + "." : ""}${compare}` : `No payment${where} ${span.words}.${compare}`, links: link };
  }
  const [all, month, today] = await Promise.all([takings(q.turn.env, "all", id), takings(q.turn.env, "month", id), takings(q.turn.env, "today", id)]);
  if (!all.payments) return { text: `No payment has come in${where} yet. The first one shows here the minute it is paid.`, links: link };
  return { text: pick(q, [`${naira(all.gross)} has come in${where} so far, from ${count(all.payments, "payment")}. You keep ${naira(all.keeps)} of it.`, `So far${where}: ${naira(all.gross)} from ${count(all.payments, "payment")}, and ${naira(all.keeps)} of that is yours.`]) + `\n- This month: ${month.payments ? naira(month.gross) + " from " + count(month.payments, "payment") + (month.before ? ", last month it was " + naira(month.before) : "") : "nothing yet" + (month.before ? ", last month it was " + naira(month.before) : "")}.\n- Today: ${today.payments ? naira(today.gross) + " from " + count(today.payments, "payment") : "nothing yet"}.${all.last ? `\n- The last one: ${naira(all.last.gross)} for ${all.last.item}${all.last.buyer ? " from " + all.last.buyer : ""}, ${whenWas(all.last.at)}.` : ""}`, links: link };
}
async function things(q: Q): Promise<Quick | null> {
  if (!howMany.test(q.flat)) return null;
  const words = q.flat.replace(/\?/g, " ").split(" "), what = words.flatMap((word) => countableWords.find(([pattern]) => pattern.test(word)) ?? []) as unknown as [RegExp, Parameters<typeof countThings>[1]], span = spanOf(q.flat);
  if (/\bverified\b/.test(q.flat) && !leftover(q.flat.replace(howMany, " "), /^(?:verified|sellers?|vendors?|tutors?|shops?|badges?|verification)$/)) {
    const sellers = /\b(?:sellers?|vendors?|tutors?|shops?)\b/.test(q.flat), found = firstRow(await database(q.turn.env).execute<{ total: number; names: string[] | null }>(sql`select count(*)::int total,(array_agg(x.name order by x.name))[1:6] names from noah_data.people x where x.verified_badge and x.status='ACTIVE' and (${!sellers} or cardinality(coalesce(x.sells_as,'{}'))>0)`))!;
    return { text: found.total ? `${count(found.total, sellers ? "seller has" : "person has", sellers ? "sellers have" : "people have")} the verified badge: ${(found.names ?? []).join(", ")}${found.total > 6 ? " and more" : ""}.` : `No ${sellers ? "seller" : "account"} has the verified badge yet. Write “verify @username” and I give it.`, links: [{ title: "Open People", path: "/admin/people" }] };
  }
  if (/\bsellers?\b|\bvendors?\b|\btutors?\b|\briders?\b/.test(q.flat)) {
    const school = await schoolIn(q, leftover(q.flat.replace(howMany, " "), /^(?:sellers?|vendors?|tutors?|riders?|selling)$/));
    if (school === undefined || span) return null;
    const found = await activeSellers(q.turn.env, school?.id ?? null);
    return { text: `${count(found.people, "person sells", "people sell")} on KampusOne${school ? " at " + short(school.name) : ""}: ${count(found.shops, "shop")}, ${count(found.tutors, "tutor")} and ${count(found.riders, "rider")}.`, links: [{ title: "Open Sellers", path: "/admin/sellers/active" }] };
  }
  if (/\bschools?\b|\buniversit(?:y|ies)\b|\bcampuses\b/.test(q.flat)) {
    if (leftover(q.flat.replace(howMany, " "), /^(?:schools?|university|universities|campuses|listed|covered)$/)) return null;
    const found = await schoolsInUse(q.turn.env);
    return { text: `${found.listed} schools are listed, and students from ${found.used} of them have joined. The biggest: ${found.top.map((school) => (short(school.name) ?? school.name) + " with " + school.people).join(", ")}.` };
  }
  if (!what.length) return null;
  const school = await schoolIn(q, leftover(q.flat.replace(howMany, " "), new RegExp(what[0].source + "|^(?:kira|answer|answered|asked|placed|published|uploaded|made|marketplace|market|store|feed)$")));
  if (school === undefined) return null;
  const found = await countThings(q.turn.env, what[1], span?.key ?? "7d", school?.name ?? null);
  return { text: span && span.key !== "all" ? `${count(found.span, found.one, found.many)} ${span.words}, ${found.total.toLocaleString("en-NG")} in all.` : `${count(found.total, found.one, found.many)} in all${school ? " at " + short(school.name) : ""}, ${found.span} of them in the last 7 days.` };
}

/** Who leads, what sells best, who pays. */
async function ranks(q: Q): Promise<Quick | null> {
  const words = q.flat.replace(/\?+$/, "").trim(), rank = rankFor(words);
  // "Who and what school", "which school are they from": about the people of the last answer, not a ranking.
  if (/^(?:and |so )*who and (?:what|which)\b|\b(?:they|their|them|those|these)\b/.test(words) && q.memory.history.some((past) => past.role === "assistant" && recent(past, 30))) return null;
  if (!rank || words.split(" ").length > 16 || /\b(?:why|should|vs|versus|compare|between|email|tag|send|than)\b|^(?:(?:tell|give|write|text) (?!me\b|us\b)|message|thank|reward|congrat\w*|pay|verify|ban|suspend|warn|ask|invite|notify|inform|remove|delete|add|make|create|prepare|call)\b/.test(words)) return null;
  const extra = /^(?:people|paid|paying|premium|pro|plus|plans?|subscri\w+|android|iphones?|ios|web|website|browser|laptops?|devices?|phones?|complain\w*|about|issues?|problems?|common|main|messages?|dms|sends?|sent|texts?|chatted|texted|power|anyone|anybody|they|kira's|person|where|from|per|each)$/;
  const school = await schoolIn(q, leftover(words, new RegExp(rankWords.source + "|" + extra.source)));
  if (school === undefined) return null;
  const found = await rank.answer({ env: q.turn.env, span: spanOf(q.flat), school: school?.name ?? null });
  return { text: found.text, links: [found.page] };
}
/** "Where do I see payouts", "how do I add a song": the page, where it stands in the menu, and what to press. */
async function where(q: Q): Promise<Quick | null> {
  const page = pageFor(q.flat.replace(/\?+$/, "").trim());
  return page ? { text: `${page.title}, in the menu under ${page.under}.${page.how ? " " + page.how : ""}`, links: [{ title: "Open " + page.title, path: "/admin/" + page.path }] } : null;
}
/** Orders that would hit everybody at once are refused in words, whatever the hour. */
async function guard(q: Q): Promise<Quick | null> {
  if (!/^(?:delete|remove|wipe|erase|clear|ban|suspend|block) (?:all|every|everyone|everybody|the whole|the entire)\b.{0,40}\b(?:users?|accounts?|people|students?|data|database|posts?|products?|messages?|everything|everyone|everybody)$|^(?:delete|wipe|erase|clear) (?:everything|the (?:database|app)|kampusone)$/.test(q.flat)) return null;
  return { text: pick(q, ["That is one thing I never do in one go. Give me one name or one link, and I act on that one.", "No, not everybody at once. Tell me which account or post it is about, and I handle that one."]) };
}

/* The state of things. */
async function storage(q: Q): Promise<Quick | null> {
  if (/\bbuckets?\b|\bwhere (?:are|do|is)\b.*\b(?:files?|pictures?|photos?|videos?|images?|data|uploads?|kept|stored?|saved?|live)\b|\b(?:which|what)\b.*\b(?:database|cloud storage|storage (?:provider|service))\b/.test(q.flat) && !leftover(q.flat, /^(?:which|storage|cloud|buckets?|files?|pictures?|photos?|videos?|images?|data|uploads?|uploaded|kept|keep|stored?|storing|saved?|saving|live|database|provider|service|name|names|r2|kind|type|connected)$/)) {
    const report = await storageReport(q.turn.env), of = (place: string) => { const found = report.places.find((item) => item.place === place); return found ? size(found.bytes) : null; };
    return { text: many(["Files are in Cloudflare R2, in two buckets:", ...buckets.map((bucket) => `- ${bucket.name}: ${bucket.holds}${of(bucket.place) ? ", " + of(bucket.place) : ""}`), `The database is PostgreSQL at Neon${of("neon") ? ", " + of("neon") : ""}.${report.files ? ` ${size(report.files.left)} of the free ${size(report.files.limit)} for files is left.` : ""}`]), links: [{ title: "Open Storage", path: "/admin/controls/repairs" }] };
  }
  if (!/\b(?:storage|disk|space)\b/.test(q.flat) || leftover(q.flat, /^(?:storage|disk|space|left|remain|remaining|remains|used|free|full|gb|bucket|r2|database|we've|still)$/)) return null;
  const report = await storageReport(q.turn.env), database = report.places.find((place) => place.place === "neon");
  return { text: `${report.files ? `${size(report.files.left)} of ${size(report.files.limit)} is still free for files, ${size(report.files.used)} is used.` : "No file storage is connected."}${database ? ` The database holds ${size(database.bytes)}.` : ""}${report.files && report.files.left / report.files.limit < 0.15 ? " That is getting tight." : " Nothing to worry about."}`, links: [{ title: "Open Storage", path: "/admin/controls/repairs" }] };
}
const queueWords = (queue: Awaited<ReturnType<typeof waiting>>) => [
  queue.support ? count(queue.support, "support message") : "", queue.reports ? count(queue.reports, "reported post") : "", queue.reviews ? count(queue.reviews, "content check") : "", queue.applications ? count(queue.applications, "seller application") : "", queue.products ? count(queue.products, "product") + " to approve" : "", queue.materials ? count(queue.materials, "study material") + " to approve" : "", queue.payouts ? count(queue.payouts, "payout request") : "", queue.disputes ? count(queue.disputes, "dispute") : "", queue.jobs ? count(queue.jobs, "background job") + " failing" : "",
].filter(Boolean);
const inbox = /^(?:who(?:'s| is|s)? (?:still )?(?:waiting(?: for)?(?: (?:me|us|support|help|(?:an |my |our )?(?:answers?|repl(?:y|ies))(?: from (?:support|us|me))?))?|(?:wrote|writing) to (?:support|us)|needs? help)|(?:show(?: me)? |open |check |any |the |my |new |list )*(?:open )?support(?: (?:messages?|requests?|inbox|tickets?|cases?|chats?))?|(?:any|new|show me the|show the) (?:complaints?|tickets?|requests?))$/;
async function whatWaits(q: Q): Promise<Quick | null> {
  if (inbox.test(q.flat.replace(/\?+$/, "").trim())) return { text: sayResult("support_inbox", await q.run("support_inbox", { state: "WAITING" })) ?? "Nobody is waiting for an answer.", links: [{ title: "Open Support", path: "/admin/support" }] };
  const mineNow = /^(?:is |are )?(?:any ?(?:one|body|thing)|somebody|someone|something|there anything) (?:is )?(?:waiting|pending)(?: (?:for|on) (?:me|us))?$|^what (?:should|must|do|can) i (?:do|need to do|have to do|look at|work on|handle|focus on)(?: (?:first|next|now|today|this morning))*$|^(?:what(?:'s| is) next|my (?:day|agenda|work)(?: today)?|what (?:needs|requires) (?:me|my attention))$/.test(q.flat.replace(/\?+$/, "").trim());
  if (!mineNow && !/^(?:what(?:'s| is| are|s)?|which|anything|any|something|show(?: me)?|the)?\s*(?:the |my |other )?(?:things?|stuff|works?|items?|tasks?|requests?|approvals?)?\s*(?:is |are |that are |that is |still )*(?:waiting|pending|left to do|needs? (?:me|my attention)|on my (?:desk|plate))\b/.test(q.flat) || !mineNow && leftover(q.flat, /^(?:which|anything|something|things?|stuff|works?|items?|tasks?|requests?|approvals?|waiting|pending|left|needs?|attention|desk|plate|still|other)$/)) return null;
  const [queue, list] = await Promise.all([waiting(q.turn.env), openList(q.turn.env, q.turn.staff.id)]), parts = queueWords(queue), mine = q.memory.acts.filter((act) => act.status === "PENDING" && !act.expired);
  const support = queue.support ? (await database(q.turn.env).execute<{ person: string; subject: string; since: string }>(sql`select coalesce(p.display_name,'A student') person,r.subject,r.last_message_at::text since from public.support_requests r left join public.profiles p on p.user_id=r.user_id where r.status<>'RESOLVED' and r.awaiting='STAFF' order by r.last_message_at limit 3`)).rows : [];
  if (!parts.length && !mine.length && !list.length) return { text: pick(q, ["Nothing. Everything is answered and approved.", "Your desk is clear. Nothing waits for you.", "All clear, nobody is waiting for you."]) };
  return { text: many([parts.length ? "Waiting for you: " + parts.join(", ") + "." : "Nobody is waiting for you.", ...support.map((item) => `- ${item.person} wrote about ${quoted(item.subject, 70)}, ${whenWas(item.since)}`), mine.length ? "- Ready for your “send it”: " + mine.slice(0, 3).map(actWords).join("; ") : "", list.length ? `- On your list: ${list.slice(0, 3).map((item) => item.words).join("; ")}${list.length > 3 ? " and " + (list.length - 3) + " more" : ""}` : ""]), links: queue.support ? [{ title: "Open Support", path: "/admin/support" }] : [{ title: "Open the dashboard", path: "/admin" }] };
}
const many = (parts: string[]) => parts.filter(Boolean).join("\n");
async function lines(q: Q) {
  const { env, staff } = q.turn, [today, sold, month, queue, list] = await Promise.all([crowd(env, "today", null), takings(env, "today", null), takings(env, "month", null), waiting(env), openList(env, staff.id)]), parts = queueWords(queue);
  const moving = q.memory.acts.find((act) => act.kind === "email" && act.status === "DONE" && Date.now() - Date.parse(act.decided_at ?? act.created_at) < 86_400_000), ready = q.memory.acts.filter((act) => act.status === "PENDING" && !act.expired);
  return { today, sold, parts, all: [
    `- ${today.joined ? count(today.joined, "person", "people") + " joined today: " + names(today.newest) : "Nobody new today"}. ${count(today.opened, "person", "people")} opened the app${today.now ? ", " + today.now + " right now" : ""}. ${count(today.active, "account")} in all.`,
    `- ${sold.payments ? naira(sold.gross) + " today from " + count(sold.payments, "payment") : "No payment today"}${month.payments ? `. This month ${naira(month.gross)}, you keep ${naira(month.keeps)}` : ""}.`,
    parts.length ? "- Waiting for you: " + parts.join(", ") + "." : "- Nobody is waiting for you.",
    moving ? `- Your email ${quoted(moving.subject ?? moving.title, 60)} ${moving.campaign === "COMPLETED" ? "reached " + (moving.accepted ?? 0) + " of " + (moving.people ?? 0) : "is still going out, " + (moving.accepted ?? 0) + " of " + (moving.people ?? 0)}.` : "",
    ready.length ? "- Ready for your “send it”: " + ready.slice(0, 2).map(actWords).join("; ") + "." : "", list.length ? "- On your list: " + count(list.length, "thing") + "." : "",
  ].filter(Boolean) };
}
const partOfDay = () => { const hour = (new Date().getUTCHours() + 1) % 24; return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"; };
const hello = /^(?:hey|hi|hello|yo|good (?:morning|afternoon|evening|day)|morning|evening|sup|what'?s up|whats up|wassup|how far|howfar|hafa|how are you|how you dey|how body|how are you doing|how's it going|you there|are you there|u dey)(?:[ ,]+(?:there|noah|today|now|doing|na|dey|man|my guy|my man|how far|how are you|how you dey|what's up|good (?:morning|afternoon|evening)))*$/;
async function talk(q: Q, first: string): Promise<Quick | null> {
  const clean = q.flat.replace(/\?+$/, "").trim(), said = first.replace(/\?+$/, "").trim(), named = said.replace(/^(?:(?:hey|hi|hello|yo|ok|okay) )?noah\b[ ,]*/, "").trim(), greeting = hello.test(said) || said === "noah" || named !== "" && hello.test(named);
  if (!said || /^(?:omg|omo+|oh my(?: god| days)?|my god|wow+|whoa|chai+|ehn+|eh+|haba|ah+|oh no|damn|jesus|yikes|no way|na wa(?: o)?|wahala)(?: (?:o+|wow|god|noah|omg|this is (?:crazy|serious|much|a lot|bad|good|great|nice)))*$/.test(said)) {
    // Only a feeling, no words to act on. It is about what I said last.
    const last = [...q.memory.history].reverse().find((past) => past.role === "assistant" && recent(past, 60) && !past.data.failed);
    if (!said && !/:(?:cry|sob|cold_sweat|scream|fearful|rage|angry|disappointed|weary|worried)|😰|😱|😭|😢|😡|😨|😩|😟/.test(q.turn.question)) return { text: pick(q, ["Glad you like it.", "I am here.", "Good."]) };
    return { text: last && /nothing to worry about/i.test(last.content) ? pick(q, [`Easy, ${q.memory.name}. There is plenty of room left.`, `No panic, ${q.memory.name}. We are far from full.`]) : last && /no job is failing|all clear|everything is running|works? fine/i.test(last.content) ? pick(q, [`Easy, ${q.memory.name}. Nothing is wrong.`, `No panic, ${q.memory.name}. All is well.`]) : pick(q, ["Good shock or bad shock? Tell me, and I act on it.", "I know. Say the word if you want me to do something about it.", `Talk to me, ${q.memory.name}. What part?`]) };
  }
  if (/^(?:good ?night|gn|nighty? ?night|sleep well|i(?:'m| am) (?:going to (?:bed|sleep)|off to (?:bed|sleep)|sleeping)|let me sleep|i (?:want to|wan|wanna) sleep)(?: (?:noah|boss|bro|now|o))*$/.test(said)) return { text: pick(q, [`Good night, ${q.memory.name}. I keep watch, and what cannot wait reaches you.`, `Sleep well, ${q.memory.name}. I am on it until you are back.`]) };
  if (/^(?:who(?:'s| is|s)? (?:your|the) (?:boss|owner|oga|head|creator|master|founder)(?: of (?:you|kampusone|this app))?|who (?:made|built|created|owns|controls|trained|runs) (?:you|kampusone|this app)|who do you (?:work for|answer to|report to)|who am i|do you know (?:me|who i am))$/.test(said.replace(/^noah /, ""))) return { text: pick(q, [`You, ${q.memory.name}. You founded KampusOne, and I work for you alone.`, `${q.memory.name}. KampusOne is yours, and I take orders from nobody else.`]) };
  if (/^(?:what(?:'s| is)? (?:the )?(?:time|date|day)(?: (?:is it|now|today|is today))*|what (?:time|day|date) (?:is it|is today|are we)(?: (?:now|today))?|today's date)$/.test(clean)) return { text: `${new Date().toLocaleTimeString("en-US", { timeZone: "Africa/Lagos", hour: "numeric", minute: "2-digit" }).replace(/\u202f/g, " ")}, ${new Date().toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", weekday: "long", day: "numeric", month: "long", year: "numeric" })}.` };
  if (/^(?:what(?:'s| is|s)? (?:happening|going on|new|the (?:update|latest|gist|news))|any (?:updates?|gist|new thing)|updates?|update me|brief me|(?:give me |send me )?(?:an? |the |my )?(?:quick |daily |today's )?(?:update|brief|briefing|summary|report|gist)(?: (?:for|of) today)?|status(?: report)?|how (?:are we|is kampusone|is the app|are things|is everything|is business|was today|is today|is today going|is it going|is the day going)(?: doing| going)?(?: today)?|wetin (?:dey )?(?:happen|sup)(?:ing)?|how market)$/.test(clean)) {
    const now = await lines(q);
    return { text: pick(q, ["Here is today so far.", "This is where we are.", `${new Date().toLocaleDateString("en-GB", { weekday: "long", timeZone: "Africa/Lagos" })} so far:`]) + "\n" + now.all.join("\n"), links: [{ title: "Open the dashboard", path: "/admin" }] };
  }
  if (greeting) {
    const now = await lines(q), useful = now.parts.length ? "Waiting for you: " + now.parts.slice(0, 2).join(" and ") + "." : now.sold.payments ? `${naira(now.sold.gross)} came in today.` : now.today.joined ? `${count(now.today.joined, "person", "people")} joined today.` : `${count(now.today.opened, "person", "people")} opened the app today, and nobody is waiting for you.`;
    if (said === "noah" || /\b(?:there|around|awake|online)\b/.test(named || said)) return { text: pick(q, [`I am here, ${q.memory.name}. ${useful}`, `Always. ${useful}`]) };
    return { text: /how (?:are|you|far|body)|howfar|hafa|going|u dey/.test(first) ? pick(q, [`I dey. ${useful}`, `All good here, ${q.memory.name}. ${useful}`, `Running well. ${useful}`]) : pick(q, [`${partOfDay()}, ${q.memory.name}. ${useful}`, `Hey ${q.memory.name}. ${useful}`, `${partOfDay()}. ${useful}`]) };
  }
  if (/^(?:thanks?|thank you|thank u|tnx|thx|nice|nice one|good job|well done|great|great job|perfect|awesome|wow|cool|love it|i love it|sharp|correct|e good|good|good work|you try|you too much|e se|imela|nagode)(?: (?:noah|man|bro|so much|very much|a lot|work|job|my guy|one|boy))*$/.test(clean)) return { text: pick(q, ["Anytime.", "That is what I am here for.", "My pleasure.", "Glad it worked."]) };
  if (/\bkampus ?one\b.{0,30}\bnot\b.{0,14}\bcampus[ -]?one\b/.test(first)) return { text: pick(q, ["Right: KampusOne, one word with a K. That is how I write it everywhere.", "Understood. It is KampusOne, and I will not write it any other way."]) };
  if (/^(?:(?:ok|okay|okk|alright|aight|k|noted|got it|i see|i hear|understood|no wahala|no wam|no yawa|no shaking|no vex|no worries|no problem|we move|e go be|fine|later|hmm+|lol|haha+)(?: (?:bro|boss|guy|my guy|man|noah|jare|o|sha|dear))*[ ,]*)+$/.test(first.replace(/\?+$/, "").trim())) { const ready = q.memory.acts.find((act) => act.here && act.status === "PENDING" && !act.expired && Date.now() - Date.parse(act.created_at) < 3_600_000); return { text: ready ? `One thing: ${actWords(ready)} still waits. Write “send it” when you want it out.` : pick(q, ["Good.", "Alright.", "I am here."]) }; }
  if (/^(?:what can you do|what do you do|help|help me|how can you help(?: me)?|what are you able to do|who are you|what are you|introduce yourself)$/.test(clean)) return { text: "I run the day-to-day of KampusOne with you. Ask me the way you would ask a person:\n- “How are sales this week?”, “who joined today?”\n- Paste a post link and write “take it down”, or “put it back”\n- “Everything about @username”\n- “Send everyone an email about …”, then “how is it going?”\n- “Tag @username as ambassador”, “add call the printer to my list”\n- “Remind me tomorrow at 9 to …”\nIn a support thread, tell me what to say and I send it." };
  if (!q.sure && /^(?:i(?:'m| am| feel| dey)? )?(?:so |very |really |just |too )*(?:tired|stressed|exhausted|burnt out|sad|down|not (?:okay|ok|fine|feeling well)|sick|frustrated|overwhelmed|tire)(?: (?:today|now|o|jare))*$/.test(said)) return { text: pick(q, [`Then rest a little, ${q.memory.name}. I keep an eye on everything and only call you for what cannot wait.`, `Take a break, ${q.memory.name}. Nothing falls over while you rest, and I write you if something does.`]) };
  if (!q.sure && /^(?:really|seriously|for real|are you (?:serious|sure)|you sure|is that true)$/.test(said)) return { text: "Yes. It comes straight from the data. Ask me for the details and I show them." };
  if (!q.sure && /^(?:who(?:'s| is)?|what(?:'s| is)?|tell me about) kira$/.test(clean)) return { text: "Kira is the assistant inside KampusOne. Students ask her about courses, timetables, results and campus life, and I direct her: what you teach me for her, she uses from then on." };
  return null;
}
/** "Is OCR working", "is Kira's voice on": asked on the spot, because an old answer would be worth nothing. */
const eyes = /\b(?:ocr|scan(?:s|ner|ning)?|(?:image|picture|photo|document|result|timetable|pdf)s? (?:reading|reader|recognition|scan(?:ner|ning)?)|(?:read|reads|reading|scan|scans|scanning|see|seeing) (?:of )?(?:the |my |our |their )?(?:images?|pictures?|photos?|results?|timetables?|documents?|pdfs?))\b/;
const speech = /\b(?:voice|voices|read(?:s|ing)? (?:aloud|out loud)|text to speech|tts)\b(?! (?:notes?|calls?|rooms?|messages?))/;
async function senses(q: Q): Promise<Quick | null> {
  const said = q.flat.replace(/\?+$/, "").trim(), sees = eyes.test(said), links = [{ title: "Open Kira", path: "/admin/controls/kira" }];
  if (!sees && !speech.test(said) || /\bhow (?:many|much|often)\b/.test(said)) return null;
  if (sees && /^(?:can|do|could|are) you\b/.test(said) && !leftover(said, /^(?:can|could|you|noah|read|reading|see|seeing|scan|scanning|ocr|images?|pictures?|photos?|results?|timetables?|documents?|pdfs?|upload(?:ed|s)?|send|sent|here|slack|also|able|any|if|too|chat|in)$/)) return { text: /\b(?:pdfs?|documents?)\b/.test(said) ? "Not files like PDFs yet. A picture or a screenshot of the page works, and so does a voice note." : pick(q, ["Yes. Put a picture here and say what you want to know. I also write down voice notes and act on them.", "Yes, send it here and tell me what to look for. A voice note works too."]) };
  if (!/^(?:is|are|does|do|can|will|why|how|what|check|when|has|any)\b|\b(?:work|works|working|okay|ok|fine|down|on|off|broken|status|back)$/.test(said) || leftover(said, /^(?:ocr|scan(?:s|ner|ning)?|images?|pictures?|photos?|documents?|results?|timetables?|pdfs?|read|reads|reading|reader|recognition|see|seeing|natural|voices?|aloud|loud|out|text|speech|tts|kira(?:'s)?|she|her|app|work|works|working|okay|ok|fine|up|down|on|off|broken|status|state|available|active|still|back|currently|yet|today|can|will|why|check|isn't|not|doesn't|when|any|issues?|problems?|correctly|properly|well|using|able)$/)) return null;
  const words = sees ? await picturesNow(q.turn.env) : await voiceNow(q.turn.env, undefined, /\bnatural\b/.test(said));
  // "Yes" answers "is it working", not "how is it" or "why is it down".
  return { text: /^(?:how|what|why|when|check)\b|\bstatus$/.test(said) ? words.replace(/^(?:Yes|No)\. (?=\p{L})/u, "") : words, links };
}
/** "Why are you slow": he knows the reason, and it is not a question for a model. */
async function slow(q: Q): Promise<Quick | null> {
  const said = q.flat.replace(/\?+$/, "").trim();
  if (!/^(?:why|how come|what makes?|is it because)\b.*\b(?:you|u|noah|your)\b.*\b(?:slow(?:er|ly)?|fast(?:er)?|quick(?:er|ly)?|late|delay(?:ed|ing|s)?|taking (?:so |too )?long|take (?:so |too )?long|not (?:answering|replying|responding))\b|^(?:you|u)(?:'re| are| dey)? (?:too |so |very |really )*(?:slow|late|taking (?:too |so )?long)\b|^(?:be |can you be |please be )?(?:fast|faster|quick|quicker)(?: (?:small|now|abeg))?$/.test(said) || said.split(" ").length > 14) return null;
  const eyes = await askEyes(q.turn.env), room = eyes === "empty" ? (await roomAgain(q.turn.env)).words : null, links = [{ title: "Open Kira", path: "/admin/controls/kira" }];
  return { text: eyes === "empty" ? `Because the free AI allowance is used up${room ? " until about " + room : ""}. Until then I think through a small backup that takes only a few questions a minute, so a hard one can wait for its turn. Numbers, links, records, emails and your list need no thinking and come at once. The $5 Cloudflare plan ends this.` : eyes === "works" ? "Numbers, links and records come at once. A question I have to think about takes 5 to 30 seconds, and longer when I look up several things for it. Right now nothing slows me down." : "The model I think with is busy this minute, so I wait for my turn. It is usually back within a minute.", links };
}
/** The starting points for an email, by name. */
async function templates(q: Q): Promise<Quick | null> {
  const said = q.flat.replace(/\?+$/, "").trim();
  if (!/\b(?:e-?mails?|mails?)\b.{0,12}\b(?:templates?|designs?|styles?|layouts?)\b|\b(?:templates?|designs?|styles?|layouts?)\b.{0,14}\b(?:e-?mails?|mails?)\b|^(?:how many|what|which|list|show(?: me)?|any)\b.{0,12}\btemplates?\b/.test(said) || leftover(said, /^(?:e-?mails?|mails?|templates?|designs?|styles?|layouts?|list|which|any|available|use|send|sending|there|ready|made|saved|kinds?|types?|different)$/)) return null;
  return { text: `${emailTemplates.length} to start from: ${emailTemplates.map((entry) => entry.name).slice(0, -1).join(", ")} and ${emailTemplates.at(-1)!.name}. Each has a look of its own. Name one and say what it should tell people, and I prepare it.`, links: [{ title: "Open Email", path: "/admin/content/email" }] };
}
async function health(q: Q): Promise<Quick | null> {
  if (/^(?:(?:is|are|how(?:'s| is)|why(?:'s| is)?|check|what(?:'s| is) (?:wrong|up) with) )?(?:my |the |our )?slack(?: (?:alerts?|notifications?|bot))?(?: (?:is |are |still |not |now )*(?:okay|ok|working|connected|fine|down|on|active|coming|status))?$/.test(q.flat.replace(/\?+$/, "").trim())) return slackNow(q);
  if (!/^(?:is|are|any|what(?:'s| is))?\s*(?:there )?(?:any )?(?:everything|all systems?|kira|slack|the (?:app|server|system|website|database)|system|server|app|issues?|problems?|errors?|bugs?|kampusone)\b.{0,30}\b(?:okay|ok|working|fine|good|down|up|slow|healthy|health|status|issues?|problems?|errors?|bugs?|today|now|running)$|^(?:system health|health check|any (?:issues?|problems?|errors?|bugs?))$/.test(q.flat.replace(/\?+$/, "").trim())) return null;
  const db = database(q.turn.env), [jobs, asked, stuck, voice] = await Promise.all([
    db.execute<{ job: string; failures: number }>(sql`select job,failures from app_private.job_health where failures>=3 order by failures desc limit 5`), db.execute<{ total: number; bad: number }>(sql`select count(*)::int total,(count(*) filter (where status='FAILED'))::int bad from app_private.ai_requests where created_at>now()-interval '1 day'`),
    db.execute<{ total: number }>(sql`select count(*)::int total from app_private.notification_outbox where state in ('PENDING','PROCESSING') and created_at<now()-interval '15 minutes' and created_at>now()-interval '2 days'`), voiceFault(q.turn.env),
  ]), kira = asked.rows[0]!, wait = stuck.rows[0]!.total, thinking = thinkingState();
  const wrong = [...jobs.rows.map((job) => `the job ${job.job} failed ${job.failures} times in a row`), ...(kira.total && kira.bad / kira.total > 0.2 ? [`${kira.bad} of ${kira.total} questions to Kira failed in the last day`] : []), ...(wait > 5 ? [`${wait} notifications are stuck`] : [])];
  return { text: (wrong.length ? "Not everything. " + wrong.map((item) => item.charAt(0).toUpperCase() + item.slice(1)).join(". ") + ". Say “run the repair” and I will start on it." : `Everything is running. Kira answered ${kira.total - kira.bad} of ${count(kira.total, "question")} in the last day, no job is failing and no message is stuck.`) + (thinking.allowanceGone ? ` The free AI allowance is used up, so Kira and I think through our backup ${await roomAgain(q.turn.env).then(({ words }) => (words ? "until about " + words : "for now"))}.` : "") + (voice ? ` Google refuses Kira's natural voice${/billing|free tier/i.test(voice.reason ?? "") ? " until the project behind its key has billing" : ""}, so the standard one reads.` : ""), links: [{ title: "Open System", path: "/admin/controls/system" }] };
}
/** Where alerts go, and when the last one arrived. */
async function slackNow(q: Q): Promise<Quick> {
  const { env } = q.turn, settings = await noahSettings(env), links = [{ title: "Open Connections", path: "/admin/controls/noah" }];
  if (!settings.token) return { text: "Slack is not connected. The page shows the four steps.", links };
  const mine = settings.channel ? null : await ownerInSlack(env, settings).catch(() => null), { problem, delivery } = settings.slackState, waits = firstRow(await database(env).execute<{ total: number }>(sql`select count(*)::int total from app_private.noah_alerts where slack_state='WAITING' and created_at<now()-interval '5 minutes'`))?.total ?? 0;
  const place = settings.channel ? `Alerts go to #${settings.channel.name}` : mine ? "Alerts come to our direct message" : "Alerts have nowhere to go yet: link your Slack account or choose a channel";
  return { text: `Slack is connected to ${settings.team?.name ?? "your workspace"}. ${place}.${delivery ? delivery.ok ? ` The last message arrived ${whenWas(delivery.at)}.` : ` The last message was refused ${whenWas(delivery.at)}: ${delivery.message ?? delivery.code ?? "no reason was given"}` : ""}${waits ? ` ${count(waits, "alert")} still waiting.` : ""}${problem ? " One problem: " + problem.message : ""}`, links };
}

/** "The week in numbers", "daily report": the whole business in one period. */
async function report(q: Q): Promise<Quick | null> {
  const plain = q.flat.replace(/\?+$/, "").trim().replace(/^(?:(?:send|give|show|tell|get|bring|drop|share|post|pull(?: up)?|run|do|read|fetch|let me (?:see|have|get)|i (?:want|need)(?: to see)?|(?:can|could) (?:you|i|u) (?:send|give|show|drop|get|have|see|share)|where(?:'s| is))\b(?: me| us)? ?)/, "").replace(/ (?:here|now|so far|for me)$/, "").trim(), kind = "(?:in numbers|reports?|numbers|summary|figures|stats|statistics|recap)";
  const said = new RegExp(`^(?:the |a |an |my |our |this |last |full |whole )*(?:(week|month|day|today|yesterday|year)(?:'?s)? ${kind}|(weekly|monthly|daily|yearly) ${kind}(?: (?:for|of) (?:today|yesterday))?|(?:reports?|numbers|figures|summary|stats|statistics|recap)(?: (?:of|for|on|from))? (?:the |this |last )?(week|month|day|today|yesterday|year)|(reports?))$`).exec(plain);
  if (!said) return null;
  const word = /\byesterday$/.test(plain) ? "yesterday" : said[1] ?? said[2] ?? said[3] ?? "today", last = /\blast month\b/.test(q.flat), period = /^month/.test(word) ? last ? "last_month" : "month" : word === "yesterday" ? "yesterday" : /^(?:day|daily|today)/.test(word) ? "today" : /^year/.test(word) ? "year" : "7d";
  const words = sayResult("business_report", await q.run("business_report", { period }));
  return words ? { text: words, links: [{ title: "Open the dashboard", path: "/admin" }] } : null;
}

/* Campus stories and what rises in the feed. */
const everybody = "(?:everyone|everybody|every (?:school|university|student)|all (?:the )?(?:universities|schools|students|users))";
/** The readers he wants for a story that is out: "show it to everyone", "it is only for UNIBEN". Null when he says something else. */
export function readersIn(said: string): string | null {
  const it = "(?:it|this|that|them|both|(?:the|that|this) (?:story|stories|post|posts|news|one))", see = "(?: (?:should|must|can|may|to|go|dey)? ?(?:see|read|get)(?: " + it + ")?)";
  // "Post all" and "show all" are other orders, so "all" alone needs a "to" or "for" before it.
  if (new RegExp(`^(?:(?:(?:show|open|give|make|let|post|send|change|move|switch|set|put|share) )?(?:${it} )?(?:(?:is|should be|visible|open|available|public) )*(?:to|for) (?:${everybody}|all)|(?:let|make) ${everybody}${see}|${everybody}${see})$`).test(said)) return "ALL";
  const some = new RegExp(`^(?:(?:show|make|keep|limit|restrict|leave|post) )?(?:${it} )?(?:(?:is|should be|must be|be) )?(?:only|just) (?:(?:for|to|at|in) )?(.{2,70}?)${see}?$`).exec(said) ?? new RegExp(`^(?:(?:make|keep|limit|restrict|change|move|switch|set) )(?:${it} )(?:(?:to|for|at) )(.{2,70}?)(?: (?:only|alone))?$`).exec(said) ?? new RegExp(`^(?:${it} )?(?:is )?(?:for )?(.{2,70}?) (?:only|alone)${see}?$`).exec(said);
  return some?.[1]?.trim() ?? null;
}
/** A numbered list of published stories is independent of the unpublished newsroom queue. */
async function published(q: Q): Promise<Quick | null> {
  const said = q.flat.replace(/\?+$/, "").trim(), last = q.memory.history.at(-1);
  const previous = last?.role === "assistant" && recent(last, 30) ? last.data.about?.headlines : undefined;
  const list = /^(?:show(?: me)?|list|which|what|did you|what did you|what have you|what went out)\b/.test(said)
    && /\b(?:posted|published|went out|live|did you post|have you put|newsletter account)\b/.test(said)
    && /\b(?:newsletter|headlines?|news|stories)\b/.test(said) && !mailWord.test(said);
  const quotedTitles = [...q.turn.question.matchAll(/[“"]([^"”\n]{6,180})["”]/g)].map((match) => flatten(match[1]!));
  const exact = quotedTitles.length && /\b(?:these|those|this|the ones?)\b.{0,18}\b(?:specifically|only|exactly)\b/.test(said);
  if (!list && !exact) return null;
  const period = /\byesterday\b/.test(said) ? "yesterday" : /\btoday\b/.test(said) ? "today" : exact ? previous?.period : undefined;
  const scope = await resolveAdminScope(q.turn.env, q.turn.staff, undefined, "content.view");
  const { stories } = await postedLately(q.turn.env, scope, period);
  const found = exact ? stories.filter((row) => quotedTitles.includes(flatten(row.headline))) : stories;
  if (exact && found.length !== new Set(quotedTitles).size) return { text: "I couldn't match every quoted title to a live newsletter post. Ask for the published list and pick the numbers." };
  if (!found.length) return { text: "No newsletter posts were published " + (period ?? "in the last 36 hours") + "." };
  return {
    text: "Published on the newsletter account " + (period ?? "in the last 36 hours") + ":\n" +
      found.map((story, i) => `${i + 1}. ${story.headline} · ${whenWas(story.at)} [Open](https://kampusone.app/s/post/${story.id})`).join("\n"),
    about: { headlines: { ids: found.map((story) => story.id), ...(period ? { period } : {}) } },
    links: [{ title: "Open Newsletter", path: "/admin/content/newsletter" }],
  };
}
/** "Send the newsletter posts to everyone by email, titled …": what is already out goes into the inbox. */
async function headlines(q: Q): Promise<Quick | null> {
  const last = q.memory.history.at(-1), previous = last?.role === "assistant" && recent(last, 30) ? last.data.about?.headlines : undefined;
  const selected = /^(?:send|prepare|draft|email|e-mail|mail) (?:an? email (?:with|for) |only |the |these |those |headlines? |stories |posts? |numbers? )*(\d{1,2}(?: (?:and )?\d{1,2})*|these|those|them|both|all|the first one|the second one)(?: only)?(?: to (?:everyone|everybody|all users))?(?: by email| via email)?[?]*$/.exec(q.flat);
  const choosing = selected && mailWord.test(q.flat);
  if (choosing && q.asks && previous) return { text: "I can prepare those published stories for review. No draft was created.", about: { headlines: previous } };
  if (!previous && choosing && !/\b(?:headlines?|newsletter|stories|posts?)\b/.test(q.flat)) return null;
  if (!choosing && (!mailWord.test(q.flat) || !/\b(?:newsletters?|headlines?|(?:campus|school|today['’]?s|latest|the) news|news(?: posts?| stor(?:y|ies))|stor(?:y|ies) you posted)\b/.test(q.flat) || !/\b(?:send|share|e-?mail|mail|prepare|write|make|push|forward|put)\b/.test(q.flat))) return null;
  if (/^(?:how|did|has|have|is|was|were|are|who|what|when|why|where|which|does|do)\b|\b(?:don['’]?t|dont|do not|never|cancel|stop|tomorrow|later|every (?:day|week|morning)|unsubscribe|template)\b/.test(q.flat)) return null;
  const words = q.turn.question.replace(/\s+/g, " "), title = /\b(?:titled?|title(?: it)?(?: is| as)?|called|subject(?: line)?(?: is| as)?|heading(?: is| as)?|headed)\b[ :"“']+(.{3,120}?)(?:["”]|\s+(?:and|with|then)\s+(?:a |the |put |add |one )*(?:buttons?|links?|banner|picture)|[.\n]|$)/i.exec(words)?.[1]?.trim();
  let ids: string[] | undefined;
  if (choosing && selected) {
    if (!previous) return { text: "Which published headlines? Ask for the newsletter list, then pick the numbers." };
    const choices = selected[1]!.replace("the first one","1").replace("the second one","2");
    const numbers = choices.match(/\d+/g)?.map(Number) ?? [];
    if (numbers.some((n) => !previous.ids[n - 1]) || (choices === "both" && previous.ids.length !== 2)) return { text: "That selection doesn't match the published list. No draft was created.", about: { headlines: previous } };
    ids = numbers.length ? numbers.map((n) => previous.ids[n - 1]!) : previous.ids;
  }
  const period = choosing ? previous?.period : /\byesterday\b/.test(q.flat) ? "yesterday" : /\btoday\b/.test(q.flat.replace(title ? flatten(title) : /$^/, " ")) ? "today" : undefined;
  const school = choosing ? null : await schoolIn(q, leftover(q.flat.replace(title ? flatten(title) : /$^/, " ").replace(mailWord, " "), /^(?:send|share|prepare|write|make|push|forward|put|newsletters?|headlines?|news|campus|kampusone|posts?|postbto|postto|stor(?:y|ies)|posted|everyone|everybody|all|users?|students?|people|inbox|their|titled?|called|subject|line|heading|headed|buttons?|links?|redirects?|opens?|goes|leads|takes|app|pages?|account|today|today's|todays|latest|as|by|via|into|through|them|from|you|earlier|morning|two|both|these|those|ones?|each|person|specifically|with)$/));
  if (school === undefined) return null;
  const result = await q.run("prepare_headlines_email", { ...(ids ? { ids } : {}), ...(period ? { period } : {}), ...(title ? { title } : {}), school: school?.name ?? "ALL" }) as { prepared?: boolean; stories?: string[]; preview?: { lines?: { label: string; value: string }[] } };
  if (result.prepared !== true) return { text: sayResult("prepare_headlines_email", result) ?? "I could not prepare that email." };
  const line = (label: string) => result.preview?.lines?.find((entry) => entry.label === label)?.value ?? "", list = result.stories ?? [];
  return { text: `It is ready for ${count(Number(line("People")) || 0, "person", "people")}: “${line("Subject")}”, with ${list.length === 1 ? "the story" : `the ${list.length} stories`} from the newsletter account and a button that opens the newsletter in the app.\n${list.map((headline) => "- " + headline).join("\n")}\nWrite “send it” or press Confirm.` };
}
async function stories(q: Q): Promise<Quick | null> {
  const said = q.flat.replace(/\?+$/, "").trim(), link = [{ title: "Open Campus news", path: "/admin/content/news" }];
  if (/\bwhere (?:do|did|does) (?:you|u|we|noah) (?:get|find|take|read|pick|see|source)\b.*\bnews\b|\b(?:what|which) (?:are |is )?(?:your |the |our )?(?:news ?papers?|news (?:sources?|sites?|websites?|channels?))\b|\bsources? of (?:the |your |our )?news\b/.test(said)) return { text: `From the campus and education pages of ${newsSources.slice(0, -1).join(", ")} and ${newsSources.at(-1)}, and from their pages about single schools such as UNIBEN. I look at 7 AM and 4 PM, read the full report, write it in my own words and name the paper. Write “look for news” and I read them now.`, links: link };
  // "Is there any now?" after we spoke about news is an order to look.
  const last = q.memory.history.at(-1), spoke = last?.role === "assistant" && recent(last, 20) && /\b(?:news|newspapers?|newsroom|headlines?)\b/i.test(last.content);
  const look = /^(?:go (?:and )?)?(?:look|search|check|find|get|scan|hunt|fetch|read|bring)(?: me| us)?(?: out| up)?(?: for| through)?(?: (?:some|the|any|more|new|fresh|latest|today's|campus|school|university|trending))* (?:news(?: ?papers?)?|headlines?|gist)(?: (?:now|again|today|please|for (?:me|us|today)))*(?: (?:about|on|concerning) (.{3,80}))?$/.exec(said), any = spoke && /^(?:is there |are there |do (?:you|we) have |you get )?any(?: (?:new|fresh|more|other))*(?: (?:ones?|stories|news|gist))?(?: (?:now|today|yet|again|new|currently))*$|^(?:look|check|search|read)(?: (?:now|again|for (?:some|more|new ones?)))+$/.test(said);
  if (look || any) return { text: sayResult("look_for_news", await q.run("look_for_news", look?.[1] ? { topic: look[1] } : {})) ?? "I am reading the newspapers now.", links: link };
  // "Show it to everyone", "only UNIBEN should see it": the stories that went out a moment ago.
  const out = last?.role === "assistant" && recent(last, 60) ? last.data.about?.stories : undefined, place = out?.length ? readersIn(said) : null;
  if (out?.length && place) {
    const to = await readersNamed(q.turn, [place]).catch(() => null);
    if (to) {
      const moved: Awaited<ReturnType<typeof moveStory>>[] = [];
      for (const id of out.slice(0, 6)) moved.push(await moveStory(q.turn.env, q.turn.staff.id, id, to.everyone ? { reach: "EVERYONE", schools: [] } : { reach: "SCHOOLS", schools: to.schools.map((entry) => entry.id), ...(to.group ? { group: to.name } : {}) }));
      return { text: sayResult("change_news_readers", { moved: moved.map((item) => ({ headline: item.headline, for: item.readers, nobodyThereYet: item.empty })) })!, links: link, about: { stories: out } };
    }
  }
  const pickOf = (words: string) => (/\b(?:all|everything|both|them)\b/.test(words) ? "all" as const : [...new Set((words.match(/\d{1,2}/g) ?? []).map(Number))]);
  const many = "((?:(?:numbers?|no|stor(?:y|ies)|news)? ?\\d{1,2}(?:,|&| and| )*)+|all(?: of them)?|everything|both|them all)", tail = "(?: (?:the )?(?:news|stor(?:y|ies)|now|please))*";
  const both = new RegExp(`^(?:yes )?(?:post|publish) (?:the )?${many}${tail}(?:,? (?:and )?(?:then )?(?:skip|drop|remove|leave) ${many}${tail})?$`).exec(said), skip = new RegExp(`^(?:skip|drop) (?:the )?${many}${tail}$`).exec(said);
  if (both || skip) {
    const ready = await listStories(q.turn.env), every = ready.map((_, index) => index + 1), chosen = (words: string | undefined) => { const found = words ? pickOf(words) : []; return found === "all" ? every : found; };
    if (!ready.length) return q.sure && !/news|stor/.test(said) ? null : { text: "No campus story is waiting now.", links: link };
    // The numbers move when a story leaves the list, so the ones to drop are dropped by what they are.
    const out = chosen(skip ? skip[1] : both?.[2]), dropped = out.length ? await skipStories(q.turn.env, q.turn.staff.id, out.flatMap((number) => ready[number - 1]?.id ?? [])) : [], keep = both ? chosen(both[1]).flatMap((number) => ready[number - 1]?.id ?? []) : [];
    if (both && !keep.length) return { text: `There ${ready.length === 1 ? "is only one story" : `are only ${ready.length} stories`} in the list. Which one do you mean?\n` + ready.map((story, index) => `${index + 1}. ${story.headline}`).join("\n"), links: link };
    const result = keep.length ? await postStories(q.turn.env, q.turn.staff.id, keep) : null, rest = await listStories(q.turn.env);
    return { ...(result?.done.length ? { about: { stories: result.done.map((item) => item.id) } } : {}), text: [result ? sayResult("post_news", { posted: result.done.map((item) => ({ headline: item.headline, for: item.readers, nobodyThereYet: item.empty })) }) : "", dropped.length ? "Dropped: " + dropped.map((headline) => quoted(headline, 80)).join(", ") + "." : "",
      // The numbers have moved, so he sees the new ones before he uses one again.
      rest.length ? "Still waiting:\n" + rest.slice(0, 10).map((story, index) => `${index + 1}. ${story.headline}`).join("\n") : ""].filter(Boolean).join("\n") || "Those stories were dealt with already.", links: link };
  }
  if (/^(?:(?:show(?: me)?|what(?:'s| is| are)?|any|open|list|see|read(?: me)?|give me) )*(?:the |my |new |latest |today's |ready |trending |hot |fresh )*(?:campus |school )?(?:news|stories|newsroom)(?: (?:ready|waiting|today|now|is there|do you have|have you found|in the newsroom))*$|^what(?:'s| is)? (?:new|happening|going on) (?:on|in|around) (?:the )?campus(?:es)?(?: today| now)?$/.test(said) && !/^what(?:'s| is)? (?:the )?(?:latest )?news$/.test(said)) return { text: sayResult("newsroom", await q.run("newsroom", {})) ?? "No campus story is waiting now.", links: link };
  if (/^(?:(?:show(?: me)?|what(?:'s| is| are)?|which posts? (?:is|are)|see|list) )?(?:the |currently |now )*(?:trending|hot|popular)(?: (?:posts?|topics?|now|today|currently|on campus|in the app|in the feed|on the feed|this week|here))*$/.test(said)) return { text: sayResult("trending_now", await q.run("trending_now", {})) ?? "Nothing rises at the moment.", links: [{ title: "Open the feed", path: "/admin/content/feed" }] };
  return null;
}
/** A reminder whose time is beyond doubt. */
async function remind(q: Q): Promise<Quick | null> {
  const found = readLater(q.turn.question);
  if (!found) return null;
  const lagos = new Date(found.due.getTime() + 3_600_000).toISOString().slice(0, 16), result = await q.run("remind_me", { task: found.task, when: lagos, ...(found.repeats ? { repeats: found.repeats } : {}) }) as { set?: boolean; when?: string; error?: string };
  if (!result.set) return result.error ? { text: result.error } : null;
  const every = { DAILY: "every day", WEEKDAYS: "every weekday", WEEKLY: "every week", MONTHLY: "every month" };
  return { text: `${pick(q, ["Noted.", "Will do.", "It is set."])} ${result.when}${found.repeats ? ", then " + every[found.repeats] : ""}: ${found.task}.` };
}
async function latestPosts(q: Q): Promise<Quick | null> {
  if (!/^(?:what (?:are |is |do |were )?(?:people|students|they|everybody|everyone)(?: (?:are|dey))? (?:posting|saying|talking|talk|post|say|discussing)(?: (?:about|on|in|for|inside|the|app|feed|kampusone|campus))*|wetin (?:people|students|dem|everybody) dey (?:talk|post|say|yarn)(?: (?:about|on|in|for|inside|the|app|feed|kampusone|campus))*|(?:show me |see |the |any |list |open |what(?:'s| is| are) )*(?:latest|newest|recent|new|last|most recent) (?:\d+ )?posts?|what(?:'s| is) (?:on|in) the feed)(?: today| now)?$/.test(q.flat.replace(/\?+$/, "").trim())) return null;
  const posts = await newestPosts(q.turn.env), [post] = posts;
  if (post && /\bpost$/.test(q.flat.replace(/\?+$/, "").replace(/(?: today| now)$/, "").trim())) return { text: `The last post is ${quoted(post.title, 140)} by ${post.author ?? "someone"}${post.school ? " (" + short(post.school) + ")" : ""}, ${whenWas(post.at)}. ${count(post.views, "view")}, ${count(post.likes, "like")}.`, links: [{ title: "Open the feed", path: "/admin/content/feed" }] };
  return { text: posts.length ? "The newest posts:\n" + posts.map((post) => `- ${quoted(post.title, 90)} by ${post.author ?? "someone"}${post.school ? " (" + short(post.school) + ")" : ""}, ${whenWas(post.at)}, ${count(post.views, "view")}`).join("\n") : "Nobody has posted yet.", links: [{ title: "Open the feed", path: "/admin/content/feed" }] };
}

/* His list, tags and reminders. */
async function notes(q: Q): Promise<Quick | null> {
  const { env, staff } = q.turn, said = q.flat.replace(/\?+$/, "").trim(), original = q.turn.question.replace(/\s+/g, " ").trim();
  const add = /^(?:hey |hi |ok(?:ay)? |please |pls |abeg |noah |,)*(?:(?:add|put|note|write)(?: down)? (.{2,400}?) (?:to|on|in|onto) (?:my|the) (?:to-?do(?: list)?|task list|tasks?|list)|(?:new |add (?:a |an )?(?:new )?)?(?:task|to-?do)s?\s*[:-]\s*(.{2,400})|add (?:a |an )?(?:new )?(?:task|to-?do)(?: to)? (.{2,400}))[.!]?$/i.exec(original);
  if (add) { const words = (add[1] ?? add[2] ?? add[3])!.trim(), saved = await addToList(env, staff.id, words); return { text: saved.added ? `On your list: ${words}. ${count(saved.open, "thing")} on it now.` : `That is on your list already. ${count(saved.open, "thing")} on it.` }; }
  if (/^(?:what(?:'s| is) on |show(?: me)? |open |see |read )?(?:my|the) (?:to-?do(?: list)?|task list|tasks?|list)$|^(?:to-?do list|what do i have to do(?: today)?)$/.test(said)) { const list = await openList(env, staff.id); return { text: list.length ? "Your list:\n" + list.slice(0, 20).map((item, index) => `${index + 1}. ${item.words}`).join("\n") + "\nWrite “done with 1” when something is finished." : "Your list is empty. Write “add … to my list” and I keep it." }; }
  const done = /^(?:i am |i'm |i have |i've )?(?:done with|finished with|finished|tick(?: off)?|cross off|mark)\s+(.{1,80}?)(?: as done| done| off my list| from my list)?$/.exec(said), drop = /^(?:remove|drop|delete|take) (.{1,80}?) (?:off|from) (?:my|the) (?:to-?do(?: list)?|task list|list)$/.exec(said);
  const open = done && !/^\d+$/.test(done[1]!) ? (await openList(env, staff.id)).filter((item) => item.words.toLowerCase().includes(done[1]!.replace(/^(?:the|my) /, ""))) : [];
  if (done && open.length === 1) { const result = await finishOnList(env, staff.id, open[0]!.words, "DONE"); return { text: `${pick(q, ["Ticked off", "Done and off the list", "Nice, one less"])}: ${result.words}. ${result.open ? count(result.open, "thing") + " left." : "The list is empty now."}` }; }
  if (done && (/^\d+$/.test(done[1]!) || / as done$| done$| off my list$| from my list$/.test(said)) || drop) { const which = (drop ?? done)![1]!, result = await finishOnList(env, staff.id, which, drop ? "DROPPED" : "DONE"); return { text: `${drop ? "Off the list" : pick(q, ["Ticked off", "Done and off the list", "Nice, one less"])}: ${result.words}. ${result.open ? count(result.open, "thing") + " left." : "The list is empty now."}` }; }
  if (/^(?:show(?: me)? |what(?: are|'s)? |list |which |any )?(?:my |the |all )*reminders?(?: (?:do i have|are (?:there|set)|did i set|set))?$|^(?:what|which)(?: things?| tasks?)? (?:did i|have i|i) (?:ask|asked|tell|told) you to remind me(?: (?:of|about))?$|^what (?:will|are) you (?:going to )?remind(?:ing)? me(?: (?:of|about))?$/.test(said)) { const list = await waitingFollowUps(env, staff.id); return { text: list.length ? "I will do these:\n" + list.slice(0, 12).map((item) => `- ${item.task.startsWith(LATER) ? "Answer " + quoted(item.task.slice(LATER.length), 90) : item.task}, ${new Date(item.due_at).toLocaleString("en-GB", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true })}${item.repeats ? ", " + item.repeats.toLowerCase() : ""}`).join("\n") : "No reminder is set. Tell me what and when, for example: remind me tomorrow at 9 to call the printer." }; }
  if (/^(?:show(?: me)? |what |list |which )?(?:my |the |all )*tags(?: do we have| are there)?$/.test(said)) { const tags = await allTags(env); return { text: tags.length ? "Tags:\n" + tags.map((tag) => `- ${tag.tag}: ${count(tag.people, "person", "people")}`).join("\n") : "There are no tags yet. Write “tag @username as ambassador” and I make the first one." }; }
  const listed = /^(?:who (?:is|are) tagged(?: as| with)?|who has the tag|everyone tagged(?: as| with)?|(?:show(?: me)? |list )?(?:the )?people (?:tagged|with the tag)(?: as| with)?)\s+(.{2,40})$/.exec(said);
  if (listed) { const people = await withTag(env, listed[1]!); return { text: people.length ? `${count(people.length, "person", "people")} tagged ${listed[1]}: ${people.slice(0, 20).map((entry) => entry.name + (entry.username ? " (@" + entry.username + ")" : "")).join(", ")}${people.length > 20 ? " and more" : ""}.` : `Nobody has the tag ${listed[1]}.` }; }
  const tag = /^(?:please |pls |abeg |noah |,| )*tag (.{2,60}?) (?:as|with|:) (?:an? |the )?(.{2,40}?)[.!]?$/i.exec(original), off = /^(?:please |pls |abeg |noah |,| )*(?:un-?tag (.{2,60}?) (?:as|from) (.{2,40})|remove (?:the )?tag (.{2,40}?) from (.{2,60}))[.!]?$/i.exec(original);
  if (tag || off) {
    const who = (tag?.[1] ?? off?.[1] ?? off?.[4])!.trim(), name = (tag?.[2] ?? off?.[2] ?? off?.[3])!.trim(), last = him.test(who.toLowerCase()) ? [...q.memory.history].reverse().find((past) => past.data.about?.person)?.data.about?.person : null;
    const found = await onePerson(q.turn, last?.id ?? who, null).catch((error: unknown) => (error instanceof AppError ? error.message : "I could not find that person."));
    if (typeof found === "string") return q.sure && !who.startsWith("@") ? null : { text: found };
    const changed = await tagPeople(env, staff.id, [found.id], name, Boolean(off));
    return { text: off ? (changed ? `${found.name} no longer has the tag ${name}.` : `${found.name} did not have the tag ${name}.`) : changed ? `${found.name} is tagged ${name}. Ask me “who is tagged ${name}”, or to email them all.` : `${found.name} has the tag ${name} already.`, about: { person: { id: found.id, name: found.name } } };
  }
  return null;
}

/** Without the model: his own words go to the person who asked for help, as he said them. */
async function reply(q: Q): Promise<Quick | null> {
  if (q.sure || !q.turn.about) return null;
  const said = /^(?:please |pls |abeg |noah |,| |okay |ok )*(?:reply|answer|respond|tell|text|write|message|inform)\b.{0,40}?\b(?:say(?:ing)?|that|like this)\b[:, ]+(.{2,1500})$/i.exec(q.turn.question.replace(/\s+/g, " ").trim())?.[1];
  if (!said) return null;
  const words = said.replace(/[ ,]*\b(?:okay|ok|please|pls|abeg)\s*[.!]?$/i, "").trim(), message = words.charAt(0).toUpperCase() + words.slice(1) + (/[.!?…]$/.test(words) ? "" : ".");
  return { text: (sayResult("reply_to_support", await q.run("reply_to_support", { message })) ?? "Sent.") + "\nI sent it in your own words." };
}

/** Without the model: an email or a notice in his own words, to everyone, to a group or to those who just joined. It is only prepared, so he sees it before it goes out. */
async function toPeople(q: Q): Promise<Quick | null> {
  if (q.sure || !mailWord.test(q.flat) && !/\b(?:notif|notice|push|inform|tell|announce)/.test(q.flat)) return null;
  const banner=/\n\nNotice banner \/v1\/media\/([0-9a-f-]{36})$/i.exec(q.turn.question);
  const order = readNotice(banner?q.turn.question.slice(0,banner.index):q.turn.question), people = q.links.flatMap((link) => (link.type === "person" ? [link.id] : [])), about = q.memory.history.at(-1)?.data.about;
  if (!order) return null;
  // A supplied image belongs in the attachment field, never in the text.
  if (!banner && /\/v1\/media\//i.test(q.turn.question)) return null;
  if(banner&&mailWord.test(q.flat))return null;
  // "Them" are the people of the list he just got, "him" is the person we spoke about.
  const list = order.them && about?.cohort?.metric === "registrations" ? about.cohort : undefined, one = !list && new RegExp("\\b" + pronoun + "\\b").test(q.flat) ? [...q.memory.history].reverse().find((past) => past.data.about?.person && recent(past, 60))?.data.about?.person : undefined;
  if (list) order.hours = Math.max(1, Math.ceil((Date.now() - Date.parse(insightPeriod(list.period, list.asOf).start)) / 3_600_000));
  if (one) people.push(one.id);
  for (const name of order.names) { const found = await named(q, name); if (found && "text" in found) return found; if (found) people.push(found.id); }
  if (!order.everyone && !order.hours && !order.without && !order.place && !people.length) return null;
  const school = order.place ?? (order.everyone ? "ALL" : undefined), { title, message } = order;
  if (order.place && !await readersNamed(q.turn, [order.place]).catch(() => null)) return null;
  const result = mailWord.test(q.flat) ? order.without || people.length ? null : await q.run("prepare_email", { subject: title, body: "Hi {name},\n\n" + message, kind: "NEWS", school: school ?? "ALL", ...(order.hours ? { joined_hours: order.hours } : {}), look: "letter" })
    : await q.run("prepare_notice", { title: title.slice(0, 100), message, ...(banner?{imageId:banner[1]}:{}), ...(school ? { school } : {}), ...(order.hours ? { joined_hours: order.hours } : {}), ...(order.without ? { without: order.without } : {}), ...(people.length ? { people } : {}), ...(order.opens ? { opens: order.opens, ...(order.button ? { button: order.button } : {}) } : {}) });
  const told = result ? sayResult("prepare_email", result) ?? "It is ready." : "";
  return result ? { text: told + ((result as { prepared?: unknown }).prepared === true ? " These are your own words. I can write it better once I can think freely again." : "") } : null;
}

/** Without the model: the words he was asked for. */
async function wordsNow(q: Q): Promise<Quick | null> {
  const last = q.memory.history.at(-1), about = last?.role === "assistant" && recent(last, 60) ? last.data.about : undefined;
  if (q.sure || about?.asks !== "notice" || !about.person || q.asks || refuse.test(q.flat) || q.turn.question.trim().length < 4) return null;
  const message = toReader(q.turn.question.replace(/\s+/g, " ").trim()), told = sayResult("prepare_notice", await q.run("prepare_notice", { title: titleFor(message).slice(0, 100), message, people: [about.person.id] })) ?? "It is ready.";
  return { text: `${told}\n${quoted(message, 300)}`, about: { person: about.person } };
}

/** Answers what needs no thinking, or null. The order matters: an order comes before a question about the same words. */
export async function quickAnswer(turn: Turn, memory: Memory, run: Run, sure: boolean): Promise<Quick | null> {
  const text = turn.question, first = flatten(text);
  if (sure && (turn.about || turn.code)) return null;
  // "Thanks" alone is the whole message, not a polite word around one.
  const flat = first.replace(before, "").replace(after, "").trim() || first;
  const seed = [...first].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, memory.history.length + Math.floor(Date.now() / 60_000));
  const q: Q = { turn, memory, run, sure, flat, asks: /\?/.test(text) || /^(?:how|what|who|when|where|which|why|is|are|was|were|did|do|does|has|have|any|can|could|will|should)\b/.test(flat), links: linksIn(text), seed };
  if (sure && (text.length > 420 || first.split(" ").length > 26)) return /[“"]/.test(text) ? published(q) : null;
  for (const intent of [reply, wordsNow, published, headlines, toPeople, boosting, links, audit, setUpNow, visits, remind, report, stories, onceMore, sendTo, askWords, decide, mention, arrived, notes, templates, aboutMail, isItDone, crowds, money, where, ranks, things, storage, whatWaits, senses, slow, health, latestPosts, guard, person, (entry: Q) => talk(entry, first)]) {
    // Inside a support thread the words are usually meant for the student, so only what he asks for there is answered.
    const answer = await intent(turn.about && !sure && intent !== reply ? { ...q, sure: true } : q);
    if (answer) return answer;
  }
  return turn.about && !sure ? { text: "I cannot word an answer for you right now. Write “tell them: …” with the exact words, and I send them as they are." } : null;
}
