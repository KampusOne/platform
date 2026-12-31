import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { AppError } from "./errors";
import { batch } from "./database-batch";

const DAY = 86_400_000, LAGOS = 3_600_000;
export const periods = ["today", "yesterday", "2d", "24h", "7d", "30d", "90d", "month", "last_month", "year", "all"] as const;
export type PeriodKey = (typeof periods)[number];
export type Period = { key: string; label: string; start: string; end: string; previousStart: string; bucket: "hour" | "day" | "week" | "month" };
const lagos = (at: number) => new Date(at + LAGOS);
const startOfDay = (at: number) => Math.floor((at + LAGOS) / DAY) * DAY - LAGOS;
const firstOfMonth = (at: number, offset = 0) => { const day = lagos(at); return Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + offset, 1) - LAGOS; };
const names: Record<PeriodKey, string> = { today: "Today", yesterday: "Yesterday", "2d": "Yesterday and today", "24h": "Last 24 hours", "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days", month: "This month", last_month: "Last month", year: "This year", all: "All time" };

/** Nigeria stays on UTC+1 all year. The period before has the same length, so a change compares like with like. */
export function insightPeriod(value: string | undefined, now = Date.now()): Period {
  const custom = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(value ?? "");
  const key = custom ? "custom" : ((value || "30d") as PeriodKey), today = startOfDay(now);
  let start: number, end = now;
  if (custom) {
    start = Date.parse(custom[1] + "T00:00:00+01:00");
    end = Math.min(now, Date.parse(custom[2] + "T00:00:00+01:00") + DAY);
    if (!(start < end) || end - start > 800 * DAY) throw new AppError(400, "BAD_REQUEST", "Choose a start date before the end date, up to two years apart.");
  } else if (key === "today") start = today;
  else if (key === "yesterday") { start = today - DAY; end = today; }
  else if (key === "2d") start = today - DAY;
  else if (key === "24h") start = now - DAY;
  else if (key === "7d") start = today - 6 * DAY;
  else if (key === "30d") start = today - 29 * DAY;
  else if (key === "90d") start = today - 89 * DAY;
  else if (key === "month") start = firstOfMonth(now);
  else if (key === "last_month") { start = firstOfMonth(now, -1); end = firstOfMonth(now); }
  else if (key === "year") start = Date.UTC(lagos(now).getUTCFullYear(), 0, 1) - LAGOS;
  else if (key === "all") start = Date.parse("2026-01-01T00:00:00+01:00");
  else throw new AppError(400, "BAD_REQUEST", "Choose one of the listed periods.");
  const previousStart = key === "month" ? firstOfMonth(now, -1) : key === "last_month" ? firstOfMonth(now, -2) : start - (end - start);
  const days = (end - start) / DAY;
  return {
    key, label: custom ? custom[1] + " to " + custom[2] : names[key as PeriodKey], start: new Date(start).toISOString(), end: new Date(end).toISOString(),
    previousStart: new Date(previousStart).toISOString(), bucket: days <= 1.01 ? "hour" : days <= 93 ? "day" : days <= 400 ? "week" : "month",
  };
}
/** The end of the comparison period. "This month" compares with the same days of last month. */
const previousEnd = (period: Period) => {
  const length = Date.parse(period.end) - Date.parse(period.start);
  return new Date(Math.min(Date.parse(period.previousStart) + length, Date.parse(period.start))).toISOString();
};

export type Point = { at: string } & Record<string, number | string>;
type Kind = { kind: string; sales: number; gross: number; service: number; delivery: number; previousSales: number; previousGross: number; previousService: number };
type Leader = { id: string; name: string; sales: number; gross: number };
export type Insights = Awaited<ReturnType<typeof insights>>;
export const saleKinds: Record<string, string> = { STORE: "Marketplace", COLLECTION: "Collections", WRITING_REPORT: "Writing reports", KIRA: "Kira plans", MATERIAL: "Study materials", TUTORIAL: "Tutorials" };
export const change = (now: number, before: number) => (before ? Math.round(((now - before) / before) * 1000) / 10 : null);

/** Everything the dashboard and Noah say about the business, from one round trip to the database. */
/** Everything that waits for a person, counted in one query. */
export type Waiting = Record<"reviews" | "reports" | "applications" | "products" | "materials" | "support" | "payouts" | "disputes" | "jobs", number>;
export function waitingWork(scope: string | null) {
  const mine = (column: string) => sql`(${scope}::uuid is null or ${sql.raw(column)}=${scope}::uuid)`;
  return sql`select (select count(*)::int from app_private.content_reviews where state='OPEN' and ${mine("institution_id")}) reviews,
        (select count(distinct post_id)::int from public.feed_reports where status='OPEN' and ${mine("institution_id")}) reports,
        (select count(*)::int from public.agent_applications where status in ('SUBMITTED','IN_REVIEW') and ${mine("university_id")}) applications,
        (select count(*)::int from public.vendor_products where status='SUBMITTED' and ${mine("university_id")}) products,
        (select count(*)::int from public.tutorial_resources where status='SUBMITTED' and deleted_at is null and ${mine("university_id")}) materials,
        (select count(*)::int from public.support_requests where status<>'RESOLVED' and awaiting='STAFF' and ${mine("institution_id")}) support,
        (select count(*)::int from public.payout_requests where status in ('REQUESTED','IN_REVIEW','APPROVED','OTP_REQUIRED','REQUIRES_REVIEW') and ${mine("university_id")}) payouts,
        (select count(*)::int from public.disputes where status not in ('RESOLVED','CLOSED') and ${mine("university_id")}) disputes,
        (select count(*)::int from app_private.job_health where failures>=5) jobs`;
}

export async function insights(env: Bindings, scope: string | null, period: Period, include: { money: boolean; activity: boolean }) {
  const { start, end, previousStart } = period, until = previousEnd(period);
  const mine = (column: string) => sql`(${scope}::uuid is null or ${sql.raw(column)}=${scope}::uuid)`;
  const slot = (column: string) => sql`to_char(date_trunc(${period.bucket},${sql.raw(column)} at time zone 'Africa/Lagos'),'YYYY-MM-DD"T"HH24:MI')`;
  const current = (column: string) => sql`${sql.raw(column)}>=${start}::timestamptz and ${sql.raw(column)}<${end}::timestamptz`;
  const before = (column: string) => sql`${sql.raw(column)}>=${previousStart}::timestamptz and ${sql.raw(column)}<${until}::timestamptz`;
  const joined = sql.raw("(u.created_at at time zone 'UTC')");
  const none = sql`select 1 where false`;
  const [kinds = [], money = [], leaders = [], people = [], growth = [], usage = [], screens = [], platforms = [], kira = [], queues = [], web = [], campuses = [], logins = [], plans = [], notes = []] = await batch<Record<string, unknown>[][]>(env, [
    include.money ? sql`select kind,count(*) filter(where ${current("paid_at")})::int sales,coalesce(sum(gross_kobo) filter(where ${current("paid_at")}),0)::float8 gross,
        coalesce(sum(service_kobo) filter(where ${current("paid_at")}),0)::float8 service,coalesce(sum(delivery_kobo) filter(where ${current("paid_at")}),0)::float8 delivery,
        count(*) filter(where ${before("paid_at")})::int "previousSales",coalesce(sum(gross_kobo) filter(where ${before("paid_at")}),0)::float8 "previousGross",coalesce(sum(service_kobo) filter(where ${before("paid_at")}),0)::float8 "previousService"
      from app_private.paid_sales where paid_at>=${previousStart}::timestamptz and paid_at<${end}::timestamptz and ${mine("institution_id")} group by kind` : none,
    include.money ? sql`select ${slot("paid_at")} at,count(*)::int sales,sum(gross_kobo)::float8 gross,sum(service_kobo)::float8 service from app_private.paid_sales where ${current("paid_at")} and ${mine("institution_id")} group by 1 order by 1` : none,
    include.money ? sql`with s as (select * from app_private.paid_sales where ${current("paid_at")} and ${mine("institution_id")}),
      school as (select 'school' list,u.id::text id,u.name,count(*)::int sales,sum(s.gross_kobo)::float8 gross from s join public.universities u on u.id=s.institution_id group by u.id,u.name order by 5 desc limit 8),
      seller as (select 'seller',p.user_id::text,coalesce(p.display_name,p.username,'Seller'),count(*)::int,sum(s.gross_kobo)::float8 from s join public.profiles p on p.user_id=s.seller_id group by p.user_id,3 order by 5 desc limit 8),
      buyer as (select 'buyer',p.user_id::text,coalesce(p.display_name,p.username,'Student'),count(*)::int,sum(s.gross_kobo)::float8 from s join public.profiles p on p.user_id=s.buyer_id group by p.user_id,3 order by 5 desc limit 8),
      item as (select 'item',left(s.item,120),left(s.item,120),count(*)::int,sum(s.gross_kobo)::float8 from s where s.kind<>'KIRA' group by 2 order by 5 desc limit 8)
      select * from school union all select * from seller union all select * from buyer union all select * from item` : none,
    sql`select count(*)::int total,count(*) filter(where ${joined}>=${start}::timestamptz and ${joined}<${end}::timestamptz)::int joined,
        count(*) filter(where ${joined}>=${previousStart}::timestamptz and ${joined}<${until}::timestamptz)::int "joinedBefore",
        count(*) filter(where 'AGENT'=any(u.roles::text[]) or exists(select 1 from public.agent_profiles a where a.user_id=u.id and a.status='ACTIVE'))::int sellers
      from public.users u left join public.profiles p on p.user_id=u.id where u.deleted_at is null and u.email_verified_at is not null and ${mine("p.university_id")}`,
    sql`select to_char(date_trunc(${period.bucket},${joined} at time zone 'Africa/Lagos'),'YYYY-MM-DD"T"HH24:MI') at,count(*)::int joined from public.users u left join public.profiles p on p.user_id=u.id
      where u.deleted_at is null and u.email_verified_at is not null and ${joined}>=${start}::timestamptz and ${joined}<${end}::timestamptz and ${mine("p.university_id")} group by 1 order by 1`,
    include.activity ? sql`with seen as (select user_id,ended_at,seconds,lag(ended_at) over (partition by user_id order by ended_at) prior from app_private.foreground_usage_samples
        where ended_at>=${previousStart}::timestamptz and ended_at<${end}::timestamptz and ${mine("institution_id")}),
      opened as (select ${slot("ended_at")} at,${current("ended_at")} now,${before("ended_at")} past,user_id,seconds,(prior is null or ended_at-prior>interval '30 minutes') fresh from seen),
      viewed as (select ${slot("created_at")} at,${current("created_at")} now,${before("created_at")} past,user_id from public.product_events where event_name='screen_view' and created_at>=${previousStart}::timestamptz and created_at<${end}::timestamptz and ${mine("institution_id")})
      select 'total' part,null at,(select count(*) filter(where fresh and now)::int from opened) sessions,(select count(*) filter(where fresh and past)::int from opened) "sessionsBefore",
        (select coalesce(sum(seconds) filter(where now),0)::float8 from opened) seconds,(select count(*) filter(where now)::int from viewed) views,(select count(*) filter(where past)::int from viewed) "viewsBefore",
        (select count(distinct user_id) filter(where now)::int from viewed) active,(select count(distinct user_id) filter(where past)::int from viewed) "activeBefore"
      union all select 'slot',coalesce(o.at,v.at),coalesce(o.sessions,0),0,0,coalesce(v.views,0),0,coalesce(v.active,0),0
        from (select at,count(*) filter(where fresh)::int sessions from opened where now group by at) o full join (select at,count(*)::int views,count(distinct user_id)::int active from viewed where now group by at) v on v.at=o.at order by 1 desc,2` : none,
    include.activity ? sql`select coalesce(nullif(screen,''),'Other') name,count(*)::int views,count(distinct user_id)::int people from public.product_events where event_name='screen_view' and ${current("created_at")} and ${mine("institution_id")} group by 1 order by 2 desc limit 12` : none,
    include.activity ? sql`select coalesce(platform,'unknown') name,count(*)::int views,count(distinct user_id)::int people from public.product_events where event_name='screen_view' and ${current("created_at")} and ${mine("institution_id")} group by 1 order by 2 desc` : none,
    sql`select r.mode,count(*)::int requests,count(distinct r.user_id)::int people,count(*) filter(where r.status='FAILED')::int failed,
        count(*) filter(where r.result#>>'{feedback,rating}'='like')::int likes,count(*) filter(where r.result#>>'{feedback,rating}'='dislike')::int dislikes
      from app_private.ai_requests r left join public.profiles p on p.user_id=r.user_id where ${current("r.created_at")} and ${mine("p.university_id")} group by 1 order by 2 desc`,
    waitingWork(scope),
    include.activity && scope === null ? sql`select 'total' part,null at,null name,count(*)::int views,count(distinct visitor)::int people,0 previous from app_private.website_visits where ${current("created_at")}
      union all select 'recent',null,null,count(*)::int,count(distinct visitor)::int,0 from app_private.website_visits
        where ${period.key}='today' and created_at>=${end}::timestamptz - interval '5 minutes' and created_at<${end}::timestamptz
      union all select 'before',null,null,count(*)::int,count(distinct visitor)::int,0 from app_private.website_visits where ${before("created_at")}
      union all select 'slot',${slot("created_at")},null,count(*)::int,count(distinct visitor)::int,0 from app_private.website_visits where ${current("created_at")} group by 2
      union all select * from (select 'page',null,path,count(*)::int,count(distinct visitor)::int,0 from app_private.website_visits where ${current("created_at")} group by path order by 4 desc limit 10) p
      union all select * from (select 'source',null,source,count(*)::int,count(distinct visitor)::int,0 from app_private.website_visits where ${current("created_at")} group by source order by 4 desc limit 10) s` : none,
    sql`select s.name,count(*)::int total,count(*) filter(where ${joined}>=${start}::timestamptz and ${joined}<${end}::timestamptz)::int joined
      from public.users u join public.profiles p on p.user_id=u.id join public.universities s on s.id=p.university_id where u.deleted_at is null and u.email_verified_at is not null and ${mine("p.university_id")} group by s.id,s.name order by 2 desc,1 limit 15`,
    // Count each successful signer once per period. Resuming an existing session is a different event.
    include.activity ? sql`select ${slot("occurred_at")} at, count(distinct actor_user_id)::int people
      from app_private.audit_events where action='auth.signin' and outcome='succeeded' and ${current("occurred_at")}
      and ${mine("university_id")} group by grouping sets ((1), ())` : none,
    // Current prepaid subscriptions only. A yearly plan contributes 1/12
    // of its actual paid price. Gifts and future renewals are excluded.
    include.money ? sql`select count(distinct b.user_id)::int subscribers,
       coalesce(sum(k.amount_kobo::numeric/coalesce(q.term_months,1)),0)::float8 monthly
      from app_private.kira_billing_periods b
      join app_private.kira_checkouts k on k.id=b.checkout_id
      join app_private.ai_subscriptions a on a.user_id=b.user_id and a.status='ACTIVE' and a.current_period_end>now()
      left join app_private.kira_subscription_quotes q on q.id=k.quote_id
      where k.status='PAID' and b.starts_at<=now() and b.ends_at>now() and ${mine("k.university_id")}` : none,
    include.activity ? sql`select count(*) filter(where feature='note_created')::int notes,
       count(*) filter(where feature='notebook_created')::int books,
       count(*) filter(where feature='note_created' and ${current("created_at")})::int added,
       count(*) filter(where feature='notebook_created' and ${current("created_at")})::int started,
       count(distinct user_id) filter(where ${current("created_at")})::int creators
      from public.product_events where event_name='feature_completed'
       and feature in ('note_created','notebook_created') and ${mine("institution_id")}` : none,
  ]);
  const byKind = kinds as unknown as Kind[], sum = (key: keyof Omit<Kind, "kind">) => byKind.reduce((total, row) => total + Number(row[key]), 0);
  const person = people[0] as { total: number; joined: number; joinedBefore: number; sellers: number } | undefined;
  const total = usage.find((row) => row.part === "total") as Record<string, number> | undefined;
  const visits = (part: string) => web.filter((row) => row.part === part) as { at: string; name: string; views: number; people: number }[];
  const list = (name: string) => leaders.filter((row) => row.list === name).map(({ id, name: label, sales, gross }) => ({ id, name: label, sales, gross }) as Leader);
  const modes = kira as { mode: string; requests: number; people: number; failed: number; likes: number; dislikes: number }[];
  return {
    period, generatedAt: new Date().toISOString(),
    money: include.money ? {
      mrr: Math.round(Number(plans[0]?.monthly ?? 0)), arr: Math.round(Number(plans[0]?.monthly ?? 0)*12),
      paidSubscribers: Number(plans[0]?.subscribers ?? 0),
      sales: sum("sales"), gross: sum("gross"), service: sum("service"), delivery: sum("delivery"), sellers: sum("gross") - sum("service") - sum("delivery"),
      previous: { sales: sum("previousSales"), gross: sum("previousGross"), service: sum("previousService") },
      kinds: byKind.filter((row) => row.sales || row.previousSales).map((row) => ({ ...row, name: saleKinds[row.kind] ?? row.kind })).sort((a, b) => b.gross - a.gross),
      timeline: money as Point[], schools: list("school"), topSellers: list("seller"), topBuyers: list("buyer"), topItems: list("item"),
    } : null,
    people: { total: person?.total ?? 0, joined: person?.joined ?? 0, joinedBefore: person?.joinedBefore ?? 0, sellers: person?.sellers ?? 0, timeline: growth as Point[], schools: campuses as { name: string; total: number; joined: number }[] },
    activity: include.activity ? {
      notes: { created: Number(notes[0]?.added ?? 0), books: Number(notes[0]?.started ?? 0), creators: Number(notes[0]?.creators ?? 0),
        totalCreated: Number(notes[0]?.notes ?? 0), totalBooks: Number(notes[0]?.books ?? 0) },
      signedIn: Number(logins.find(row => row.at === null)?.people ?? 0),
      signInTimeline: logins.filter(row => row.at != null) as Point[],
      sessions: total?.sessions ?? 0, sessionsBefore: total?.sessionsBefore ?? 0, minutes: Math.round((total?.seconds ?? 0) / 60), views: total?.views ?? 0, viewsBefore: total?.viewsBefore ?? 0,
      active: total?.active ?? 0, activeBefore: total?.activeBefore ?? 0, timeline: usage.filter((row) => row.part === "slot").map(({ at, sessions, views, active }) => ({ at, sessions, views, active })) as Point[],
      screens: screens as { name: string; views: number; people: number }[], platforms: platforms as { name: string; views: number; people: number }[],
    } : null,
    website: include.activity && scope === null ? {
      recentVisitors: period.key === "today" ? visits("recent")[0]?.people ?? 0 : null,
      views: visits("total")[0]?.views ?? 0, visitors: visits("total")[0]?.people ?? 0, viewsBefore: visits("before")[0]?.views ?? 0, visitorsBefore: visits("before")[0]?.people ?? 0,
      timeline: visits("slot").map(({ at, views, people: visitors }) => ({ at, views, visitors })).sort((a, b) => a.at.localeCompare(b.at)) as Point[],
      pages: visits("page").map(({ name, views, people: visitors }) => ({ name, views, visitors })), sources: visits("source").map(({ name, views, people: visitors }) => ({ name, views, visitors })),
    } : null,
    kira: {
      requests: modes.reduce((n, row) => n + row.requests, 0), failed: modes.reduce((n, row) => n + row.failed, 0), likes: modes.reduce((n, row) => n + row.likes, 0), dislikes: modes.reduce((n, row) => n + row.dislikes, 0), modes,
    },
    queues: (queues[0] ?? {}) as Waiting,
  };
}
