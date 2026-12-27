import { sql } from "drizzle-orm";

/** One student's own activity. Other people appear only as counts. */
export function personalAnalyticsQuery(userId: string, campusId: string, days: number) {
  return sql`
  with dates as (
    select (now() at time zone 'Africa/Lagos')::date - (${days}::int - 1) as first_day
  ), limits as (
    select first_day, first_day::timestamp at time zone 'Africa/Lagos' as start_at from dates
  ), days as (
    select first_day + n as day
    from limits, generate_series(0, ${days}::int - 1) n
  ), mine as (
    select id, published_at from public.feed_posts
    where university_id = ${campusId}::uuid and author_user_id = ${userId}::uuid
      and status in ('PUBLISHED','CORRECTED') and published_at <= now()
  ), activity as (
    select published_at as event_time, 'post' as kind from mine
    union all select v.first_viewed_at, 'view' from public.feed_post_views v join mine on mine.id = v.post_id
      where v.institution_id = ${campusId}::uuid and v.user_id <> ${userId}::uuid
    union all select l.created_at, 'like' from public.feed_likes l join mine on mine.id = l.post_id
      where l.institution_id = ${campusId}::uuid and l.user_id <> ${userId}::uuid
    union all select c.created_at, 'reply' from public.feed_comments c join mine on mine.id = c.post_id
      where c.institution_id = ${campusId}::uuid and c.author_user_id <> ${userId}::uuid and c.deleted_at is null
    union all select r.created_at, 'repost' from public.feed_reposts r join mine on mine.id = r.post_id
      where r.institution_id = ${campusId}::uuid and r.user_id <> ${userId}::uuid
    -- The request itself is the record. Study copies stopped on 28 September 2026.
    union all select created_at, 'question' from app_private.ai_requests
      where user_id = ${userId}::uuid and mode = 'study' and status = 'COMPLETED'
  ), counts as (
    select (event_time at time zone 'Africa/Lagos')::date as day,
      count(*) filter (where kind = 'post') as posts,
      count(*) filter (where kind = 'view') as views,
      count(*) filter (where kind = 'like') as likes,
      count(*) filter (where kind = 'reply') as replies,
      count(*) filter (where kind = 'repost') as reposts,
      count(*) filter (where kind = 'question') as questions
    from activity, limits where event_time between start_at and now() group by 1
  ), vendor as (
    -- Count each shop once per paid checkout, including multi-shop baskets.
    select a.display_name as shop, count(distinct o.id)::int as orders
    from public.orders o join public.order_items i on i.order_id=o.id
    join public.vendor_products p on p.id=i.product_id and p.university_id=o.university_id
    join public.agent_profiles a on a.id=p.vendor_profile_id and a.university_id=o.university_id
    cross join limits
    where o.university_id=${campusId}::uuid and o.buyer_user_id=${userId}::uuid
      and o.status in ('PAID','ACCEPTED','READY','IN_DELIVERY','DELIVERED')
      and o.created_at between start_at and now() and i.unit_price_kobo>0
    group by a.id, a.display_name
    order by count(distinct o.id) desc, max(o.created_at) desc, a.id limit 1
  ), spans as (
    select greatest(started_at,start_at) as begin_at, least(ended_at,now()) as stop_at,
      case when screen='lesson-playing' then 'watch'
           when screen in ('ai','notebooks') then 'kira' else 'other' end as kind
      from app_private.foreground_usage_samples, limits
      where user_id = ${userId}::uuid and institution_id = ${campusId}::uuid and ended_at > start_at
    union all
    select greatest(started_at,start_at), least(ended_at, last_seen_at + interval '90 seconds', now()), 'group'
      from public.student_group_study_sessions, limits
      where user_id = ${userId}::uuid and institution_id = ${campusId}::uuid
        and ended_at > start_at
  ), local_times as (
    select begin_at at time zone 'Africa/Lagos' as started,
      stop_at at time zone 'Africa/Lagos' as stopped, kind
    from spans where stop_at > begin_at
  ), segments as (
    -- Expand only spans that cross midnight, avoiding a full year of
    -- comparisons per sample when opening the 365-day view.
    select started::date + n as day, started, stopped, kind
    from local_times, lateral generate_series(0, stopped::date - started::date) n
  ), daily as (
    select day, kind, sum(extract(epoch from (
      least(stopped,(day+1)::timestamp) - greatest(started,day::timestamp)
    ))) as seconds from segments group by day, kind
  ), learning as (
    select day, sum(seconds) filter (where kind='watch') as watch,
      sum(seconds) filter (where kind='group') as reading,
      sum(seconds) filter (where kind='kira') as kira,
      sum(seconds) filter (where kind<>'group') as foreground
    from daily group by day
  )
  select to_char(days.day, 'YYYY-MM-DD') as day,
    coalesce(posts,0)::int as posts, coalesce(views,0)::int as views,
    coalesce(likes,0)::int as likes, coalesce(replies,0)::int as replies,
    coalesce(reposts,0)::int as reposts, coalesce(questions,0)::int as questions,
    coalesce(round(watch),0)::int as watch, coalesce(round(reading),0)::int as reading,
    coalesce(round(kira),0)::int as kira, coalesce(round(foreground),0)::int as foreground,
    vendor.shop, vendor.orders
  from days left join counts using(day) left join learning using(day)
  left join vendor on days.day = (now() at time zone 'Africa/Lagos')::date
  order by days.day
  `;
}
