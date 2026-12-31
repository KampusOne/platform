import { opening, screens, screenNames, noticeTemplates, type NoticeLook } from "../lib/system-notices";
export { screenNames, type Screen } from "../lib/system-notices";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import type { AuthenticatedUser, Bindings } from "../types";
import { ADMIN_PERMISSIONS, resolveAdminScope } from "../lib/admin-access";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { insightPeriod, insights, periods, saleKinds, type Insights } from "../lib/insights";
import { settingRecord } from "../lib/platform-settings";
import { newsletterSchools } from "../routes/newsletter";
import { accountParts, partWords, type AccountPart, type PeopleGroup } from "../lib/people-group";
import { cancelAction, kindName, noticeReaders, phoneWords, prepare, type Prepared } from "./actions";
import { actState, oneAct, repeats, similar, wantsAnother } from "./acts";
import type { ToolSpec } from "./model";
import { contentKinds, reviewQueue, scanContent, type ContentKind } from "./moderation";
import { campusNews, readStory, type School } from "./news";
import { calendarFaults, wrongDates } from "./calendar";
import { crowd, schoolsHere } from "./numbers";
import { groupNamed, inWords, readersFor, roomsFor, shortNames } from "./places";
import type { ActionCard, Chart } from "./slack";
import { staffCall } from "./staff-call";
import { count, naira, percent } from "./words";
import { webAddress } from "../lib/email-styles";
import { emailTemplates } from "../lib/email-templates";
import { ourName } from "../lib/our-name";
import { withTag } from "./notes";
import { askEyes, picturesNow, voiceNow } from "./senses";
import type { Drawn } from "./draw";
/** Pictures of our own at kampusone.app/email. */
const emailBanners = ["campus", "evening", "lecture", "exams", "calendar", "money", "market", "food", "party", "graduation", "jobs", "phone", "news", "sports"] as const;

export type Source = { title: string; url: string };
/** One question from one staff member. Every tool works inside that person's own permissions. */
export type Turn = { env: Bindings; staff: AuthenticatedUser; threadId: string | null; charts: Chart[]; actions: ActionCard[]; sources: Source[]; links: Set<string>; /** What he drew in this turn. */ pictures: Drawn[]; schools?: Promise<School[]>; /** The sets of tools in front of Noah. */ sets?: Set<string>; /** What the owner wrote now, and everything he wrote lately in this chat. Only these words can order something at once. */ question: string; said: string; /** The support request this chat is about. */ about?: string | null; /** Open once work on the code was asked for. */ code?: boolean; /** The one person this question turned out to be about. */ /** What a look through the posts found, in the order he sees it. */ found?: { kind: string; id: string }[]; person?: { id: string; name: string }; /** He was told once in this run that something is missing. */ reminded?: boolean };
export type Tool = { spec: ToolSpec; run: (turn: Turn, input: unknown) => Promise<unknown> };

export const text = (description: string) => ({ type: "string", description }), list = (description: string) => ({ type: "array", items: { type: "string" }, description });
const period = { type: "string", enum: [...periods], description: "Nigerian time. 2d is since yesterday, month is this month so far." };
export const school = text("School name or nickname such as UNIBEN. Leave out for every school.");
export function tool<T>(name: string, description: string, properties: Record<string, unknown>, required: string[], schema: z.ZodType<T>, run: (turn: Turn, value: T) => Promise<unknown>): Tool {
  return {
    spec: { type: "function", function: { name, description, parameters: { type: "object", properties, required } } },
    run: (turn, input) => {
      const parsed = schema.safeParse(input);
      if (!parsed.success) return Promise.resolve({ error: "Those details are not valid: " + parsed.error.issues.slice(0, 3).map((issue) => issue.path.join(".") + " " + issue.message).join("; ") });
      return run(turn, parsed.data);
    },
  };
}
export const optional = z.string().trim().max(160).nullish().transform((value) => value || undefined);
const plain = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim();

const allSchools = (turn: Turn) => (turn.schools ??= database(turn.env).execute<School>(sql`select id,name,slug from public.universities where deleted_at is null order by name`).then((result) => result.rows));
export async function findSchool(turn: Turn, name: string | undefined): Promise<School | null> {
  if (!name || /^(all|every|everyone|all schools)$/i.test(name)) return null;
  const schools = await allSchools(turn), wanted = plain(name), code = wanted.replace(/ /g, ""), known = schools.filter((entry) => shortNames(entry).some((short) => plain(short).replace(/ /g, "") === code));
  const matches = known.length ? known : [
    schools.filter((entry) => plain(entry.name) === wanted || entry.slug === wanted.replace(/ /g, "-")),
    schools.filter((entry) => plain(entry.name).startsWith(wanted)),
    schools.filter((entry) => wanted.split(" ").every((word) => plain(entry.name).includes(word))),
  ].find((group) => group.length) ?? [];
  if (matches.length === 1) return matches[0]!;
  const exact = matches.filter((entry) => !/teaching hospital|college|polytechnic/i.test(entry.name) || /teaching|college|poly/i.test(name));
  if (exact.length === 1) return exact[0]!;
  throw new AppError(400, "BAD_REQUEST", matches.length ? "More than one school matches “" + name + "”: " + matches.slice(0, 6).map((entry) => entry.name).join("; ") + ". Ask which one." : "No listed school matches “" + name + "”.");
}
/** Who "UNIBEN", "UNILAG and LASU", "Edo State", "federal universities" or "ALL" means. */
export type Readers = { everyone: boolean; schools: School[]; /** "everyone", "University of Benin", "schools in Edo State". */ name: string; /** A state, a region or a kind of school. */ group: boolean };
export async function readersNamed(turn: Turn, words: readonly string[]): Promise<Readers> {
  // "Students at UNIBEN", "everyone in Edo State" and "only UI" name the place at the end.
  const bare = (name: string) => name.trim().replace(/[.!?]+$/, "").replace(/^(?:(?:only|just|all|the) )*(?:(?:students?|people|users?|members|everyone|everybody|those|them) (?:who are |that are )?(?:at|in|of|from|for) )(?:the )?/i, "").replace(/^(?:only|just) /i, "").replace(/ (?:students?|people|users?|only|alone)$/i, "").trim();
  const wanted = words.map(bare).filter(Boolean), schools = await allSchools(turn), byId = new Map(schools.map((entry) => [entry.id, entry])), found = new Map<string, School>(), said: string[] = [];
  let group = false;
  if (!wanted.length || wanted.some((name) => /^(?:all|every(?:one|body)?|(?:all|every) (?:the )?(?:schools?|universit(?:y|ies)|students?|users?|campus(?:es)?))$/i.test(name))) return { everyone: true, schools: [], name: "everyone", group: false };
  const add = async (name: string, last: boolean): Promise<boolean> => {
    const some = groupNamed(name, schools);
    if (some) { group = true; said.push(some.name); some.schools.forEach((id) => found.set(id, byId.get(id)!)); return true; }
    const school = await findSchool(turn, name).catch((error: unknown) => { if (last) throw error; return null; });
    if (school) { found.set(school.id, school); said.push(school.name); }
    return Boolean(school);
  };
  for (const name of wanted) {
    // "UNILAG and LASU" are two names. "Schools in Lagos and Ogun" and "University of Agriculture and Environmental Sciences" are one.
    const parts = name.split(/\s*(?:,|&|\+|\band\b)\s*/i).map((part) => part.trim()).filter(Boolean);
    if (!await add(name, parts.length < 2)) for (const part of parts) await add(part, true);
  }
  return { everyone: false, schools: [...found.values()], name: inWords(said), group };
}
const scoped = async (turn: Turn, name: string | undefined, permission: string) => {
  const chosen = await findSchool(turn, name), scope = await resolveAdminScope(turn.env, turn.staff, chosen?.id, permission);
  return { scope, label: chosen?.name ?? (scope ? (await allSchools(turn)).find((entry) => entry.id === scope)?.name ?? "your school" : "all schools") };
};
const hoursText = (hours: number) => (hours > 24 && hours % 24 === 0 ? hours / 24 + " days" : hours === 1 ? "hour" : hours + " hours");
type Wanted = { school?: string | undefined; joined_hours?: number | null | undefined; without?: AccountPart | null | undefined };
/** Which accounts a notice or an email is for. One school alone is a limit of its own. Everything else is a group. */
async function groupFor(turn: Turn, value: Wanted): Promise<{ schoolId: string | null; group?: PeopleGroup; label: string }> {
  const readers = await readersNamed(turn, value.school ? [value.school] : []), hours = value.joined_hours ?? 0, where = readers.everyone ? "" : readers.name;
  if (!hours && !value.without && (readers.everyone || readers.schools.length === 1 && !readers.group)) return { schoolId: readers.schools[0]?.id ?? null, label: where || "all schools" };
  const name = ["people", value.without ? partWords[value.without].without : "", hours ? "who joined in the last " + hoursText(hours) : "", where ? "at " + where : ""].filter(Boolean).join(" ");
  return { schoolId: null, label: name, group: { name: name.slice(0, 300), ...(readers.everyone ? {} : { schools: readers.schools.map((entry) => entry.id) }), ...(hours ? { since: new Date(Date.now() - hours * 3_600_000).toISOString() } : {}), ...(value.without ? { without: value.without } : {}) } };
}
/** The card of a notice: who gets it, on how many phones, and the words. */
export async function noticeCard(turn: Turn, wish: NoticeLook & { title: string; message: string; userIds: string[]; schoolId: string | null; group?: PeopleGroup | undefined; /** "University of Benin", or "all schools". */ label: string; tag?: string | undefined; path: string; /** What the button or a tap opens. */ opens?: { label: string; value: string } | undefined }): Promise<Prepared | { error: string }> {
  const { title, message, userIds, schoolId, group, label, tag, path, opens } = wish, faults = calendarFaults(title + "\n" + message), reach = await noticeReaders(turn.env, turn.staff, { userIds, schoolId, group });
  if (!reach.total) return { error: "Nobody gets this: there are no " + (group?.name ?? "active accounts at " + label) + "." };
  const few = reach.total <= 12 && (userIds.length > 0 || Boolean(group)), names = reach.people.map((entry) => entry.name), also = userIds.length ? count(userIds.length, "chosen person", "chosen people") : "";
  const everyone = group ? group.name.charAt(0).toUpperCase() + group.name.slice(1) + (also ? ", and " + also : "") : tag ? "Everyone tagged " + tag : also ? also.charAt(0).toUpperCase() + also.slice(1) : "Everyone at " + label;
  return { kind: "notice", title: (tag && !group ? "Notify " + count(reach.total, "person", "people") + " tagged " + tag : few ? "Notify " + names.join(", ").slice(0, 150) : "Notify " + count(reach.total, "person", "people") + (group ? " (" + group.name + ")" : schoolId ? " at " + label : "")).slice(0, 190), payload: { userIds, schoolId, ...(group ? { group } : {}), title, body: message, path, ...(wish.template ? {template:wish.template}:{}), ...(wish.imageId ? {imageId:wish.imageId}:{}) }, preview: {
    lines: [{ label: "Title", value: title }, { label: "To", value: few ? reach.people.map((entry) => entry.name + (entry.username ? " (@" + entry.username + ")" : "")).join(", ") : everyone }, { label: "People", value: String(reach.total) }, { label: "Phones", value: phoneWords(reach.total, reach.phones) }, ...(opens ? [opens] : []),
      ...(wish.template?[{label:"Style",value:wish.template}]:[]),
      ...(wish.imageId?[{label:"Banner",value:wish.imageId}]:[])], body: message, ...(few ? { people: reach.people.map(({ id, name }) => ({ id, name })) } : {}), ...(faults.length ? { warning: faults.join(" ") } : {}) } };
}
const may = (turn: Turn, permission: string, scope: string | null) => resolveAdminScope(turn.env, turn.staff, scope ?? undefined, permission).then((found) => found === scope).catch(() => false);

const slot = (at: string, bucket: string) => {
  const date = new Date(at + "Z"), day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return bucket === "hour" ? at.slice(11, 16) : bucket === "month" ? date.toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }) : day;
};
/** Empty hours and days are zeros, not gaps. */
function filled(report: Insights, points: { at: string }[], key: string) {
  const { bucket, start, end } = report.period, known = new Map(points.map((point) => [point.at, Number((point as Record<string, unknown>)[key] ?? 0)])), out: { label: string; value: number }[] = [];
  if (bucket === "week" || bucket === "month") return points.map((point) => ({ label: slot(point.at, bucket), value: Number((point as Record<string, unknown>)[key] ?? 0) }));
  const step = bucket === "hour" ? 3_600_000 : 86_400_000;
  for (let at = Date.parse(start) + 3_600_000; at < Date.parse(end) + 3_600_000 && out.length < 100; at += step) { const label = new Date(at).toISOString().slice(0, 16); out.push({ label: slot(label, bucket), value: known.get(label) ?? 0 }); }
  return out;
}
const chartNames = ["sales_over_time", "sales_by_type", "top_sellers", "top_buyers", "top_products", "sales_by_school", "signups", "signins", "active_people", "sessions", "page_views", "website_visitors", "kira_use"] as const;
export function chartFor(report: Insights, name: (typeof chartNames)[number], where: string): Chart | null {
  const suffix = ", " + report.period.label.toLowerCase(), money = report.money, money_ = (kobo: number) => Math.round(kobo) / 100;
  const leaders = (title: string, rows: { name: string; gross: number }[] | undefined): Chart | null => (rows?.length ? { title: title + suffix, type: "bar", unit: "naira", points: rows.map((row) => ({ label: row.name, value: money_(row.gross) })) } : null);
  const line = (title: string, points: { at: string }[] | undefined, key: string, unit: Chart["unit"] = "count"): Chart | null => (points ? { title: title + suffix, type: "line", ...(["signins", "active_people", "website_visitors"].includes(name) ? { distinct: true } : {}), ...(unit ? { unit } : {}), points: filled(report, points, key).map((point) => (unit === "naira" ? { ...point, value: money_(point.value) } : point)) } : null);
  void where;
  if (name === "sales_over_time") { const chart = line("Sales", money?.timeline, "gross", "naira"); return chart ? { ...chart, type: "bar" } : null; }
  if (name === "sales_by_type") return money?.kinds.length ? { title: "Sales by type" + suffix, type: "pie", unit: "naira", points: money.kinds.map((row) => ({ label: row.name, value: money_(row.gross) })) } : null;
  if (name === "top_sellers") return leaders("Top sellers", money?.topSellers);
  if (name === "top_buyers") return leaders("Top buyers", money?.topBuyers);
  if (name === "top_products") return leaders("Best sellers", money?.topItems);
  if (name === "sales_by_school") return leaders("Sales by school", money?.schools);
  if (name === "signups") return line("New people", report.people.timeline, "joined");
  if (name === "signins") return line("People signing in", report.activity?.signInTimeline, "people");
  if (name === "active_people") return line("App screen viewers", report.activity?.timeline, "active");
  if (name === "sessions") return line("Sessions", report.activity?.timeline, "sessions");
  if (name === "page_views") return line("Page views", report.activity?.timeline, "views");
  if (name === "website_visitors") return line("Website visitors", report.website?.timeline, "visitors");
  return report.kira.modes.length ? { title: "Kira requests" + suffix, type: "bar", unit: "count", points: report.kira.modes.slice(0, 10).map((row) => ({ label: row.mode, value: row.requests })) } : null;
}

const person = z.string().trim().min(2).max(120);
type Person = { id: string; name: string; username: string | null; school: string | null; school_id: string | null; joined: string; status: string; roles: string[]; restricted: string | null; seen: string | null; permissions: string[] | null; platform_admin: boolean };
async function people(turn: Turn, query: string, scope: string | null, limit = 8) {
  const like = "%" + query.replace(/[\\%_]/g, "\\$&") + "%", exact = z.string().uuid().safeParse(query).success ? query : null;
  return (await database(turn.env).execute<Person>(sql`select u.id,coalesce(p.display_name,p.username,'Unnamed') name,p.username,s.name school,p.university_id school_id,u.created_at::date::text joined,u.status::text status,u.roles::text[] roles,
      (select r.kind from public.account_restrictions r where r.user_id=u.id and r.revoked_at is null and (r.ends_at is null or r.ends_at>now()) order by r.starts_at desc limit 1) restricted,
      (select max(f.ended_at)::date::text from app_private.foreground_usage_samples f where f.user_id=u.id) seen,(select a.permissions from app_private.staff_access a where a.user_id=u.id and a.status='ACTIVE') permissions,
      exists(select 1 from public.operator_roles o where o.user_id=u.id and o.role='PLATFORM_ADMIN' and (o.expires_at is null or o.expires_at>now())) platform_admin
    from public.users u left join public.profiles p on p.user_id=u.id left join public.universities s on s.id=p.university_id
    where u.deleted_at is null and (${scope}::uuid is null or p.university_id=${scope}::uuid) and (u.id=${exact}::uuid or concat_ws(' ',p.display_name,p.username,p.first_name,p.last_name) ilike ${like} or lower(u.email)=lower(${query}))
    order by (lower(p.username)=lower(${query.replace(/^@/, "")})) desc nulls last,(lower(p.display_name)=lower(${query})) desc nulls last,p.display_name limit ${limit}`)).rows;
}
export async function onePerson(turn: Turn, query: string, scope: string | null) {
  query = /\/s\/profile\/([0-9a-f-]{36})\b/i.exec(query)?.[1] ?? query;
  const found = await people(turn, query.replace(/^@/, ""), scope, 6);
  if (!found.length) throw new AppError(400, "BAD_REQUEST", "No account matches “" + query + "”.");
  const exact = found.filter((entry) => entry.id === query || plain(entry.name) === plain(query) || entry.username?.toLowerCase() === query.replace(/^@/, "").toLowerCase());
  if (found.length > 1 && exact.length !== 1) throw new AppError(400, "BAD_REQUEST", "Several people match “" + query + "”: " + found.map((entry) => entry.name + (entry.username ? " (@" + entry.username + ")" : "") + (entry.school ? ", " + entry.school : "")).join("; ") + ". Ask which one.");
  return exact.length === 1 ? exact[0]! : found[0]!;
}
/** Looks for the same thing prepared or sent before. A waiting one is replaced. One that is out is never sent twice unless he asks for that. */
async function onceOnly(turn: Turn, kind: "email" | "notice" | "news_post", words: { title: string; body: string }, replaces: string | null | undefined) {
  const drop = async (id: string) => { await cancelAction(turn.env, turn.staff, id, "Replaced by a newer version."); turn.actions.splice(0, turn.actions.length, ...turn.actions.filter((entry) => entry.id !== id)); };
  if (replaces) {
    const old = await oneAct(turn.env, turn.staff.id, replaces);
    if (!old || old.kind !== kind) return { error: "There is nothing with that ID to replace." };
    if (old.status !== "PENDING") return { prepared: false, state: actState(old), tellTheOwner: "It cannot be changed any more. Say how it ended, and offer a follow-up to the same people." };
    await drop(old.id);
    return null;
  }
  const twin = await repeats(turn.env, turn.staff.id, { kind } as Prepared, words);
  if (!twin) return null;
  if (twin.status === "PENDING") {
    // A strict subset of yesterday's headlines can share every word. Its links still identify a different draft.
    const postLinks = (value: string) => (value.match(/https:\/\/kampusone\.app\/s\/post\/[a-f0-9-]+/gi) ?? []).join(" ");
    if (kind === "email" && twin.subject === words.title && postLinks(twin.body ?? "") === postLinks(words.body) && similar(twin.body ?? "", words.body) > 0.97) return { prepared: false, id: twin.id.slice(0, 8), state: actState(twin), tellTheOwner: "This is already waiting for him to press Confirm. Do not prepare it again." };
    await drop(twin.id);
    return null;
  }
  if (wantsAnother(turn.question)) return null;
  return { prepared: false, id: twin.id.slice(0, 8), alreadyDone: actState(twin), tellTheOwner: "You already did this, so nothing new was prepared. Tell him how it went. Offer a follow-up to the same people, or to send it again if he really wants that." };
}
export async function propose(turn: Turn, action: Prepared) {
  const card = await prepare(turn.env, turn.staff, turn.threadId, action);
  turn.actions.push(card);
  return { prepared: true, id: card.id.slice(0, 8), next: "Tell him it is ready and what it says. It happens when he writes “send it” or presses Confirm. Nothing has happened yet.", title: card.title, preview: card.preview };
}
export const roleSets: Record<string, string[]> = {
  "content editor": ["overview.view", "content.view", "content.create", "content.manage", "content.delete"],
  support: ["overview.view", "support.view", "support.manage", "users.view"],
  "seller manager": ["overview.view", "agents.view", "agents.review", "agents.verify", "marketplace.view", "marketplace.manage"],
  finance: ["overview.view", "finance.view", "finance.review", "analytics.view"],
  "academic manager": ["overview.view", "universities.view", "academic.view", "academic.manage", "calendar.view", "calendar.manage", "calendar.publish"],
  analyst: ["overview.view", "analytics.view", "ai.view"],
  marketing: ["overview.view", "analytics.view", "content.view", "content.create", "content.manage", "content.delete", "broadcasts.view", "broadcasts.manage", "broadcasts.send", "notifications.manage", "marketplace.view"],
  "events and community": ["overview.view", "content.view", "content.manage", "support.view", "support.manage", "users.view"],
  "map editor": ["overview.view", "universities.view", "universities.manage"],
  manager: ADMIN_PERMISSIONS.filter((permission) => !["staff.manage", "payouts.approve", "system.view"].includes(permission)),
};

/** The parts of the dashboard in plain words, and the permissions each one needs. */
export const areas = {
  people: ["users.view", "users.manage"], "people, view only": ["users.view"], "verifying people": ["users.view", "users.verify"], staff: ["staff.manage"],
  sellers: ["agents.view", "agents.review", "agents.verify"], marketplace: ["marketplace.view", "marketplace.manage"], "posts and moderation": ["content.view", "content.create", "content.manage", "content.delete"], "posts, view only": ["content.view"],
  email: ["broadcasts.view", "broadcasts.manage", "broadcasts.send"], "in-app notices": ["notifications.manage"], support: ["support.view", "support.manage"],
  "money, view only": ["finance.view"], "money and refunds": ["finance.view", "finance.review"], payouts: ["finance.view", "payouts.approve"], numbers: ["analytics.view"], kira: ["ai.view"],
  "schools and maps": ["universities.view", "universities.manage"], "faculties and courses": ["academic.view", "academic.manage"], calendar: ["calendar.view", "calendar.manage", "calendar.publish"], documents: ["documents.view", "documents.manage"], records: ["audit.view"], "system health": ["system.view"],
} as const satisfies Record<string, readonly (typeof ADMIN_PERMISSIONS)[number][]>;
export type Area = keyof typeof areas;
export const areaNames = Object.keys(areas) as [Area, ...Area[]];
/** What a set of permissions opens, in the same plain words. */
export const opened = (permissions: readonly string[]) => areaNames.filter((name) => areas[name].every((permission) => permissions.includes(permission)) && !(name.endsWith(", view only") && permissions.includes(({ "people, view only": "users.manage", "posts, view only": "content.manage", "money, view only": "finance.review" } as Record<string, string>)[name] ?? "")));
export const permissionsFor = (role: string | null | undefined, features: readonly Area[] | null | undefined) => [...new Set(["overview.view", ...(role ? roleSets[role] ?? [] : []), ...(features ?? []).flatMap((name) => [...areas[name]])])];
export const chosenSchools = async (turn: Turn, names: string[] | null | undefined) => {
  const all = !names?.length || names.some((name) => /^all\b/i.test(name));
  return { all, schools: all ? [] : (await Promise.all(names!.map((name) => findSchool(turn, name)))).filter((entry): entry is School => Boolean(entry)) };
};

export const tools: Tool[] = [
  tool("business_report", "The daily report and any other period: sales, service charges, buyers, sellers, new accounts, people who used the app, sign-ins, sessions, website visitors, Kira requests and what waits, with the period before. For live website traffic use today. Optional charts.",
    { period, school, charts: { type: "array", items: { type: "string", enum: [...chartNames] }, description: "Up to 2, shown under your answer" } }, ["period"],
    z.object({ period: z.string().max(30), school: optional, charts: z.array(z.enum(chartNames)).max(6).nullish() }), async (turn, value) => {
      const { scope, label } = await scoped(turn, value.school, "overview.view");
      const [money, activity] = await Promise.all([may(turn, "finance.view", scope), may(turn, "analytics.view", scope)]);
      const key = periods.find((name) => name === value.period), [report, here] = await Promise.all([insights(turn.env, scope, insightPeriod(value.period), { money, activity }), key ? crowd(turn.env, key, scope) : null]), m = report.money, a = report.activity, w = report.website;
      for (const name of (value.charts ?? []).slice(0, 2)) { const chart = chartFor(report, name, label); if (chart?.points.some((point) => point.value)) turn.charts.push(chart); }
      return {
        where: label, period: report.period.label,
        ...(m ? { paidPlansNow: {accounts:m.paidSubscribers,monthlyRunRate:naira(m.mrr),annualRunRate:naira(m.arr),basis:"Active prepaid plans divided by their months. Future renewals are estimates."},sales: { payments: m.sales, total: naira(m.gross), change: percent(m.gross, m.previous.gross), before: naira(m.previous.gross), platformKeeps: naira(m.service), sellersGet: naira(m.sellers), deliveryFares: naira(m.delivery),
          byType: m.kinds.map((row) => ({ type: row.name, payments: row.sales, total: naira(row.gross), platformKeeps: naira(row.service) })), topSellers: m.topSellers.slice(0, 5).map((row) => row.name + ": " + naira(row.gross)), topBuyers: m.topBuyers.slice(0, 5).map((row) => row.name + ": " + naira(row.gross)),
          topProducts: m.topItems.slice(0, 5).map((row) => row.name + ": " + naira(row.gross)), bySchool: m.schools.slice(0, 5).map((row) => row.name + ": " + naira(row.gross)) } } : { sales: "This person may not see money." }),
        people: { total: report.people.total, joined: report.people.joined, ...(here ? { joinedInThePeriodBefore: here.before, newest: here.newest.slice(0, 5) } : { change: percent(report.people.joined, report.people.joinedBefore) }), activeSellers: report.people.sellers },
        // "Used the app" means the same here as in every other answer: people who had it open.
        ...(a ? { app: { ...(here ? { usedTheApp: here.opened, usedTheAppInThePeriodBefore: here.openedBefore, minutesTogether: here.minutes } : { usedTheApp: a.active }), signedIn: a.signedIn, recordedCreations:a.notes, sessions: a.sessions, screensOpened: a.views, topScreens: a.screens.slice(0, 5), platforms: a.platforms } } : {}),
        ...(w ? { website: { visitors: w.visitors, visitorsInLast5Minutes: w.recentVisitors, pageViews: w.views, topPages: w.pages.slice(0, 5), from: w.sources.slice(0, 5) } } : {}),
        kira: { requests: report.kira.requests, failed: report.kira.failed, liked: report.kira.likes, disliked: report.kira.dislikes, use: report.kira.modes.slice(0, 6) }, waiting: report.queues,
        note: "Sale types: " + Object.values(saleKinds).join(", ") + ". 'platformKeeps' is the service charge and Kira income.",
      };
    }),
  tool("find_people", "Find accounts by name, username, email or ID. Shows school, status and staff access.", { query: text("Name, @username, email or ID"), school }, ["query"],
    z.object({ query: person, school: optional }), async (turn, value) => {
      const { scope } = await scoped(turn, value.school, "users.view");
      const found = await people(turn, value.query.replace(/^@/, ""), scope);
      if (found.length === 1) turn.person = { id: found[0]!.id, name: found[0]!.name };
      return { people: found.map(({ school_id: _id, ...entry }) => entry) };
    }),
  tool("find_content", "Find public posts, products, stores, study materials, tutorials, stories, events, comments and reviews by words, link or ID.", { query: text("Words, link or ID"), kind: { type: "string", enum: [...contentKinds] }, school }, ["query"],
    z.object({ query: z.string().trim().min(2).max(300), kind: z.enum(contentKinds).nullish(), school: optional }), async (turn, value) => {
      const { scope } = await scoped(turn, value.school, "content.view"), id = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(value.query)?.[0] ?? null;
      const rows = await database(turn.env).execute(sql`select c.kind,c.id,c.title,left(c.content,300) text,c.status,c.visible,c.changed_at::text changed,coalesce(p.display_name,p.username) author,c.author_id,u.name school from app_private.public_content c left join public.profiles p on p.user_id=c.author_id left join public.universities u on u.id=c.institution_id
        where (${scope}::uuid is null or c.institution_id=${scope}::uuid) and (${value.kind ?? null}::text is null or c.kind=${value.kind ?? null}) and (${id}::uuid is not null and c.id=${id}::uuid or ${id}::uuid is null and c.content ilike ${"%" + value.query.replace(/[\\%_]/g, "\\$&") + "%"}) order by c.visible desc,c.changed_at desc limit 12`);
      return { found: rows.rows };
    }),
  tool("content_to_review", "Content already flagged as inappropriate or reported, waiting for a decision.", { school, state: { type: "string", enum: ["OPEN", "REMOVED", "KEPT", "RESTORED", "ALL"] } }, [],
    z.object({ school: optional, state: z.enum(["OPEN", "REMOVED", "KEPT", "RESTORED", "ALL"]).nullish() }), async (turn, value) => {
      const { scope } = await scoped(turn, value.school, "content.manage"), rows = await reviewQueue(turn.env, scope, value.state ?? "OPEN", null, 20);
      return { items: rows.map((row) => ({ kind: row.kind, id: row.content_id, title: row.title, text: row.excerpt.slice(0, 240), problem: row.label, why: row.reason, severity: row.severity, author: row.author, school: row.school, earlierRemovals: row.earlier, state: row.state })) };
    }),
  tool("scan_content", "Look through public content now for threats, insults, swearing, sexual content, scams and cult recruitment. Private messages are never read.", { days: { type: "integer", minimum: 1, maximum: 365 }, kinds: { type: "array", items: { type: "string", enum: [...contentKinds] } }, school }, ["days"],
    z.object({ days: z.coerce.number().int().min(1).max(365), kinds: z.array(z.enum(contentKinds)).nullish(), school: optional }), async (turn, value) => {
      const { scope, label } = await scoped(turn, value.school, "content.manage"), { matches: rows = [], ...result } = await scanContent(turn.env, { scope, days: value.days, kinds: value.kinds as ContentKind[] | undefined, includeMatches: true });
      if (result.unread) Object.assign(result, { honest: `${result.unread} texts received word checks only. Mention the incomplete review.` });
      turn.found = rows.slice(0, 8).map((row) => ({ kind: row.kind, id: row.content_id }));
      return { where: label, days: value.days, kinds: value.kinds, ...result, waiting: rows.map((row) => ({ kind: row.kind, id: row.content_id, title: row.title, text: row.excerpt.slice(0, 240), problem: row.label, why: row.reason, severity: row.severity, author: row.author, school: row.school })) };
    }),
  tool("campus_news", "Search public news feeds for recent stories about Nigerian campuses. Returns headlines, sources, links and the listed schools each story names.", { topic: text("Optional topic, such as ASUU strike, NELFUND, matriculation"), schools: list("School names, or empty for all"), days: { type: "integer", minimum: 1, maximum: 14 } }, ["days"],
    z.object({ topic: optional, schools: z.array(z.string().max(160)).max(6).nullish(), days: z.coerce.number().int().min(1).max(14) }), async (turn, value) => {
      await resolveAdminScope(turn.env, turn.staff, undefined, "content.view");
      const schools = await allSchools(turn), focus = (await Promise.all((value.schools ?? []).map((name) => findSchool(turn, name)))).filter((entry): entry is School => Boolean(entry));
      const news = await campusNews({ query: value.topic, schools, focus, days: value.days });
      for (const story of news.stories) { turn.links.add(story.url); turn.sources.push({ title: story.source + ": " + story.title, url: story.url }); }
      return { ...news, stories: news.stories.map((story, index) => ({ number: index + 1, ...story, schools: story.schools.map((id) => schools.find((entry) => entry.id === id)?.name) })) };
    }),
  tool("read_story", "Read the facts of one story from campus_news (only when readable is true) before writing a post about it.", { url: text("The exact link from campus_news") }, ["url"],
    z.object({ url: z.string().url().max(600) }), async (turn, value) => {
      if (!turn.links.has(value.url)) return { error: "Only a link returned by campus_news in this answer can be read." };
      return { facts: await readStory(value.url).catch(() => null), reminder: "Write in new words. Never copy sentences. Name the source." };
    }),
  tool("work_waiting", "What needs a person now: seller applications, products and materials to approve, support messages, payouts, disputes and content checks.", { school }, [],
    z.object({ school: optional }), async (turn, value) => {
      const { scope, label } = await scoped(turn, value.school, "overview.view"), db = database(turn.env), mine = (column: string) => sql`(${scope}::uuid is null or ${sql.raw(column)}=${scope}::uuid)`;
      const allowed = async (permission: string, read: () => Promise<{ rows: Record<string, unknown>[] }>) => ((await may(turn, permission, scope)) ? (await read()).rows : "Not allowed");
      const [applications, support, products, payouts] = await Promise.all([
        allowed("agents.view", () => db.execute(sql`select display_name name,agent_type type,submitted_at::date::text sent from public.agent_applications where status in ('SUBMITTED','IN_REVIEW') and ${mine("university_id")} order by submitted_at limit 10`)),
        allowed("support.view", () => db.execute(sql`select subject,category,last_message_at::text waiting_since from public.support_requests where status<>'RESOLVED' and awaiting='STAFF' and ${mine("institution_id")} order by last_message_at limit 10`)),
        allowed("marketplace.view", () => db.execute(sql`select name,submitted_at::date::text sent from public.vendor_products where status='SUBMITTED' and ${mine("university_id")} order by submitted_at limit 10`)),
        allowed("finance.view", () => db.execute(sql`select '₦'||to_char(amount_kobo/100.0,'FM999,999,990.##') amount,status,requested_at::date::text asked from public.payout_requests where status in ('REQUESTED','IN_REVIEW','APPROVED','OTP_REQUIRED','REQUIRES_REVIEW') and ${mine("university_id")} order by requested_at limit 10`)),
      ]);
      return { where: label, applications, support, products, payouts };
    }),
  tool("system_health", "Whether background jobs, emails, pushes and Kira are working, and whether pictures (OCR) and reading aloud work at this moment.", {}, [], z.object({}).passthrough(), async (turn) => {
    await resolveAdminScope(turn.env, turn.staff, undefined, "system.view");
    const db = database(turn.env);
    const eyes = askEyes(turn.env), [jobs, queue, ai, readingPictures, readingAloud] = await Promise.all([
      db.execute(sql`select job,last_run_at::text,last_ok_at::text,failures,last_error,duration_ms from app_private.job_health order by failures desc,job`),
      db.execute(sql`select channel,state,count(*)::int items,min(created_at)::text oldest from app_private.notification_outbox where created_at>now()-interval '2 days' group by 1,2 order by 1,2`),
      db.execute(sql`select status,count(*)::int requests from app_private.ai_requests where created_at>now()-interval '1 day' group by 1`), picturesNow(turn.env, eyes), voiceNow(turn.env, eyes),
    ]);
    return { jobs: jobs.rows, notificationsLast2Days: queue.rows, kiraLastDay: ai.rows, readingPictures, readingAloud };
  }),
  tool("prepare_news_post", "Prepare posts for the official newsletter account. A story goes to the schools it is about or to their group, and to everyone when it names none. An announcement goes to everyone. He confirms before anything is posted.", { stories: { type: "array", minItems: 1, maxItems: 10, items: { type: "object", properties: { title: text("Short headline in your own words"), body: text("2 to 5 short sentences in your own words, ending with Source: name"), schools: list("School names, a group such as Edo State, South West or federal universities, or ALL. Leave it out when no school is named") }, required: ["title", "body"] } } }, ["stories"],
    z.object({ stories: z.array(z.object({ title: z.string().trim().min(3).max(180), body: z.string().trim().min(20).max(2800), schools: z.array(z.string().max(160)).max(60).nullish() })).min(1).max(10) }), async (turn, value) => {
      const wrong = wrongDates(value.stories.map((story) => story.title + "\n" + story.body).join("\n"), turn.question);
      if (wrong) return wrong;
      const stop = await onceOnly(turn, "news_post", { title: value.stories[0]!.title, body: value.stories.map((story) => story.title + "\n" + story.body).join("\n\n") }, null);
      if (stop) return stop;
      const scope = await resolveAdminScope(turn.env, turn.staff, undefined, "content.manage"), { schools } = await newsletterSchools(turn.env, scope), open = new Map(schools.map((entry) => [entry.id, entry])), here = await schoolsHere(turn.env);
      const rooms = await Promise.all(value.stories.map(async (story) => {
        const named = story.schools?.length ? await readersNamed(turn, story.schools) : null;
        const for_ = named ? { reach: named.everyone ? "EVERYONE" as const : "SCHOOLS" as const, schools: named.schools.map((entry) => entry.id), why: named.group ? "It is about " + named.name + "." : "He chose the readers." } : readersFor(story.title, story.body, schools);
        if (for_.schools.length && !for_.schools.some((id) => open.has(id))) throw new AppError(403, "FORBIDDEN", "The newsletter account cannot post to that school yet.");
        const room = roomsFor(for_, open, here);
        // Staff of one school have no way to reach the others.
        return scope && room.everyone ? { ...room, everyone: false, campuses: [scope], readers: open.get(scope)?.name ?? "your school" } : room;
      }));
      const items = value.stories.map((story, index) => ({ title: story.title, body: story.body, ...(rooms[index]!.everyone ? { campuses: [], everyone: true as const } : { campuses: rooms[index]!.campuses }) }));
      return propose(turn, { kind: "news_post", title: "Post " + count(items.length, "story", "stories") + " from the newsletter account", payload: { items }, preview: {
        lines: items.map((item, index) => ({ label: item.title, value: "For " + rooms[index]!.readers + (rooms[index]!.empty ? " (nobody from there has joined yet)" : "") })),
        body: items.map((item) => item.title + "\n" + item.body).join("\n\n"), warning: "They see it in their feed, and followers of the newsletter get a notification." } });
    }),
  tool("prepare_email", "Prepare a new email to one school, everyone, one group or everyone with a tag. He confirms before it is sent. To change an email that still waits, give replaces. To write again to the people who got an earlier one, give follows. Never for a question about an email you already prepared or sent: that is check_action. The templates on the Email page are: " + emailTemplates.map((entry) => entry.name + " (" + entry.style + ")").join(", ") + ".", { replaces: text("Short ID of a waiting email that this version replaces"), follows: text("Short ID of a sent email. The new one goes to the same people as a follow-up, so school and group are not needed."), subject: text("Subject line"), body: text("Short paragraphs with an empty line between them. {name} becomes each reader's first name. Light marks work: ## heading, - list, **bold**, [words](https address). Lines such as When: Friday become a small table, and a line Code: ABC12 becomes a code box."), look: { type: "string", enum: ["poster", "news", "invite", "offer", "letter", "notice"], description: "poster for a feature or announcement, news for campus news, invite for events, offer for discounts, letter for a personal word, notice for payments and service changes" }, banner: { type: "string", enum: [...emailBanners, "none"], description: "The picture at the top" }, button_label: text("Words on the button, if there is one"), button_url: text("The https address it opens"), school: text(`One school, a group such as "Edo State" or "federal universities", or ALL for every user`), joined_hours: { type: "integer", minimum: 1, maximum: 2160, description: "Only accounts that signed up in the last so many hours" }, group: { type: "string", enum: ["ALL", "STUDENT", "VENDOR", "TUTOR", "RIDER", "BUYER", "STAFF"] }, kind: { type: "string", enum: ["NEWS", "SERVICE"], description: "SERVICE for account, safety or service issues that everyone must get. NEWS for greetings, offers and updates: only people who accept news emails get it." }, tag: text("Only people with this tag") }, ["subject", "body", "kind"],
    z.object({ subject: z.string().trim().min(3).max(160).refine((line) => !/[\r\n]/.test(line)), body: z.string().trim().min(5).max(12000), replaces: z.string().trim().max(40).nullish(), follows: z.string().trim().max(40).nullish(), school: z.string().trim().max(160).nullish(), joined_hours: z.coerce.number().int().min(1).max(2160).nullish(), group: z.enum(["ALL", "STUDENT", "VENDOR", "TUTOR", "RIDER", "BUYER", "STAFF"]).nullish(), kind: z.enum(["NEWS", "SERVICE"]), look: z.enum(["poster", "news", "invite", "offer", "letter", "notice"]).nullish(), banner: z.enum([...emailBanners, "none"]).nullish(), button_label: z.string().trim().max(40).nullish(), button_url: z.string().trim().max(600).nullish(), tag: z.string().trim().max(60).nullish() }), async (turn, value) => {
      value.subject = ourName(value.subject); value.body = ourName(value.body);
      const wrong = wrongDates(value.subject + "\n" + value.body, turn.question);
      if (wrong) return wrong;
      const tagged = value.tag ? await withTag(turn.env, value.tag) : null;
      if (tagged && !tagged.length) return { error: "Nobody has the tag “" + value.tag + "”." };
      if (tagged) value.school = value.school ?? "ALL";
      const db = database(turn.env), before = value.follows ? await oneAct(turn.env, turn.staff.id, value.follows) : null;
      if (value.follows && (!before?.campaign_id || before.status !== "DONE")) return { error: before ? "That email has not gone out, so there is nothing to follow up. " + actState(before) : "There is no sent email with that ID. Use the short ID from the list of what you did." };
      if (!before && !value.school && !value.joined_hours) return { error: "Say which school or group, or ALL for everyone." };
      const earlier = before ? firstRow(await db.execute<{ institution_id: string | null; segment: { thread?: string } | null }>(sql`select institution_id,segment from app_private.email_campaigns where id=${before.campaign_id}::uuid`)) : null;
      if (before && !/^re:/i.test(value.subject)) value.subject = ("Re: " + before.subject).slice(0, 160);
      const stop = await onceOnly(turn, "email", { title: value.subject, body: value.body }, value.replaces);
      if (stop) return stop;
      const { scope, label, some } = earlier ? { scope: await resolveAdminScope(turn.env, turn.staff, earlier.institution_id ?? undefined, "broadcasts.manage"), label: "", some: undefined } : await groupFor(turn, tagged ? { school: value.school ?? undefined } : { school: value.school ?? undefined, joined_hours: value.joined_hours }).then(async ({ schoolId, group, label }) => ({ scope: await resolveAdminScope(turn.env, turn.staff, schoolId ?? undefined, "broadcasts.manage"), label, some: group })), query = scope ? "?universityId=" + scope : "";
      const persona = firstRow(await db.execute<{ id: string; display_name: string }>(sql`select id,display_name from app_private.email_personas where active order by case display_name when 'KampusOne' then 0 else 1 end,display_name limit 1`));
      if (!persona) throw new AppError(409, "CONFLICT", "Add a sender name in Email settings first.");
      const look = value.look ?? (value.kind === "NEWS" ? "poster" : "notice"), banner = value.banner ?? (look === "letter" || look === "notice" ? "none" : look === "news" ? "news" : look === "invite" ? "party" : "campus");
      const draft = await staffCall<{ id: string }>(turn.env, turn.staff, "POST", "/v1/admin/broadcasts" + query, { personaId: persona.id, kind: value.kind === "NEWS" ? "MARKETING" : "OPERATIONAL", subject: value.subject, body: value.body, segment: before ? { role: "ALL", userIds: [], follows: before.campaign_id!, thread: earlier?.segment?.thread ?? before.campaign_id! } : { role: value.group ?? "ALL", userIds: tagged?.map((entry) => entry.id) ?? [], ...(some ? { group: some } : {}) }, design: { style: look, ...(banner !== "none" ? { banner: `https://kampusone.app/email/${banner}.jpg` } : {}), ...(value.button_label && webAddress(value.button_url ?? "https://kampusone.app") ? { button: { label: value.button_label, url: value.button_url ?? "https://kampusone.app" } } : {}) } });
      const review = await staffCall<{ eligibleCount: number; excludedCount: number; notOptedInCount?: number }>(turn.env, turn.staff, "POST", "/v1/admin/broadcasts/" + draft.id + "/preview" + query, { revision: 1 });
      if (!review.eligibleCount) throw new AppError(409, "CONFLICT", value.kind === "NEWS" ? "Nobody in that group accepts news emails yet. A SERVICE email reaches everyone, but only for account, safety or service matters. An in-app notice also reaches everyone." : "No account matches that group.");
      const revision = firstRow(await db.execute<{ revision: number }>(sql`select revision from app_private.email_campaigns where id=${draft.id}::uuid`))?.revision ?? 1;
      // When he wants a wrong date all the same, the card still says so before he confirms.
      const warning = [...calendarFaults(value.subject + "\n" + value.body), ...(review.excludedCount ? [count(review.excludedCount, "account") + " will not get it because of their email choices or a missing address."] : [])].join(" ");
      return propose(turn, { kind: "email", title: (before ? "Follow up with " : "Email ") + count(review.eligibleCount, "person", "people") + (some ? " (" + some.name + ")" : scope && label ? " at " + label : ""), payload: { campaignId: draft.id, revision, schoolId: scope }, preview: {
        lines: [{ label: "Subject", value: value.subject }, { label: "To", value: before ? "Everyone who got “" + before.subject + "”" : tagged ? "Everyone tagged " + value.tag : some ? (value.group && value.group !== "ALL" ? value.group.charAt(0) + value.group.slice(1).toLowerCase() + "s among " + some.name : some.name.charAt(0).toUpperCase() + some.name.slice(1)) : (value.group && value.group !== "ALL" ? value.group.toLowerCase() + "s at " : "Everyone at ") + label }, { label: "People", value: String(review.eligibleCount) }, { label: "From", value: persona.display_name }, { label: "Look", value: look + (banner === "none" ? "" : ", banner: " + banner) + (value.button_label ? ", button: " + value.button_label : "") }], body: value.body, campaign: draft.id,
        ...(warning ? { warning } : {}) } });
    }),
  tool("prepare_notice", "Prepare an in-app notification with a push: to named people, one school, a group of schools, people who just signed up, accounts that still lack something, a tag, or everyone. It opens a full message with an optional image and button. Use upload for timetable upload or school for school selection. Use it for 'tell this person to do this'.", { title: text("Up to 100 characters"), message: text("Up to 600 characters, clear and polite"), people: list("Names, @usernames, profile links or IDs. With joined_hours or without, they get it as well."), school: text(`One school, a group such as "Edo State", "South West" or "federal universities", or ALL for every user. Ignored when only people are named.`), joined_hours: { type: "integer", minimum: 1, maximum: 2160, description: "Only accounts that signed up in the last so many hours" }, without: { type: "string", enum: accountParts, description: "Only accounts that still lack this" }, tag: text("Everyone with this tag"), template:{type:"string",enum:noticeTemplates,description:"Message style"}, imageId:text("ID of a public image uploaded by the sender, from a supplied /v1/media/ URL. Never invent an ID."), button: text("Words on its button, such as Get started"), opens: { type: "string", enum: screenNames, description: "The screen that a tap or the button opens" } }, ["title", "message"],
    z.object({ title: z.string().trim().min(3).max(100), message: z.string().trim().min(3).max(600), people: z.array(z.string().trim().min(2).max(300)).max(20).nullish(), school: optional, joined_hours: z.coerce.number().int().min(1).max(2160).nullish(), without: z.enum(accountParts).nullish(), tag: optional, template:z.enum(noticeTemplates).nullish(), imageId:z.string().uuid().nullish(), button: z.string().trim().max(32).nullish().transform((words) => words || undefined), opens: z.enum(screenNames).nullish() }), async (turn, value) => {
      value.title = ourName(value.title); value.message = ourName(value.message);
      const wrong = wrongDates(value.title + "\n" + value.message, turn.question);
      if (wrong) return wrong;
      const tagged = value.tag ? await withTag(turn.env, value.tag, 200) : [], named = tagged.length ? [] : value.people ?? [];
      if (value.tag && !tagged.length) return { error: "Nobody has the tag “" + value.tag + "”." };
      // Someone he names is never a reason to write to a whole school.
      const chosen = named.length > 0 || tagged.length > 0, grouped = Boolean(value.joined_hours || value.without) || !chosen;
      if (!chosen && !value.school && !value.joined_hours && !value.without) return { error: "Say who should get it: named people, a tag, new accounts, a school or a group of schools, or ALL." };
      if (value.button && !value.opens) return { error: "Say which screen the button opens: " + screenNames.join(", ") + "." };
      // "For people who signed up in the last 24 hours and for Gideon" became a notice for Gideon alone.
      if (!value.joined_hours && !tagged.length && named.length < 2 && !turn.reminded && /\b(?:sign(?:ed|s)?[ -]?up|joined|registered|new (?:\d+ )?(?:users?|people|students?|accounts?|members?))\b/i.test(turn.question)) { turn.reminded = true; return { error: "He also means the accounts that signed up lately. Call again with joined_hours, and put the people he names in people. If he does not mean them, call again as before." }; }
      const stop = await onceOnly(turn, "notice", { title: value.title, body: value.message }, null);
      if (stop) return stop;
      const { schoolId, group, label } = grouped ? await groupFor(turn, value) : { schoolId: null, group: undefined, label: "" }, scope = await resolveAdminScope(turn.env, turn.staff, schoolId ?? undefined, "notifications.manage");
      const found: { id: string; name: string; username: string | null }[] = tagged.length ? tagged : await Promise.all(named.map((name) => onePerson(turn, name, scope))), userIds = [...new Set(found.map((entry) => entry.id))];
      const attached=/\n\nNotice banner \/v1\/media\/([0-9a-f-]{36})$/i.exec(turn.question)?.[1];
      if(attached)value.imageId=attached;
      if(value.imageId && !turn.question.includes(value.imageId))return {error:"Include the public image link with the message so I can attach it."};
      const card = await noticeCard(turn, { title: value.title, message: value.message, template:value.template??undefined, imageId:value.imageId??undefined, userIds, schoolId: scope, group, label, ...(tagged.length ? { tag: value.tag } : {}), path: value.opens ? opening(value.opens, value.button) : "/notifications", ...(value.opens ? { opens: value.button ? { label: "Button", value: value.button + ", opens " + screens[value.opens][1] } : { label: "Opens", value: screens[value.opens][1] } } : {}) });
      return "error" in card ? card : propose(turn, card);
    }),
  tool("prepare_takedown", "Prepare taking down public content. The person who posted it is told the reason you give. Use IDs from find_content, content_to_review or scan_content.", { items: { type: "array", items: { type: "object", properties: { kind: { type: "string", enum: [...contentKinds] }, id: text("Content ID") }, required: ["kind", "id"] } }, reason: text("Clear, polite reason the uploader will read, naming the rule") }, ["items", "reason"],
    z.object({ items: z.array(z.object({ kind: z.enum(contentKinds), id: z.string().uuid() })).min(1).max(25), reason: z.string().trim().min(10).max(600) }), (turn, value) => decision(turn, "takedown", value.items, value.reason)),
  tool("prepare_restore", "Prepare putting back content that was taken down.", { items: { type: "array", items: { type: "object", properties: { kind: { type: "string", enum: [...contentKinds] }, id: text("Content ID") }, required: ["kind", "id"] } }, reason: text("Why it is coming back") }, ["items", "reason"],
    z.object({ items: z.array(z.object({ kind: z.enum(contentKinds), id: z.string().uuid() })).min(1).max(25), reason: z.string().trim().min(5).max(600) }), (turn, value) => decision(turn, "restore", value.items, value.reason)),
  tool("prepare_staff_access", "Prepare what a person who already has an account may open in the dashboard: give access, limit it to certain parts, or turn it off. What you send replaces what they had.", { person: text("Name, @username, email or ID"), role: { type: "string", enum: Object.keys(roleSets), description: "A ready-made set of parts" }, features: { type: "array", items: { type: "string", enum: areaNames }, description: "Exactly these parts, with or without a role" }, schools: list("School names, or [\"ALL\"]"), off: { type: "boolean", description: "true to turn their access off" }, reason: text("Why") }, ["person", "reason"],
    z.object({ person, role: z.enum(Object.keys(roleSets) as [string, ...string[]]).nullish(), features: z.array(z.enum(areaNames)).max(22).nullish(), schools: z.array(z.string().max(160)).max(30).nullish(), off: z.boolean().nullish(), reason: z.string().trim().min(3).max(900) }), async (turn, value) => {
      const target = await onePerson(turn, value.person, null), off = value.off === true;
      if (target.platform_admin) return { error: target.name + " is already a platform administrator." };
      if (target.id === turn.staff.id) return { error: "Another administrator has to change your own access." };
      if (!off && !value.role && !value.features?.length) return { error: "Ask which parts they should see. Roles: " + Object.keys(roleSets).join(", ") + ". Parts: " + areaNames.join("; ") + "." };
      const { all, schools } = off ? { all: true, schools: [] } : await chosenSchools(turn, value.schools);
      const permissions = off ? target.permissions ?? [] : permissionsFor(value.role, value.features), described = value.role && !value.features?.length ? value.role + " access" : "access to " + opened(permissions).join(", ");
      return propose(turn, { kind: "staff_access", title: off ? "Turn off staff access for " + target.name : ("Give " + target.name + " " + described).slice(0, 190), payload: { userId: target.id, permissions, universityIds: schools.map((entry) => entry.id), allUniversities: all, status: off ? "SUSPENDED" : "ACTIVE", reason: value.reason.length < 10 ? value.reason + " (through Noah)" : value.reason }, preview: {
        lines: [{ label: "Person", value: target.name + (target.username ? " (@" + target.username + ")" : "") }, ...(off ? [] : [{ label: "Can open", value: opened(permissions).join(", ") || "Home only" }, { label: "Schools", value: all ? "All schools" : schools.map((entry) => entry.name).join(", ") }]), { label: "Reason", value: value.reason }],
        ...(off ? {} : { warning: "They see only these parts. Revenue totals, wallet totals and Noah stay with you." }) } });
    }),
  tool("prepare_restriction", "Prepare suspending or banning an account. The person is told the reason and can appeal.", { person: text("Name, @username, email or ID"), action: { type: "string", enum: ["SUSPEND", "BAN"] }, days: { type: "integer", minimum: 1, maximum: 365, description: "For a suspension" }, reason: text("Reason the person will read") }, ["person", "action", "reason"],
    z.object({ person, action: z.enum(["SUSPEND", "BAN"]), days: z.coerce.number().int().min(1).max(365).nullish(), reason: z.string().trim().min(5).max(900) }), async (turn, value) => {
      const target = await onePerson(turn, value.person, null);
      if (target.platform_admin || target.id === turn.staff.id) return { error: "That account cannot be restricted from here." };
      const scope = await resolveAdminScope(turn.env, turn.staff, undefined, "users.manage"), days = value.days ?? 7, ends = value.action === "BAN" ? null : new Date(Date.now() + days * 86_400_000).toISOString();
      return propose(turn, { kind: "restrict", title: (value.action === "BAN" ? "Ban " : "Suspend ") + target.name + (ends ? " for " + count(days, "day") : ""), payload: { userId: target.id, kind: value.action === "BAN" ? "BANNED" : "SUSPENDED", endsAt: ends, reason: value.reason, schoolId: scope }, preview: { lines: [{ label: "Person", value: target.name + (target.username ? " (@" + target.username + ")" : "") }, { label: "School", value: target.school ?? "Not set" }, { label: "Until", value: ends ? new Date(ends).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "No end date" }], body: value.reason, warning: "They lose access at once and get an email with this reason." } });
    }),
  tool("prepare_app_switch", "Prepare turning a part of the app on or off for everyone, such as during an incident.", { feature: { type: "string", enum: ["marketplace", "kira", "feedPosting", "stories", "voiceRooms", "signups", "payments"] }, on: { type: "boolean" }, reason: text("Why") }, ["feature", "on", "reason"],
    z.object({ feature: z.enum(["marketplace", "kira", "feedPosting", "stories", "voiceRooms", "signups", "payments"]), on: z.boolean(), reason: z.string().trim().min(5).max(600) }), async (turn, value) => {
      if (!turn.staff.operatorRoles.includes("PLATFORM_ADMIN")) return { error: "Only a platform administrator can switch parts of the app." };
      const current = await settingRecord(turn.env, "app_controls"), name = { marketplace: "Marketplace", kira: "Kira", feedPosting: "Posting to the feed", stories: "Stories", voiceRooms: "Voice calls", signups: "New sign-ups", payments: "Payments" }[value.feature];
      if (current.value[value.feature] === value.on) return { note: name + " is already " + (value.on ? "on." : "off.") };
      return propose(turn, { kind: "setting", title: (value.on ? "Turn on " : "Turn off ") + name.toLowerCase(), payload: { key: "app_controls", value: { [value.feature]: value.on }, revision: current.revision, reason: value.reason }, preview: { lines: [{ label: "Feature", value: name }, { label: "Change", value: value.on ? "Off to on" : "On to off" }, { label: "Reason", value: value.reason }], warning: "This affects every school at once." } });
    }),
];
async function decision(turn: Turn, kind: "takedown" | "restore", items: { kind: ContentKind; id: string }[], reason: string) {
  const scope = await resolveAdminScope(turn.env, turn.staff, undefined, "content.manage");
  const found = (await database(turn.env).execute<{ kind: ContentKind; id: string; title: string; text: string; visible: boolean; author: string | null; school: string | null }>(sql`select c.kind,c.id,c.title,left(regexp_replace(c.content,'\\s+',' ','g'),220) text,c.visible,coalesce(p.display_name,p.username) author,u.name school
    from jsonb_to_recordset(${JSON.stringify(items)}::jsonb) i(kind text,id uuid) join app_private.public_content c on c.kind=i.kind and c.id=i.id left join public.profiles p on p.user_id=c.author_id left join public.universities u on u.id=c.institution_id where (${scope}::uuid is null or c.institution_id=${scope}::uuid)`)).rows;
  const usable = found.filter((item) => item.visible === (kind === "takedown"));
  if (!usable.length) return { error: kind === "takedown" ? "None of those items is visible now." : "None of those items is down now." };
  const one = usable.length === 1 ? usable[0]! : null;
  return propose(turn, { kind, title: (kind === "takedown" ? "Take down " : "Put back ") + (one ? "a " + kindName(one.kind, false) + " by " + (one.author ?? "a user") : count(usable.length, "item")), payload: { items: usable.map(({ kind: type, id }) => ({ kind: type, id })), reason, schoolId: scope }, preview: {
    lines: usable.slice(0, 10).map((item) => ({ label: kindName(item.kind, false) + (item.author ? " by " + item.author : ""), value: "“" + (item.text || item.title).slice(0, 180) + "”" })), body: (kind === "takedown" ? "They will read: " : "Reason: ") + reason } });
}
