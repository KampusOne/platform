import { withoutClosed } from "../lib/closed-groups";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import type { AITool } from "../lib/ai-provider";
import { academicImportUsage } from "../lib/ai-quota";
import { database, firstRow } from "../lib/database";
import { catalogueTopicMatch } from "../lib/kira-discovery";
import { setting } from "../lib/platform-settings";
import { unblockedAuthor } from "../lib/profile-safety";
import { studentAIPolicy, studentAIUsage } from "../lib/student-ai-policy";
import { campusMaterials, runStudentTool, studentTools, type AIAction, type AICard } from "../lib/student-ai-tools";
import type { AuthenticatedUser, Bindings } from "../types";
import { calculate } from "./calculate";

type Result = { data: unknown; cards?: AICard[]; action?: AIAction };
const text = (description: string) => ({ type: "string", description });
const tool = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []): AITool =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } } });

const calculator = tool("calculate", "Work out arithmetic exactly. Use it for any sum with decimals, powers, roots, logs or trigonometry before stating the number.", { expression: text("For example (12*12)/(6+12) or sqrt(3)*230*15*0.8"), degrees: { type: "boolean", description: "True when angles are in degrees" } }, ["expression"]);
const remember = tool("remember", "Save one lasting fact the student asked you to remember, in their words. Only when they ask.", { fact: text("One short sentence, such as: I am preparing for GET 201 in January") }, ["fact"]);
const forget = tool("forget", "Remove remembered facts when the student asks.", { about: text("Words from the fact, or 'everything'") }, ["about"]);
/** For a course question Kira only needs exact sums and the student's own memory. */
export const studyTools: AITool[] = [calculator, remember, forget];

let everything: AITool[] | undefined;
/** Built on first use, because the older tools live in a module that also imports this one. */
export const campusTools = (): AITool[] => (everything ??= [
  ...studentTools.filter((entry) => entry.function.name !== "search_products"),
  tool("search_products", "Find real in-stock products on this campus with price, description and rating, to compare and recommend from.", { query: text("One product, such as laptop"), maxNaira: { type: "number" }, cheapest: { type: "boolean" }, vendor: text("A shop name, only if they named one") }, ["query"]),
  tool("find_events", "Upcoming events on this campus, soonest first, with what each is about. Pick the ones that fit the student's interests.", { from: text("YYYY-MM-DD"), to: text("YYYY-MM-DD"), topic: text("One or two words, only to narrow a long list") }),
  tool("find_communities", "Public communities and study groups on this campus.", { topic: text("One or two words") }),
  tool("search_materials", "Course materials published on this campus.", { query: text("A course code or topic") }, ["query"]),
  tool("find_place", "Where a building, office, hostel, gate or shop is on this campus.", { name: text("The place") }, ["name"]),
  tool("campus_news", "Recent news the campus newsletter posted.", { topic: text("One or two words, only if they asked about something specific") }),
  tool("my_orders", "The student's own recent marketplace orders and where each one has reached."),
  tool("contact_support", "Pass a problem to the people who run Campus One. Use it when the student asks for a person, an agent or support, or when their account, payment, order, delivery or safety problem needs staff. Ask one short question first if the problem is not clear yet.", { category: { type: "string", enum: ["ACCOUNT", "ORDER", "TUTORIAL", "DELIVERY", "PAYMENT", "SAFETY", "CONTENT", "APPEAL", "PRIVACY"] }, subject: text("A few words"), details: text("What happened, in the student's own words, with any order, amount, date or name they gave") }, ["category", "subject", "details"]),
  tool("my_plan", "The student's own Kira plan and credits: messages, study sessions and imports left, and when each starts again."),
  ...studyTools,
]);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), short = z.string().trim().max(60);
const like = (value: string) => "%" + value.replace(/[%_\\]/g, "\\$&") + "%";
const naira = (kobo: number) => "₦" + (Number(kobo) / 100).toLocaleString("en-NG");
const needsSchool = { data: { error: "Ask the student to add their university in Profile first." } };
const failed = (message: string): Result => ({ data: { error: message } });

/** Identity and school always come from the signed-in session, never from the model. */
export async function runKiraTool(env: Bindings, user: AuthenticatedUser, name: string, args: unknown): Promise<Result> {
  const db = database(env), input = args && typeof args === "object" ? args : {};
  if (name === "calculate") {
    const request = z.object({ expression: z.string().min(1).max(400), degrees: z.boolean().optional() }).safeParse(input);
    if (!request.success) return failed("Send one arithmetic expression.");
    try { return { data: { expression: request.data.expression, result: calculate(request.data.expression, request.data.degrees) } }; }
    catch (error) { return failed(error instanceof Error ? error.message : "Check this expression."); }
  }
  if (name === "remember") {
    const request = z.object({ fact: z.string().trim().min(3).max(240) }).safeParse(input);
    if (!request.success) return failed("Ask what they want remembered, in one short sentence.");
    // Secrets and identity numbers are never kept, even when a student offers them.
    if (/\b(?:password|passcode|pin|otp|cvv|bvn|nin|token|secret|card number|account number)\b|\d{9,}/i.test(request.data.fact)) return failed("Tell them you do not keep passwords, codes, PINs or ID and bank numbers.");
    const saved = firstRow(await db.execute<{ kept: number }>(sql`with room as (select count(*)::int used from app_private.kira_memories where user_id=${user.id}::uuid),
      added as (insert into app_private.kira_memories(user_id,fact) select ${user.id}::uuid,${request.data.fact} from room where used<60 on conflict(user_id,lower(fact)) do update set created_at=now() returning 1) select count(*)::int kept from added`));
    return saved?.kept ? { data: { remembered: request.data.fact } } : failed("Memory is full. Ask which older fact to forget.");
  }
  if (name === "forget") {
    const request = z.object({ about: z.string().trim().min(2).max(120) }).safeParse(input);
    if (!request.success) return failed("Ask which fact to forget.");
    const all = /^(?:everything|all|all of it|all memories)$/i.test(request.data.about), words = request.data.about.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.slice(0, 6) ?? [];
    if (!all && !words.length) return failed("Ask which fact to forget.");
    const gone = await db.execute<{ fact: string }>(sql`delete from app_private.kira_memories where user_id=${user.id}::uuid and (${all} or (select count(*) from unnest(${sql.param(words)}::text[]) word where strpos(lower(fact),word)>0)>=${Math.max(1, Math.ceil(words.length / 2))}) returning fact`);
    return { data: { forgotten: gone.rows.map((row) => row.fact) } };
  }
  if (name === "contact_support") {
    const request = z.object({ category: z.enum(["ACCOUNT", "ORDER", "TUTORIAL", "DELIVERY", "PAYMENT", "SAFETY", "CONTENT", "APPEAL", "PRIVACY"]), subject: z.string().trim().min(3).max(160), details: z.string().trim().min(5).max(3500) }).safeParse(input);
    if (!request.success) return failed("Ask what happened, in a sentence or two.");
    const { category, subject, details } = request.data, body = details + "\n\n(Sent through Kira)";
    // One conversation for one problem: more details join the request that is still open.
    const recent = firstRow(await db.execute<{ open: string | null; today: number }>(sql`select (select id::text from public.support_requests where user_id=${user.id}::uuid and status<>'RESOLVED' and category=${category} and coalesce(last_message_at,created_at)>now()-interval '2 days' order by created_at desc limit 1) open,
      (select count(*)::int from public.support_requests where user_id=${user.id}::uuid and created_at>now()-interval '1 day') today`));
    if (!recent?.open && Number(recent?.today) >= 4) return failed("They opened several requests today. Ask them to add to one of those under Help and support.");
    if (recent?.open) await db.execute(sql`select message_id from app_private.support_post_message(${recent.open}::uuid,${user.id}::uuid,'STUDENT',${body},${crypto.randomUUID()}::uuid,null)`);
    else await db.execute(sql`select id from app_private.support_open_request(${user.id}::uuid,${user.universityId ?? null}::uuid,${category},${subject},${body},${crypto.randomUUID()}::uuid)`);
    return { data: { sent: true, added: Boolean(recent?.open), note: "Tell them the team has it, that a person answers under Help and support in Settings, and that a notification comes with the reply. Do not promise a time." } };
  }
  if (name === "my_plan") {
    const [policy, usage] = await Promise.all([studentAIPolicy(env, user), studentAIUsage(env, user.id)]);
    const [imports, period] = await Promise.all([academicImportUsage(env, user, policy.imports),
      db.execute<{ ends: string }>(sql`select to_char(current_period_end at time zone 'Africa/Lagos','DD Mon YYYY') ends from app_private.ai_subscriptions where user_id=${user.id}::uuid and status='ACTIVE' and current_period_end>now()`).then((rows) => firstRow(rows)?.ends ?? null)]);
    const used = Number(policy.studyMonthly ? usage.month_used : usage.study_used);
    return { data: { plan: policy.planName, renewsOrEnds: period, unlimited: policy.unlimited,
      messages: { limit: policy.chat, left: Math.max(0, policy.chat - Number(usage.chat_used)), window: "15 minutes" },
      studySessions: { limit: policy.study, left: Math.max(0, policy.study - used), startsAgain: policy.studyMonthly ? "on the first day of next month" : "does not start again on this plan" },
      imports: { limit: imports.limit, left: imports.remaining, startsAgain: "every Monday" }, note: "This message counts as one. Plans are under Kira plans in the app." } };
  }
  if (!user.universityId) return studentTools.some((entry) => entry.function.name === name) ? runStudentTool(env, user, name, args) : needsSchool;
  const school = user.universityId;

  if (name === "find_events") {
    const request = z.object({ from: day.optional(), to: day.optional(), topic: short.optional() }).safeParse(input), range = request.success ? request.data : {};
    const topic = range.topic?.trim();
    const rows = await db.execute<{ id: string; title: string; about: string; venue: string; local_time: string; price: number | null }>(sql`
      select e.id,e.title,left(regexp_replace(e.description,'\\s+',' ','g'),260) about,e.venue,to_char(e.starts_at at time zone 'Africa/Lagos','Dy DD Mon, HH24:MI') local_time,c.price
      from app_private.campus_events e join public.profiles p on p.user_id=e.owner and p.deleted_at is null join public.users a on a.id=e.owner and a.deleted_at is null and a.status::text='ACTIVE'
      left join app_private.collections c on c.id=e.collection_id
      where e.institution_id=${school}::uuid and e.removed_at is null and ${unblockedAuthor(user.id, sql`e.owner`)} and e.starts_at>now()
        and (${range.from ?? null}::date is null or e.starts_at>=(${range.from ?? null}::date::timestamp at time zone 'Africa/Lagos'))
        and (${range.to ?? null}::date is null or e.starts_at<((${range.to ?? null}::date+1)::timestamp at time zone 'Africa/Lagos'))
      order by ${topic ? sql`(concat_ws(' ',e.title,e.description) ilike ${like(topic)}) desc,` : sql``} e.starts_at limit 10`);
    return { data: { events: rows.rows.map((row) => ({ title: row.title, when: row.local_time, where: row.venue, about: row.about, ticket: row.price ? naira(row.price * 100) : "Free or not stated" })), note: rows.rows.length ? "Name the best matches and say why they fit this student." : "No upcoming events are listed for these dates." },
      cards: rows.rows.map((row) => ({ id: row.id, kind: "event" as const, title: row.title, subtitle: row.local_time + " · " + row.venue, path: "/events?id=" + row.id })) };
  }
  if (name === "find_communities") {
    const topic = short.safeParse((input as { topic?: unknown }).topic).data || null;
    const rows = await db.execute<{ id: string; name: string; about: string }>(sql`select g.id,g.name,left(coalesce(g.description,''),160) about from app_private.circles g
      join public.profiles p on p.user_id=g.owner and p.university_id=g.institution_id and p.deleted_at is null join public.users a on a.id=p.user_id and a.deleted_at is null and a.status::text='ACTIVE'
      where g.institution_id=${school}::uuid and g.kind in ('info','study') and g.private is false and ${unblockedAuthor(user.id, sql`g.owner`)} and (${topic}::text is null or concat_ws(' ',g.name,g.description) ilike ${like(topic ?? "")})
      order by g.created_at desc limit 5`);
    const open = await withoutClosed(env, rows.rows);
    return { data: { communities: open.map(({ name: title, about }) => ({ name: title, about })) }, cards: open.map((row) => ({ id: row.id, kind: "community" as const, title: row.name, subtitle: "Public campus community", path: "/circle?id=" + row.id })) };
  }
  if (name === "search_materials") {
    const query = short.min(2).safeParse((input as { query?: unknown }).query);
    if (!query.success) return failed("Send a course code or topic.");
    const cards = await campusMaterials(env, user, query.data);
    return { data: { materials: cards.map(({ title, subtitle }) => ({ title, details: subtitle })) }, cards };
  }
  if (name === "find_place") {
    const query = z.string().trim().min(2).max(80).safeParse((input as { name?: unknown }).name);
    if (!query.success) return failed("Ask which place they mean.");
    const rows = await db.execute<{ name: string; campus: string | null; category: string; about: string | null; aliases: string[]; checked: boolean }>(sql`select p.name,k.name campus,lower(p.category) category,left(p.description,220) about,p.search_aliases aliases,p.verified_at is not null checked
      from public.campus_places p left join public.institution_campuses k on k.id=p.campus_id where p.university_id=${school}::uuid and p.status='PUBLISHED'
        and (p.name ilike ${like(query.data)} or exists(select 1 from unnest(p.search_aliases) alias where alias ilike ${like(query.data)}) or ${catalogueTopicMatch(sql`concat_ws(' ',p.name,p.description)`, query.data)})
      order by (lower(p.name)=lower(${query.data})) desc,(p.name ilike ${like(query.data)}) desc,length(p.name) limit 5`);
    return { data: { places: rows.rows, note: "Walking directions are on the Campus map tab: search the name and tap Directions." } };
  }
  if (name === "campus_news") {
    const topic = short.safeParse((input as { topic?: unknown }).topic).data || null, publisher = (await setting(env, "newsletter")).publisherId ?? env.NEWSLETTER_AUTHOR_ID;
    if (!publisher) return failed("The campus newsletter has not started yet.");
    const rows = await db.execute<{ title: string; text: string; posted: string }>(sql`select f.title,left(coalesce(nullif(f.summary,''),f.body),360) as text,to_char(f.published_at at time zone 'Africa/Lagos','DD Mon') posted from public.feed_posts f
      where f.university_id=${school}::uuid and f.author_user_id=${publisher}::uuid and f.status='PUBLISHED' and f.published_at>now()-interval '30 days' and (${topic}::text is null or concat_ws(' ',f.title,f.summary,f.body) ilike ${like(topic ?? "")})
      order by f.published_at desc limit 6`);
    return { data: { news: rows.rows, note: "From the campus newsletter in the last 30 days. Say the date of each item." } };
  }
  if (name === "my_orders") {
    if (env.PHASE_3_SCHEMA_READY !== "true") return failed("Orders are not open yet.");
    const rows = await db.execute(sql`select to_char(o.created_at at time zone 'Africa/Lagos','DD Mon') placed,o.status,'₦'||to_char(o.total_kobo/100.0,'FM999,999,990') total,lower(coalesce(o.fulfilment_mode,'')) delivery,
      (select string_agg(p.name||' ×'||i.quantity,', ') from public.order_items i join public.vendor_products p on p.id=i.product_id where i.order_id=o.id) items
      from public.orders o where o.buyer_user_id=${user.id}::uuid order by o.created_at desc limit 5`);
    return { data: { orders: rows.rows, note: "Details and help are under Orders in the app." } };
  }
  if (name === "search_products") {
    const found = await runStudentTool(env, user, name, { ...(input as object), limit: 6 });
    if (!found.cards?.length) return found;
    return { cards: found.cards, data: { products: await productFacts(env, school, found.cards), note: "Only these listings exist. Compare them for this student's use and budget. Do not guess a missing price or specification." } };
  }
  return runStudentTool(env, user, name, args);
}

/** Enough detail to weigh a laptop for work against one for school, not just its price. */
export async function productFacts(env: Bindings, school: string, cards: AICard[]) {
  if (!cards.length) return [];
  const details = await database(env).execute<{ id: string; about: string; stock: number; rating: number | null; reviews: number }>(sql`select p.id,left(regexp_replace(p.description,'\\s+',' ','g'),300) about,p.stock_quantity stock,
    (select round(avg(r.rating),1)::float8 from public.product_reviews r where r.product_id=p.id and r.status='PUBLISHED') rating,(select count(*)::int from public.product_reviews r where r.product_id=p.id and r.status='PUBLISHED') reviews
    from public.vendor_products p where p.university_id=${school}::uuid and p.id=any(${sql.param(cards.map((card) => card.id))}::uuid[])`);
  const about = new Map(details.rows.map((row) => [row.id, row]));
  return cards.map((card) => { const row = about.get(card.id); return { name: card.title, details: card.subtitle, about: row?.about, inStock: row?.stock, ...(row?.reviews ? { rating: row.rating, reviews: row.reviews } : {}) }; });
}

/** What the student asked Kira to remember, newest first. */
export async function memories(env: Bindings, userId: string) {
  return (await database(env).execute<{ id: string; fact: string; created_at: string }>(sql`select id,fact,created_at::text from app_private.kira_memories where user_id=${userId}::uuid order by created_at desc limit 60`)).rows;
}
