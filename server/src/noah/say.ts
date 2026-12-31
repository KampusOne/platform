import type { ChatMessage } from "./model";
import { shortNames } from "./places";
import { count, naira } from "./words";

/**
 * What a tool gave back, in plain words. When the model cannot write the last sentence, what was already
 * looked up or done is told this way, so finished work is never reported as "nothing happened".
 */
type Loose = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" ? value.toLocaleString("en-NG") : "");
const list = (value: unknown) => (Array.isArray(value) ? value as Loose[] : []);
const many = (parts: (string | null | false | undefined | "")[]) => parts.filter(Boolean).join("\n");
const lagos = (at: string | number | Date, options: Intl.DateTimeFormatOptions) => new Date(at).toLocaleString("en-GB", { timeZone: "Africa/Lagos", ...options });
export const clockOf = (at: string | number | Date) => lagos(at, { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
/** "today at 7:10 PM", "yesterday at 9:00 AM", "19 Oct 2026". */
export function whenWas(at: string | null | undefined, now = Date.now()) {
  if (!at || !Number.isFinite(Date.parse(at))) return "at an unknown time";
  const day = (time: number) => new Date(time + 3_600_000).toISOString().slice(0, 10), of = day(Date.parse(at));
  return of === day(now) ? "today at " + clockOf(at) : of === day(now - 86_400_000) ? "yesterday at " + clockOf(at) : lagos(at, { day: "numeric", month: "short", year: "numeric" });
}
/** The link that opens an item in the app. Comments, stories and reviews have none of their own. */
const shareNames: Record<string, string> = { POST: "post", PRODUCT: "product", STORE: "business", MATERIAL: "material", TUTORIAL: "tutorial", EVENT: "event" };
export const shareLink = (kind: string, id: string) => (shareNames[kind] && id ? `https://kampusone.app/s/${shareNames[kind]}/${id}` : "");
export const quoted = (value: string, most = 180) => "“" + (value.replace(/\s+/g, " ").trim().length > most ? value.replace(/\s+/g, " ").trim().slice(0, most - 1) + "…" : value.replace(/\s+/g, " ").trim()) + "”";
/** A post without its own title has the first line twice. */
const once = (words: string) => words.replace(/\s+/g, " ").trim().replace(/^(.{6,200}?) \1/, "$1");
/** One full stop is enough, also behind a quote that ends with its own. */
const stop = (words: string) => words.replace(/([.!?…])”\./g, "$1”").replace(/ {2,}/g, " ").trim();
const roleWords: Record<string, string> = { VENDOR: "a seller", TUTOR: "a tutor", RIDER: "a rider", CAMPUS: "a campus agent" };

type Money = { spent?: number; purchases?: number; sold?: number; sales?: number } | null;
/** One person's record in a few lines. */
export function recordText(record: Loose) {
  const gone = record.deleted as Loose | undefined;
  if (gone) return `${text(gone.name) || "This person"} deleted the account ${whenWas(text(gone.deletedAt))}. The record is kept until ${whenWas(text(gone.keepUntil))}.`;
  const who = (record.person ?? {}) as Loose, totals = (record.totals ?? {}) as Loose, money = record.money as Money, time = record.time as { minutes?: number; last?: string | null } | null, kira = record.kira as { requests?: number } | null, plan = record.plan as Loose | null, gift = record.gift as Loose | null, streak = record.streak as { current?: number } | null;
  const live = list(record.restrictions).filter((entry) => !entry.ended && (!entry.until || Date.parse(text(entry.until)) > Date.now())), strikes = list(record.strikes).filter((entry) => !entry.cleared), sells = list(record.sells), support = list(record.support), wallets = list(record.wallets).filter((entry) => Number(entry.kobo) > 0), newest = list(record.posts)[0], reports = Number(record.reports ?? 0), tags = Array.isArray(record.tags) ? (record.tags as string[]) : [];
  const seen = text(time?.last) || text(who.seen), number = (key: string) => Number(totals[key] ?? 0);
  const study = [text(who.department) || text(who.faculty), text(who.level) ? text(who.level) + " level" : ""].filter(Boolean).join(", ");
  const standing = [...live.map((entry) => text(entry.kind).toLowerCase() + (entry.until ? " until " + whenWas(text(entry.until)) : "") + " (" + text(entry.reason).slice(0, 120) + ")"), ...(reports ? [count(reports, "report") + " on their posts"] : []), ...(strikes.length ? [count(strikes.length, "open warning") + " from Kira"] : [])];
  return many([
    `**${text(who.name) || "Unnamed"}**${who.username ? " (@" + text(who.username) + ")" : ""}${who.badge ? ", verified" : ""}, ${text(who.school) || "no school chosen yet"}${study ? ". " + study : ""}.${record.owner ? " This is your own account." : record.staff ? " Has dashboard access." : ""}`,
    `- Joined ${whenWas(text(who.joined))}. ${seen ? "Last seen " + whenWas(seen) : "Never seen in the app"}${time?.minutes ? ", " + count(time.minutes, "minute") + " in 30 days" : ""}${streak?.current ? ", " + count(streak.current, "day") + " streak" : ""}.${who.confirmed === false ? " The email address is not confirmed." : ""}`,
    number("posts") + number("comments") + number("followers") + number("following") === 0 ? "- Nothing posted yet, and no followers." : `- ${count(number("posts"), "post")}, ${count(number("comments"), "comment")}, ${count(number("followers"), "follower")}, follows ${number("following")}.${newest ? " Newest post: " + quoted(text(newest.title) || "a picture", 80) + (/^(?:PUBLISHED|CORRECTED)$/.test(text(newest.status)) ? ", " + count(Number(newest.views ?? 0), "view") : ", not live now") + "." : ""}`,
    money && (money.purchases || money.sales || wallets.length) ? "- " + [money.purchases ? "Bought " + count(money.purchases, "thing") + " for " + naira(Number(money.spent ?? 0)) : "", money.sales ? "Sold " + count(money.sales, "thing") + " for " + naira(Number(money.sold ?? 0)) : "", wallets.length ? "Wallet: " + naira(wallets.reduce((sum, entry) => sum + Number(entry.kobo), 0)) : ""].filter(Boolean).join(". ") + "." : money ? "- No payments yet." : "",
    sells.length ? "- On KampusOne as " + sells.map((entry) => (roleWords[text(entry.type)] ?? text(entry.type).toLowerCase()) + (entry.name ? " " + quoted(text(entry.name), 50) : "") + (entry.status === "ACTIVE" ? "" : " (" + text(entry.status).toLowerCase() + ")")).join(", ") + "." : "",
    `- Kira: ${count(Number(kira?.requests ?? 0), "question")} in 30 days, ${plan ? text(plan.tier) + " plan until " + whenWas(text(plan.until)) : gift ? text(gift.tier) + " plan as a gift until " + whenWas(text(gift.until)) : "no paid plan"}.`,
    standing.length ? "- Look here: " + standing.join("; ") + "." : "- Clean record: no reports, warnings or restrictions.",
    support.length ? "- Support: " + support.slice(0, 3).map((entry) => quoted(text(entry.subject), 60) + (entry.status === "RESOLVED" ? ", solved" : ", open")).join("; ") + "." : "",
    tags.length ? "- Tags: " + tags.join(", ") + "." : "",
  ]);
}

/** Any other result: its plain facts, a few names from each list. */
function facts(value: Loose, depth = 0): string[] {
  const label = (key: string) => key.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/^./, (first) => first.toUpperCase());
  return Object.entries(value).flatMap(([key, entry]) => {
    if (entry === null || entry === "" || /^(?:id|note|reminder|tellTheOwner|dashboardPath|next|how|map|honest|undo|numbers)$|_id$|Id$/.test(key)) return [];
    if (typeof entry === "string" || typeof entry === "number") return ["- " + label(key) + ": " + text(entry).slice(0, 220)];
    if (typeof entry === "boolean") return [];
    if (Array.isArray(entry)) return entry.length ? ["- " + label(key) + ": " + entry.slice(0, 6).map((item) => (typeof item === "object" && item ? Object.entries(item as Loose).filter(([name, part]) => (typeof part === "string" || typeof part === "number") && !/id$/i.test(name) && String(part)).slice(0, 4).map(([, part]) => text(part).slice(0, 90)).join(", ") : text(item))).filter(Boolean).join("; ") + (entry.length > 6 ? " and " + (entry.length - 6) + " more" : "")] : [];
    return depth < 1 ? facts(entry as Loose, depth + 1) : [];
  });
}

const waitWords: Record<string, [string, string]> = { support: ["support message", "support messages"], reports: ["reported post", "reported posts"], reviews: ["content check", "content checks"], applications: ["seller application", "seller applications"], products: ["product to approve", "products to approve"], materials: ["study material to approve", "study materials to approve"], payouts: ["payout request", "payout requests"], disputes: ["dispute", "disputes"], jobs: ["background job failing", "background jobs failing"] };
/** One result in words, or null when there is nothing worth saying. */
export function sayResult(name: string, value: unknown): string | null {
  const result = (value ?? {}) as Loose;
  if (typeof result.error === "string") return result.error;
  if (name.startsWith("prepare_") || result.prepared === true) return result.prepared === true ? "It is ready: " + text(result.title) + ". Write “send it” or press Confirm, and it happens." : text(result.alreadyDone) || text(result.state) || text(result.note) || text(result.tellTheOwner) || null;
  switch (name) {
    case "take_down": return result.takenDown ? `${stop(`It is down: the ${text(result.what)}${result.itSaid ? ", " + quoted(once(text(result.itSaid)), 120) : ""}.`)}\nThey read: ${quoted(text(result.toldThePerson) || text(result.toldTheOwner), 560)}${result.membersTold ? "\n" + count(Number(result.membersTold), "member") + " got a note that it closed." : ""}\nWrite “put it back” if you change your mind.` : text(result.note) || null;
    case "put_back": return result.putBack || result.open ? `Done, ${result.title ? quoted(text(result.title), 100) : text(result.what) || "it"} is back and the person was told.` : text(result.note) || null;
    case "open_link": {
      const group = result.group as Loose | undefined, found = result.person as Loose | undefined;
      if (group) return `That is the ${text(group.type)} “${text(group.name)}”${group.school ? " at " + text(group.school) : ""}, run by ${text(group.owner) || "nobody"}. ${count(Number(group.members ?? 0), "member")}, ${count(Number(group.messagesThisWeek ?? 0), "message")} this week. It is ${text(group.state)}.`;
      if (found) return `That is ${text(found.name)}${found.username ? " (@" + text(found.username) + ")" : ""}${found.school ? ", " + text(found.school) : ""}.`;
      return stop(`That is a ${text(result.type)} by ${text(result.by)}${result.school ? ", " + text(result.school) : ""}, from ${whenWas(text(result.posted))}${result.words || result.title ? ": " + quoted(once(text(result.words) || text(result.title)), 260) : ""}.${result.hasPicture ? " It has a picture." : ""} ${typeof result.views === "number" ? count(result.views, "view") + ", " + count(Number(result.likes ?? 0), "like") + "." : ""}${list(result.openReports).length ? " " + count(list(result.openReports).length, "person", "people") + " reported it." : ""}${/^live/.test(text(result.state)) ? "" : " It is " + text(result.state) + "."}`);
    }
    case "customer_record": return recordText(result);
    case "find_people": { const people = list(result.people); return people.length ? people.slice(0, 8).map((entry) => `- ${text(entry.name)}${entry.username ? " (@" + text(entry.username) + ")" : ""}, ${text(entry.school) || "no school"}, joined ${whenWas(text(entry.joined))}${entry.restricted ? ", " + text(entry.restricted).toLowerCase() : ""}`).join("\n") : "Nobody matches that name."; }
    case "check_action": return text(result.subject) ? `Your email ${quoted(text(result.subject), 90)}: ${text(result.state)}` : `${text(result.title)}: ${text(result.state)}`;
    case "reply_to_support": case "reply_to_email": return result.sent ? `Sent to ${text(result.to)}: ${quoted(text(result.message), 900)}` : null;
    case "remind_me": return result.set ? `I will do that on ${text(result.when)}${result.repeats === "once" ? "" : ", " + text(result.repeats).toLowerCase()}.` : null;
    case "set_badge": return result.done ? `${text(result.person)}: ${text(result.badge)}.` : text(result.note) || null;
    case "tag_people": return text(result.said) || null;
    case "teach": return "Saved. I will use it from now on.";
    case "run_repair": return text(result.repair) + ": " + text(result.result);
    case "business_report": {
      const sales = result.sales as Loose | string | undefined, people = (result.people ?? {}) as Loose, app = result.app as Loose | undefined;
      const website = result.website as Loose | undefined, kira = result.kira as Loose | undefined, period = text(result.period).toLowerCase(), today = period === "today", yesterday = period === "yesterday";
      // A day so far is not worse than a whole one, so the line says what it is compared with.
      const before = (value: unknown) => (value === undefined || value === null ? "" : today ? Number(value) ? ` Yesterday it was ${Number(value)} in the whole day.` : " Yesterday nobody did." : Number(value) ? ` It was ${Number(value)} ${yesterday ? "the day before" : "in the period before"}.` : ` Nobody did ${yesterday ? "the day before" : "in the period before"}.`), newest = list(people.newest).map((entry) => text(entry.name) + (entry.school ? ` (${shortNames({ id: "", name: text(entry.school) })[0] ?? text(entry.school)})` : "")), joined = Number(people.joined ?? 0);
      const queues = (result.waiting ?? {}) as Record<string, number>, waits = Object.entries(queues).filter(([, value]) => Number(value) > 0).map(([name, value]) => count(Number(value), ...(waitWords[name] ?? [name, name] as [string, string])));
      const day = today || yesterday ? lagos(Date.now() - (yesterday ? 86_400_000 : 0), { weekday: "long", day: "numeric", month: "long" }) : "", where = text(result.where) === "all schools" ? "KampusOne" : text(result.where);
      return many([
        day ? `${where} on ${day}${today ? ", so far" : ""}:` : `${where}, ${period}:`,
        `- ${joined ? count(joined, "person", "people") : "Nobody"} joined${newest.length ? ": " + (joined > newest.length ? newest.join(", ") + " and " + (joined - newest.length) + " more" : newest.length > 1 ? newest.slice(0, -1).join(", ") + " and " + newest.at(-1) : newest[0]) : ""}.${before(people.joinedInThePeriodBefore)} ${text(people.total)} in all.`,
        app ? `- ${count(Number(app.usedTheApp ?? 0), "person", "people")} used the app${app.minutesTogether ? ", " + count(Number(app.minutesTogether), "minute") + " together" : ""}.${before(app.usedTheAppInThePeriodBefore)} ${count(Number(app.signedIn ?? 0), "person", "people")} signed in.` : "",
        typeof sales === "object" && sales ? Number(sales.payments ?? 0) ? `- Sales ${text(sales.total)} from ${count(Number(sales.payments ?? 0), "payment")}, ${text(sales.change)}. You keep ${text(sales.platformKeeps)}.` : `- No payment ${today ? "yet" : "came in"}.` : "",
        kira ? Number(kira.requests) ? `- Kira got ${count(Number(kira.requests), "question")}${Number(kira.failed) ? ", " + Number(kira.failed) + " failed" : ""}.` : "- Nobody asked Kira anything." : "",
        website ? !Number(website.visitors) ? "- Nobody visited the website." : `- ${count(Number(website.visitors), "person", "people")} visited the website, ${count(Number(website.pageViews), "page view")}.${website.visitorsInLast5Minutes != null ? " " + Number(website.visitorsInLast5Minutes) + " in the last 5 minutes." : ""}` : "",
        today ? waits.length ? "- Waiting for you: " + waits.join(", ") + "." : "- Nobody is waiting for you." : "",
      ]);
    }
    case "look_up_data": { const rows = list(result.rows); return !rows.length ? "The data has nothing for that." : rows.length === 1 && Object.keys(rows[0]!).length === 1 ? text(Object.values(rows[0]!)[0]) || "0" : rows.slice(0, 12).map((row) => "- " + Object.entries(row).filter(([key]) => !/(?:^|_)id$/.test(key)).slice(0, 5).map(([, part]) => (typeof part === "string" && /^\d{4}-\d\d-\d\dT/.test(part) ? whenWas(part) : text(part) || (part === true ? "yes" : part === false ? "no" : "none"))).join(", ")).join("\n") + (rows.length > 12 ? "\nand " + (rows.length - 12) + " more." : ""); }
    case "newsroom": { const waiting = list(result.waiting); return many([waiting.length ? `${count(waiting.length, "campus story", "campus stories")} ready:` : `No campus story is waiting. ${result.lastLook === "not yet" ? "I have not looked yet." : "I looked " + whenWas(text(result.lastLook)) + "."}`, ...waiting.slice(0, 12).map((story) => `${text(story.number)}. ${text(story.headline)} (${text(story.for)}, from ${text(story.source)})`), waiting.length ? "Write “post 1”, “post all” or “skip 2”." : "", text(result.problem) ? "The last round had a problem: " + text(result.problem) : ""]); }
    case "post_news": case "change_news_readers": {
      const posted = list(result.posted ?? result.moved ?? (result.changed ? [{ headline: result.changed, for: result.for, nobodyThereYet: result.nobodyThereYet }] : [])), one = posted.length === 1, moved = name === "change_news_readers", empty = posted.filter((item) => item.nobodyThereYet);
      return many([posted.length ? (one ? moved ? "Changed. " : "It is live: " : moved ? "Changed:\n" : "Live now:\n") + posted.map((item) => (one ? "" : "- ") + quoted(text(item.headline), 110) + (moved ? " is now for " : ", for ") + text(item.for)).join("\n") + (one ? "." : "") : "",
        empty.length ? `Nobody from ${empty.length === 1 ? text(empty[0]!.for) : "those schools"} has joined yet, so nobody reads ${empty.length === 1 ? "it" : "them"} there for now. Write “show it to everyone” if all should see it.` : ""]) || null;
    }
    case "skip_news": { const skipped = Array.isArray(result.skipped) ? result.skipped.map(text) : []; return skipped.length ? "Dropped: " + skipped.map((headline) => quoted(headline, 80)).join(", ") + "." : "Those stories were dealt with already."; }
    case "look_for_news": return result.started ? "I am reading the newspapers now. You get the result here in about a minute, also when nothing is new." : "I am reading them already. The result comes here in about a minute.";
    case "scan_content": {
      const found = list(result.waiting), read = Number(result.checked ?? 0), unread = Number(result.unread ?? 0), days = Number(result.days ?? 7);
      const how = `${count(read, "public text")} from ${days === 1 ? "the last 24 hours" : `the last ${days} days`}`, shown = found.slice(0, 8).map((item, index) => `${index + 1}. ${text(item.kind).toLowerCase().replace(/_/g, " ").replace(/^./, (first) => first.toUpperCase())} by ${text(item.author) || "someone"}: ${quoted(once(text(item.text) || text(item.title)), 130)} ${text(item.why).replace(/[.]?$/, ".")}${shareLink(text(item.kind), text(item.id)) ? ` [Open](${shareLink(text(item.kind), text(item.id))})` : ""}`);
      const place = text(result.where), flagged = Number(result.flagged ?? 0);
      return many([`I checked ${how}${place && place !== "all schools" ? " at " + place : ""}. I checked text only.`,
        result.next ? "This covers the latest 400 items. Older items in this period may still need checking." : "",
        unread ? `${count(unread, "item received", "items received")} word checks only. The full review was incomplete.` : "",
        found.length ? `${count(found.length, "match needs", "matches need")} review from this scan (${flagged} newly flagged).` : "No matching items are waiting for review from this scan.",
        ...shown, found.length > shown.length ? "Open Moderation for more matches." : ""]);
    }
    case "trending_now": { const posts = list(result.posts); return posts.length ? "Rising now:\n" + posts.slice(0, 8).map((post, index) => `${index + 1}. ${quoted(text(post.title), 90)} by ${text(post.by) || "someone"}, ${count(Number(post.views ?? 0), "view")}, ${count(Number(post.likes ?? 0), "like")}${post.state === "kept in Trending" ? " (you keep it there)" : post.state === "kept out" ? " (you keep it out)" : ""}`).join("\n") : "Nothing rises at the moment. The feed is quiet."; }
    case "support_inbox": {
      const requests = list(result.requests), mails = list(result.emailsFromPeopleWithoutAnAccount), all = Math.max(Number(result.total ?? 0), requests.length);
      return many([requests.length ? `${count(all, "person", "people")} ${all === 1 ? "is" : "are"} waiting:` : "Nobody in the app is waiting for an answer.", ...requests.slice(0, 8).map((entry) => `- ${text(entry.person) || "Someone"}, ${quoted(text(entry.subject), 60)}, ${whenWas(text(entry.last_activity))}${entry.last_words ? ": " + quoted(text(entry.last_words), 140) : ""}`), all > Math.min(8, requests.length) ? `- and ${all - Math.min(8, requests.length)} more` : "", ...mails.slice(0, 5).map((mail) => `- By email, ${text(mail.from)}, ${quoted(text(mail.subject), 60)}: ${quoted(text(mail.words), 140)}`)]);
    }
    case "open_tools": case "work_on_code": return null;
    default: { const lines = facts(result).slice(0, 12); return lines.length ? lines.join("\n") : text(result.note) || null; }
  }
}
/** Everything that was looked up or done for this question, newest last. Null when nothing was. */
export function sayJob(messages: ChatMessage[]): string | null {
  const names = new Map(messages.flatMap((message) => (message.tool_calls ?? []).map((call) => [call.id, call.function.name] as const)));
  const said = messages.filter((message) => message.role === "tool").flatMap((message) => {
    let value: unknown;
    try { value = JSON.parse(message.content); } catch { return []; }
    const words = sayResult(names.get(message.tool_call_id ?? "") ?? "", value);
    return words ? [{ words, failed: typeof (value as Loose)?.error === "string" }] : [];
  });
  // A first try that found nothing is not worth telling when a later one worked.
  const good = said.filter((entry) => !entry.failed), shown = [...new Set((good.length ? good : said.slice(-1)).map((entry) => entry.words))];
  return shown.length ? shown.slice(-4).join("\n\n") : null;
}
