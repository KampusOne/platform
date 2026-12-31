import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "../lib/database";
import { insightPeriod, waitingWork, type PeriodKey, type Waiting } from "../lib/insights";

/** Plain facts about the business. Each one is a single small question to the database, and no model is involved. */
export type Crowd = { active: number; joined: number; before: number; /** People who had the app open, and how many in the period before. The same count as in the list of who was here. */ opened: number; openedBefore: number; minutes: number; now: number; newest: { name: string; school: string | null }[] };
export async function crowd(env: Bindings, key: PeriodKey, school: string | null) {
  const { start, end, previousStart } = insightPeriod(key);
  // A day is compared with the whole day before it.
  const prior = key === "today" || key === "yesterday" ? new Date(Date.parse(start) - 86_400_000).toISOString() : previousStart;
  return firstRow(await database(env).execute<Crowd>(sql`with everyone as (select u.id,u.created_at at time zone 'UTC' joined,u.status::text status,coalesce(p.display_name,p.username,'Someone') name,s.name school from public.users u left join public.profiles p on p.user_id=u.id left join public.universities s on s.id=p.university_id where u.deleted_at is null and u.email_verified_at is not null and (${school}::uuid is null or p.university_id=${school}::uuid)),
    used as (select f.user_id,max(f.ended_at) seen,coalesce(bool_or(f.ended_at>=${start}::timestamptz and f.ended_at<${end}::timestamptz),false) inside,coalesce(bool_or(f.ended_at<${start}::timestamptz),false) past,coalesce(sum(f.seconds) filter (where f.ended_at>=${start}::timestamptz and f.ended_at<${end}::timestamptz),0) seconds
      from app_private.foreground_usage_samples f where f.ended_at>=${prior}::timestamptz and f.ended_at<${end}::timestamptz or f.ended_at>now()-interval '6 minutes' group by 1)
    select (select count(*)::int from everyone where status='ACTIVE') active,
      (select count(*)::int from everyone where joined>=${start}::timestamptz and joined<${end}::timestamptz) joined,
      (select count(*)::int from everyone where joined>=${prior}::timestamptz and joined<${start}::timestamptz) before,
      (select count(*)::int from used join everyone e on e.id=used.user_id where used.inside) opened,(select count(*)::int from used join everyone e on e.id=used.user_id where used.past) "openedBefore",(select round(coalesce(sum(used.seconds),0)/60.0)::int from used join everyone e on e.id=used.user_id) minutes,
      (select count(*)::int from used join everyone e on e.id=used.user_id where used.seen>now()-interval '6 minutes') now,
      (select coalesce(jsonb_agg(jsonb_build_object('name',x.name,'school',x.school) order by x.joined desc),'[]') from (select * from everyone where joined>=${start}::timestamptz and joined<${end}::timestamptz order by joined desc limit 8) x) newest`))!;
}
export type Takings = { gross: number; keeps: number; payments: number; before: number; kinds: { kind: string; gross: number; payments: number }[]; last: { item: string; gross: number; at: string; buyer: string | null } | null };
export async function takings(env: Bindings, key: PeriodKey, school: string | null) {
  const { start, end, previousStart } = insightPeriod(key);
  return firstRow(await database(env).execute<Takings>(sql`with sold as (select s.*,s.paid_at>=${start}::timestamptz inside from app_private.paid_sales s where s.paid_at>=${previousStart}::timestamptz and s.paid_at<${end}::timestamptz and (${school}::uuid is null or s.institution_id=${school}::uuid))
    select coalesce(sum(gross_kobo) filter (where inside),0)::float8 gross,coalesce(sum(service_kobo) filter (where inside),0)::float8 keeps,(count(*) filter (where inside))::int payments,coalesce(sum(gross_kobo) filter (where not inside),0)::float8 before,
      (select coalesce(jsonb_agg(jsonb_build_object('kind',k.kind,'gross',k.gross,'payments',k.payments) order by k.gross desc),'[]') from (select kind,sum(gross_kobo)::float8 gross,count(*)::int payments from sold where inside group by kind) k) kinds,
      (select jsonb_build_object('item',l.item,'gross',l.gross_kobo::float8,'at',l.paid_at,'buyer',(select p.display_name from public.profiles p where p.user_id=l.buyer_id)) from (select * from sold where inside order by paid_at desc limit 1) l) last
    from sold`))!;
}
export const waiting = async (env: Bindings, school: string | null = null) => firstRow(await database(env).execute<Waiting>(waitingWork(school)))!;

/** What else can be counted, in the words he uses. The names of tables and columns are ours, never his. */
const countable = {
  posts: { view: "posts", at: "posted_at", where: "status in ('PUBLISHED','CORRECTED')", one: "post", many: "posts" },
  products: { view: "products", at: "created_at", where: "status='PUBLISHED'", one: "product", many: "products" },
  orders: { view: "orders", at: "placed_at", where: "status not in ('PENDING_PAYMENT','CANCELLED')", one: "order", many: "orders" },
  stories: { view: "stories", at: "created_at", where: "not removed", one: "story", many: "stories" },
  events: { view: "events", at: "created_at", where: "not removed", one: "event", many: "events" },
  tutorials: { view: "tutorials", at: "created_at", where: "not removed and status='PUBLISHED'", one: "tutorial or material", many: "tutorials and materials" },
  questions: { view: "kira_requests", at: "asked_at", where: "true", one: "question to Kira", many: "questions to Kira" },
  support: { view: "support", at: "opened_at", where: "true", one: "support request", many: "support requests" },
} as const;
export type Countable = keyof typeof countable;
export const countableWords: [RegExp, Countable][] = [[/^(?:posts?|feeds?)$/, "posts"], [/^(?:products?|listings?|items?|goods)$/, "products"], [/^orders?$/, "orders"], [/^(?:story|stories|status(?:es)?)$/, "stories"], [/^events?$/, "events"], [/^(?:tutorials?|lessons?|materials?|videos?)$/, "tutorials"], [/^(?:questions?|prompts?)$/, "questions"], [/^(?:tickets?|complaints?|complains?)$/, "support"]];
export async function countThings(env: Bindings, what: Countable, key: PeriodKey, school: string | null) {
  const { view, at, where, one, many } = countable[what], { start, end } = insightPeriod(key);
  const row = firstRow(await database(env).execute<{ total: number; span: number }>(sql`select count(*)::int total,(count(*) filter (where x.${sql.raw(at)}>=${start}::timestamptz and x.${sql.raw(at)}<${end}::timestamptz))::int span from noah_data.${sql.raw(view)} x where ${sql.raw(where)} and (${school}::text is null or x.school=${school})`))!;
  return { ...row, one, many };
}
export const activeSellers = async (env: Bindings, school: string | null) => firstRow(await database(env).execute<{ people: number; shops: number; tutors: number; riders: number }>(sql`select count(distinct user_id)::int people,(count(distinct user_id) filter (where agent_type='VENDOR'))::int shops,(count(distinct user_id) filter (where agent_type='TUTOR'))::int tutors,(count(distinct user_id) filter (where agent_type='RIDER'))::int riders from public.agent_profiles where status='ACTIVE' and (${school}::uuid is null or university_id=${school}::uuid)`))!;
export const schoolsInUse = async (env: Bindings) => firstRow(await database(env).execute<{ listed: number; used: number; top: { name: string; people: number }[] }>(sql`with used as (select s.name,count(*)::int people from public.profiles p join public.users u on u.id=p.user_id and u.deleted_at is null join public.universities s on s.id=p.university_id where p.deleted_at is null group by s.id,s.name)
  select (select count(*)::int from public.universities where deleted_at is null) listed,(select count(*)::int from used) used,(select coalesce(jsonb_agg(jsonb_build_object('name',x.name,'people',x.people) order by x.people desc),'[]') from (select * from used order by people desc limit 5) x) top`))!;
/** The schools that have people here. */
export const schoolsHere = async (env: Bindings) => new Set((await database(env).execute<{ id: string }>(sql`select distinct p.university_id id from public.profiles p join public.users u on u.id=p.user_id and u.deleted_at is null where p.deleted_at is null and p.university_id is not null`)).rows.map((row) => row.id));
/** The newest public posts, for "what are people posting". */
export const newestPosts = (env: Bindings, limit = 6) => database(env).execute<{ id: string; title: string; author: string | null; school: string | null; at: string; views: number; likes: number }>(sql`select id,left(coalesce(nullif(title,''),text,'A picture'),110) title,author,school,posted_at::text at,views,likes from noah_data.posts where status in ('PUBLISHED','CORRECTED') order by posted_at desc limit ${limit}`).then((rows) => rows.rows);
