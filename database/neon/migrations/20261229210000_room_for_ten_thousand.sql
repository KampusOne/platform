-- Room for ten thousand students. Measured with 10,000 invented people on a local database, see
-- docs/phases/2026-12-29-ten-thousand-people.md. Indexes, statistics and one faster function; no data changes.

-- Chats, posts and notices of one person.
create index if not exists direct_threads_initiator_idx on public.direct_threads (initiator_id, updated_at desc);
create index if not exists direct_threads_recipient_idx on public.direct_threads (recipient_id, updated_at desc);
create index if not exists feed_posts_author_idx on public.feed_posts (author_user_id, published_at desc) where author_user_id is not null;
create index if not exists timetable_entries_person_idx on public.timetable_entries (user_id);
create index if not exists notification_outbox_person_idx on app_private.notification_outbox (user_id, created_at desc);
create index if not exists story_views_person_idx on app_private.story_views (viewer_id);
create index if not exists foreground_usage_person_idx on app_private.foreground_usage_samples (user_id, started_at desc);
create index if not exists post_heat_author_idx on app_private.post_heat (author_id, published_at desc);
create index if not exists tutorial_resource_views_person_idx on app_private.tutorial_resource_views (user_id);

-- Shops, tutors and money. An order had no index for its buyer, its shop or its items.
create index if not exists orders_buyer_idx on public.orders (buyer_user_id, created_at desc);
create index if not exists orders_vendor_idx on public.orders (vendor_profile_id, created_at desc);
create index if not exists orders_school_idx on public.orders (university_id, created_at desc);
create index if not exists order_items_order_idx on public.order_items (order_id);
create index if not exists order_items_product_idx on public.order_items (product_id);
create index if not exists ledger_lines_account_idx on public.ledger_lines (account_id, created_at desc);
create index if not exists vendor_products_vendor_idx on public.vendor_products (vendor_profile_id, status);
create index if not exists agent_profiles_person_idx on public.agent_profiles (user_id);
create index if not exists agent_applications_person_idx on public.agent_applications (user_id);
create index if not exists tutorial_resources_tutor_idx on public.tutorial_resources (tutor_profile_id);
create index if not exists tutorial_bookings_student_idx on public.tutorial_bookings (student_user_id);
create index if not exists tutorial_bookings_listing_idx on public.tutorial_bookings (listing_id);
create index if not exists email_recipients_person_idx on app_private.email_recipients (user_id, created_at desc);

-- Most reads ask for "status::text = 'ACTIVE'". Without this PostgreSQL guesses that one account in two hundred
-- is active and starts its plans from the wrong table.
create statistics if not exists public.users_status_text on ((status::text)) from public.users;
create statistics if not exists public.profiles_verification_text on ((verification_status::text)) from public.profiles;
analyze public.users;
analyze public.profiles;

-- The summary of the year asked for everybody who read a post, by reading every view of the year.
alter table app_private.year_counting add column if not exists readers integer, add column if not exists readers_year smallint, add column if not exists readers_at timestamptz;
create or replace function app_private.year_summary(p_user uuid, p_year integer) returns jsonb language sql stable
set search_path = pg_catalog, public, app_private as $$
  with span as (
    select make_timestamptz(p_year, 1, 1, 0, 0, 0, 'Africa/Lagos') as since, make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'Africa/Lagos') as until
  ), uses as (
    select (g.started_at at time zone 'Africa/Lagos') as at, g.seconds from app_private.foreground_usage_samples g, span where g.user_id = p_user and g.started_at >= span.since and g.started_at < span.until
  ), days as (
    select at::date as day from uses union select s.day from public.streak_activity_days s where s.user_id = p_user and extract(year from s.day) = p_year
  ), runs as (
    select count(*)::int as length, min(day) as first, max(day) as last from (select day, day - (row_number() over (order by day))::int as island from days) d group by island order by 1 desc, 3 desc limit 1
  ), mine as (
    select p.id, p.title, p.body, p.image_url from public.feed_posts p, span where p.author_user_id = p_user and p.status in ('PUBLISHED', 'CORRECTED') and p.published_at >= span.since and p.published_at < span.until
  ), best as (
    select m.id, left(coalesce(nullif(m.title, ''), m.body, 'Photo'), 120) as title, (select count(*)::int from public.feed_likes l where l.post_id = m.id and l.user_id <> p_user) as likes, (select count(*)::int from public.feed_post_views v where v.post_id = m.id and v.user_id <> p_user) as views from mine m order by 3 desc, 4 desc limit 1
  ), viewers as (
    select count(distinct v.user_id)::int as people from public.feed_post_views v where v.post_id in (select id from mine) and v.user_id <> p_user
  ), everyone as (
    -- Counted once a day by the hourly job. Until then, one look at the index for each account is enough.
    select coalesce((select greatest(0, c.readers - 1) from app_private.year_counting c where c.readers_year = p_year and c.readers is not null),
      (select count(*)::int from public.users u where u.id <> p_user and exists (select 1 from public.feed_post_views v where v.user_id = u.id and v.first_viewed_at >= (select since from span) and v.first_viewed_at < (select until from span)))) as people
  ), given as (
    select p.author_user_id as person, 1 as points from public.feed_likes l join public.feed_posts p on p.id = l.post_id, span where l.user_id = p_user and l.created_at >= span.since and l.created_at < span.until and p.author_user_id is distinct from p_user
    union all select p.author_user_id, 2 from public.feed_comments c join public.feed_posts p on p.id = c.post_id, span where c.author_user_id = p_user and c.deleted_at is null and c.created_at >= span.since and c.created_at < span.until and p.author_user_id is distinct from p_user
  ), favourite as (
    select g.person, count(*)::int as times from given g join public.users u on u.id = g.person and u.deleted_at is null where not exists (select 1 from public.user_blocks b where (b.blocker_id = p_user and b.blocked_id = g.person) or (b.blocker_id = g.person and b.blocked_id = p_user)) group by g.person order by sum(g.points) desc, g.person limit 1
  ), asked as (
    select r.mode, (r.created_at at time zone 'Africa/Lagos') as at from app_private.ai_requests r, span where r.user_id = p_user and r.created_at >= span.since and r.created_at < span.until and r.mode in ('study', 'explanation', 'quiz', 'notes', 'summary')
  )
  select jsonb_build_object(
    'year', p_year,
    'activeDays', (select count(*) from days),
    'longestRun', (select jsonb_build_object('days', length, 'from', first, 'to', last) from runs),
    'minutes', (select coalesce(round(sum(seconds) / 60), 0)::int from uses),
    'busiestHour', (select extract(hour from at)::int from uses group by 1 order by sum(seconds) desc limit 1),
    'busiestMonth', (select extract(month from at)::int from uses group by 1 order by sum(seconds) desc limit 1),
    'posts', (select count(*) from mine), 'viewers', (select people from viewers), 'campusViewers', (select people from everyone),
    'likesReceived', (select count(*) from public.feed_likes l where l.post_id in (select id from mine) and l.user_id <> p_user),
    'commentsReceived', (select count(*) from public.feed_comments c where c.post_id in (select id from mine) and c.author_user_id <> p_user and c.deleted_at is null),
    'bestPost', (select to_jsonb(best) from best where likes + views > 0),
    'postsSeen', (select count(*) from public.feed_post_views v, span where v.user_id = p_user and v.first_viewed_at >= span.since and v.first_viewed_at < span.until),
    'favourite', (select jsonb_build_object('id', p.user_id, 'name', p.display_name, 'username', p.username, 'photo', p.profile_image_url, 'times', f.times) from favourite f join public.profiles p on p.user_id = f.person),
    'questions', (select count(*) from asked), 'quizzes', (select count(*) from asked where mode = 'quiz'), 'audioLessons', (select count(*) from asked where mode = 'summary'),
    'topics', (select coalesce(jsonb_agg(jsonb_build_object('name', topic, 'questions', questions) order by questions desc, topic), '[]'::jsonb) from (select topic, questions from app_private.year_topics where user_id = p_user and year = p_year order by questions desc, topic limit 5) t),
    'lessonsWatched', (select count(*) from app_private.tutorial_resource_views v, span where v.user_id = p_user and v.created_at >= span.since and v.created_at < span.until),
    'newFollowers', (select count(*) from public.profile_follows f, span where f.followed_id = p_user and f.created_at >= span.since and f.created_at < span.until),
    'orders', (select count(*) from public.orders o, span where o.buyer_user_id = p_user and o.created_at >= span.since and o.created_at < span.until and o.status in ('COMPLETED', 'DELIVERED')),
    'foundPadi', exists (select 1 from app_private.padi_threads t, span where (t.guest_id = p_user or t.room_id in (select r.id from app_private.padi_rooms r where r.owner = p_user)) and t.created_at >= span.since and t.created_at < span.until),
    'joined', (select u.created_at::date from public.users u, span where u.id = p_user and u.created_at >= span.since)
  );
$$;

-- Runs every minute. The start of the window is now one value, so each part begins at the index and does not
-- work out the name and the share of every sale there ever was.
create or replace function app_private.collect_noah_alerts() returns integer language sql
set search_path = pg_catalog, public, app_private as $$
  with opts as (select greatest(alerts_since, now() - interval '2 days') since from app_private.noah_settings),
  found as (
    select case when s.kind = 'KIRA' then 'SUBSCRIPTION' else 'PAYMENT' end kind, s.institution_id,
      '₦' || to_char(s.gross_kobo / 100.0, 'FM999,999,990.##') || ' from ' || coalesce(p.display_name, 'a student') title,
      case s.kind when 'STORE' then 'Marketplace: ' when 'COLLECTION' then 'Collection: ' when 'KIRA' then 'Subscription: ' when 'MATERIAL' then 'Study material: ' when 'TUTORIAL' then 'Tutorial: ' else '' end || s.item
        || '. You keep ₦' || to_char(s.service_kobo / 100.0, 'FM999,999,990.##') || '.' body,
      '/admin/finance' path, jsonb_build_object('gross', s.gross_kobo, 'service', s.service_kobo, 'type', s.kind) data, 'sale:' || s.kind || ':' || s.reference dedupe_key, s.paid_at at
    from app_private.paid_sales s left join public.profiles p on p.user_id = s.buyer_id where s.paid_at >= (select since from opts)
    union all
    select 'SIGNUP', p.university_id, coalesce(p.display_name, 'A new student') || ' joined', 'New account' || coalesce(' at ' || u.name, '') || '.', '/admin/people', '{}', 'signup:' || a.id, a.created_at at time zone 'UTC'
    from public.users a left join public.profiles p on p.user_id = a.id left join public.universities u on u.id = p.university_id
    where a.email_verified_at is not null and a.deleted_at is null and a.created_at >= ((select since from opts) at time zone 'UTC')
    union all
    select 'REPORT', r.institution_id, 'A post was reported', left(r.reason, 300), '/admin/moderation', jsonb_build_object('postId', r.post_id), 'report:' || r.id, r.created_at
    from public.feed_reports r where r.created_at >= (select since from opts)
    union all
    select 'CONTENT', c.institution_id, initcap(lower(replace(c.label, '_', ' '))) || ' in a ' || lower(replace(c.kind, '_', ' ')), left(c.reason, 300) || E'\n“' || left(c.excerpt, 240) || '”', '/admin/moderation',
      jsonb_build_object('reviewId', c.id, 'kind', c.kind, 'severity', c.severity), 'content:' || c.id || ':' || extract(epoch from c.created_at)::bigint, c.created_at
    from app_private.content_reviews c where c.state = 'OPEN' and c.source <> 'STAFF' and c.created_at >= (select since from opts)
    union all
    select 'APPLICATION', a.university_id, a.display_name || ' applied as a ' || lower(a.agent_type), left(a.statement, 300), '/admin/sellers', jsonb_build_object('applicationId', a.id), 'application:' || a.id || ':' || extract(epoch from a.submitted_at)::bigint, a.submitted_at
    from public.agent_applications a where a.status in ('SUBMITTED','IN_REVIEW') and a.submitted_at >= (select since from opts)
    union all
    select 'SUPPORT', s.institution_id, 'Support: ' || s.subject, left(s.body, 300), '/admin/support', jsonb_build_object('requestId', s.id), 'support:' || s.id, s.created_at
    from public.support_requests s where s.created_at >= (select since from opts)
    union all
    select 'PAYOUT', r.university_id, 'Payout request: ₦' || to_char(r.amount_kobo / 100.0, 'FM999,999,990.##'), 'From ' || a.display_name || '. It waits for your approval.', '/admin/finance', jsonb_build_object('payoutId', r.id), 'payout:' || r.id, r.requested_at
    from public.payout_requests r join public.agent_profiles a on a.id = r.agent_profile_id where r.requested_at >= (select since from opts)
    union all
    -- What other staff changed. Looking at something is not a change, and the owner knows their own work.
    select 'STAFF', e.university_id, coalesce(p.display_name, 'A staff member') || ': ' || replace(replace(e.action, '.', ' '), '_', ' '), left(coalesce(e.metadata->>'reason', ''), 300), '/admin/audit', jsonb_build_object('auditId', e.id), 'staff:' || e.id, e.occurred_at
    from app_private.audit_events e left join public.profiles p on p.user_id = e.actor_user_id
    where e.occurred_at >= (select since from opts) and e.outcome = 'succeeded' and e.action !~ '(^auth\.|\.viewed$|\.read$|^order\.|^payment\.|^product\.(created|saved|archived)|^profile\.updated|^storefront\.(saved|fulfilment)|^payout\.account|^kira\.checkout|^agent\.application\.submitted|^community\.|^circle\.)'
      and (exists (select 1 from app_private.staff_access a where a.user_id = e.actor_user_id and a.status = 'ACTIVE') or exists (select 1 from public.operator_roles o where o.user_id = e.actor_user_id and o.role <> 'PLATFORM_ADMIN'))
      and not exists (select 1 from public.operator_roles o where o.user_id = e.actor_user_id and o.role = 'PLATFORM_ADMIN')
    union all
    select 'SECURITY', k.institution_id, coalesce(p.display_name, 'Someone') || case k.kind when 'CODE_INJECTION' then ' sent database code to Kira' else ' tried to break Kira''s rules' end, '“' || k.excerpt || '”', '/admin/people', jsonb_build_object('userId', k.user_id), 'strike:' || k.id, k.created_at
    from app_private.kira_strikes k left join public.profiles p on p.user_id = k.user_id where k.created_at >= (select since from opts)
    union all
    select 'SYSTEM', null, 'A background job keeps failing: ' || j.job, coalesce(j.last_error, 'No detail recorded.'), '/admin/controls/system', jsonb_build_object('job', j.job, 'failures', j.failures), 'job:' || j.job || ':' || to_char(now() at time zone 'Africa/Lagos', 'YYYY-MM-DD'), now()
    from app_private.job_health j where j.failures >= 5
  ), saved as (
    insert into app_private.noah_alerts(kind, institution_id, title, body, path, data, dedupe_key, created_at)
    select kind, institution_id, left(title, 200), left(body, 1500), path, data, dedupe_key, at from found order by at
    on conflict (dedupe_key) do nothing returning 1
  ) select count(*)::int from saved;
$$;

-- Two first requests of one person at the same moment both tried to create the counter, and one of them failed with an
-- error. Found by the load test. The second one now counts on the row that the first one made.
CREATE OR REPLACE FUNCTION app_private.consume_request_rate_limit(p_scope text, p_key_hash text, p_limit integer, p_window_seconds integer, p_block_seconds integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  selected app_private.request_rate_limits%rowtype;
  effective_limit integer := p_limit;
begin
  if p_limit < 1 or p_window_seconds < 1 or p_block_seconds < 1 then
    raise exception using errcode = '22023', message = 'INVALID_RATE_LIMIT_CONFIGURATION';
  end if;

  -- Only the authenticated account's large-file scope may use this override.
  -- Other API rate limits are deliberately unchanged.
  if p_scope = 'MESSAGE_LARGE_UPLOAD' then
    select greatest(p_limit, quota.max_large_uploads_per_hour)
      into effective_limit
      from app_private.upload_quota_overrides quota
      where quota.user_id::text = p_key_hash;
    effective_limit := coalesce(effective_limit, p_limit);
  end if;

  select limits.* into selected
  from app_private.request_rate_limits limits
  where limits.scope = p_scope and limits.key_hash = p_key_hash
  for update;

  if not found then
    insert into app_private.request_rate_limits (scope, key_hash)
    values (p_scope, p_key_hash)
    on conflict (scope, key_hash) do nothing;
    if found then return true; end if;
    -- Another request of the same person created the row a moment earlier. Count this one on that row.
    select limits.* into strict selected
    from app_private.request_rate_limits limits
    where limits.scope = p_scope and limits.key_hash = p_key_hash
    for update;
  end if;

  if selected.blocked_until is not null and selected.blocked_until > now() then
    update app_private.request_rate_limits set updated_at = now()
    where scope = p_scope and key_hash = p_key_hash;
    return false;
  end if;

  if selected.window_started_at <= now() - pg_catalog.make_interval(secs => p_window_seconds) then
    update app_private.request_rate_limits
    set window_started_at = now(), attempts = 1, blocked_until = null, updated_at = now()
    where scope = p_scope and key_hash = p_key_hash;
    return true;
  end if;

  if selected.attempts >= effective_limit then
    update app_private.request_rate_limits
    set blocked_until = now() + pg_catalog.make_interval(secs => p_block_seconds), updated_at = now()
    where scope = p_scope and key_hash = p_key_hash;
    return false;
  end if;

  update app_private.request_rate_limits
  set attempts = attempts + 1, updated_at = now()
  where scope = p_scope and key_hash = p_key_hash;
  return true;
end;
$function$;
