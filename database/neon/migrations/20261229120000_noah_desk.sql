-- Noah answers support chats from Slack, reads the business data himself, keeps what the owner teaches,
-- records attacks on Kira, and prepares code repairs. Additive only.

-- One Slack thread for each support request.
create table if not exists app_private.noah_support_threads (
  request_id uuid primary key references public.support_requests(id) on delete cascade,
  slack_channel text not null,
  slack_ts text not null,
  sent_to bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists noah_support_threads_slack on app_private.noah_support_threads(slack_channel, slack_ts);

-- What the owner taught Kira and Noah: facts, model answers and rules.
create table if not exists app_private.ai_lessons (
  id uuid primary key default gen_random_uuid(),
  audience text not null check (audience in ('KIRA', 'NOAH', 'BOTH')),
  kind text not null check (kind in ('FACT', 'ANSWER', 'RULE')),
  institution_id uuid references public.universities(id) on delete cascade,
  question text not null default '' check (char_length(question) <= 400),
  answer text not null check (char_length(answer) between 3 and 4000),
  active boolean not null default true,
  uses integer not null default 0,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  words tsvector generated always as (setweight(to_tsvector('english'::regconfig, question), 'A') || setweight(to_tsvector('english'::regconfig, answer), 'B')) stored
);
create index if not exists ai_lessons_words on app_private.ai_lessons using gin(words) where active;
create index if not exists ai_lessons_kind on app_private.ai_lessons(kind, audience) where active;

-- Attempts to break Kira. The person is told; staff see the record beside the account.
create table if not exists app_private.kira_strikes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  institution_id uuid references public.universities(id) on delete set null,
  kind text not null check (kind in ('PROMPT_ATTACK', 'CODE_INJECTION')),
  excerpt text not null default '' check (char_length(excerpt) <= 300),
  created_at timestamptz not null default now(),
  cleared_at timestamptz,
  cleared_by uuid references public.users(id) on delete set null
);
create index if not exists kira_strikes_person on app_private.kira_strikes(user_id, created_at desc);

-- What each phone's alarm did: rang, was stopped, snoozed or missed. Phones have been sending this with nowhere to keep it.
create table if not exists app_private.alarm_events (
  user_id uuid not null references public.users(id) on delete cascade,
  event_id text not null check (char_length(event_id) between 1 and 160),
  alarm_id text not null default '' check (char_length(alarm_id) <= 160),
  kind text not null check (kind in ('ringing', 'dismiss', 'snooze', 'missed')),
  fired_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);
create index if not exists alarm_events_time on app_private.alarm_events(user_id, fired_at desc);

-- How full each storage place is, measured from time to time.
create table if not exists app_private.storage_usage (
  place text primary key,
  label text not null,
  bytes bigint not null default 0,
  items bigint,
  limit_bytes bigint,
  note text not null default '',
  measured_at timestamptz not null default now()
);

alter table app_private.noah_settings add column if not exists github_repo text;
alter table app_private.noah_settings add column if not exists github_token_cipher text;
alter table app_private.noah_threads add column if not exists working jsonb;

alter table app_private.noah_alerts drop constraint if exists noah_alerts_kind_check;
alter table app_private.noah_alerts add constraint noah_alerts_kind_check
  check (kind in ('PAYMENT','SUBSCRIPTION','SIGNUP','REPORT','CONTENT','APPLICATION','SUPPORT','PAYOUT','SYSTEM','DIGEST','STAFF','SECURITY'));
update app_private.noah_settings set slack_alerts = array_cat(slack_alerts, array['STAFF','SECURITY']) where not slack_alerts && array['STAFF','SECURITY'];

create or replace function app_private.collect_noah_alerts() returns integer language sql
set search_path = pg_catalog, public, app_private as $$
  with opts as (select greatest(alerts_since, now() - interval '2 days') since from app_private.noah_settings),
  found as (
    select case when s.kind = 'KIRA' then 'SUBSCRIPTION' else 'PAYMENT' end kind, s.institution_id,
      '₦' || to_char(s.gross_kobo / 100.0, 'FM999,999,990.##') || ' from ' || coalesce(p.display_name, 'a student') title,
      case s.kind when 'STORE' then 'Marketplace: ' when 'COLLECTION' then 'Collection: ' when 'KIRA' then 'Subscription: ' when 'MATERIAL' then 'Study material: ' when 'TUTORIAL' then 'Tutorial: ' else '' end || s.item
        || '. You keep ₦' || to_char(s.service_kobo / 100.0, 'FM999,999,990.##') || '.' body,
      '/admin/finance' path, jsonb_build_object('gross', s.gross_kobo, 'service', s.service_kobo, 'type', s.kind) data, 'sale:' || s.kind || ':' || s.reference dedupe_key, s.paid_at at
    from app_private.paid_sales s cross join opts left join public.profiles p on p.user_id = s.buyer_id where s.paid_at >= opts.since
    union all
    select 'SIGNUP', p.university_id, coalesce(p.display_name, 'A new student') || ' joined', 'New account' || coalesce(' at ' || u.name, '') || '.', '/admin/people', '{}', 'signup:' || a.id, a.created_at at time zone 'UTC'
    from public.users a cross join opts left join public.profiles p on p.user_id = a.id left join public.universities u on u.id = p.university_id
    where a.email_verified_at is not null and a.deleted_at is null and a.created_at >= (opts.since at time zone 'UTC')
    union all
    select 'REPORT', r.institution_id, 'A post was reported', left(r.reason, 300), '/admin/moderation', jsonb_build_object('postId', r.post_id), 'report:' || r.id, r.created_at
    from public.feed_reports r cross join opts where r.created_at >= opts.since
    union all
    select 'CONTENT', c.institution_id, initcap(lower(replace(c.label, '_', ' '))) || ' in a ' || lower(replace(c.kind, '_', ' ')), left(c.reason, 300) || E'\n“' || left(c.excerpt, 240) || '”', '/admin/moderation',
      jsonb_build_object('reviewId', c.id, 'kind', c.kind, 'severity', c.severity), 'content:' || c.id || ':' || extract(epoch from c.created_at)::bigint, c.created_at
    from app_private.content_reviews c cross join opts where c.state = 'OPEN' and c.source <> 'STAFF' and c.created_at >= opts.since
    union all
    select 'APPLICATION', a.university_id, a.display_name || ' applied as a ' || lower(a.agent_type), left(a.statement, 300), '/admin/sellers', jsonb_build_object('applicationId', a.id), 'application:' || a.id || ':' || extract(epoch from a.submitted_at)::bigint, a.submitted_at
    from public.agent_applications a cross join opts where a.status in ('SUBMITTED','IN_REVIEW') and a.submitted_at >= opts.since
    union all
    select 'SUPPORT', s.institution_id, 'Support: ' || s.subject, left(s.body, 300), '/admin/support', jsonb_build_object('requestId', s.id), 'support:' || s.id, s.created_at
    from public.support_requests s cross join opts where s.created_at >= opts.since
    union all
    select 'PAYOUT', r.university_id, 'Payout request: ₦' || to_char(r.amount_kobo / 100.0, 'FM999,999,990.##'), 'From ' || a.display_name || '. It waits for your approval.', '/admin/finance', jsonb_build_object('payoutId', r.id), 'payout:' || r.id, r.requested_at
    from public.payout_requests r cross join opts join public.agent_profiles a on a.id = r.agent_profile_id where r.requested_at >= opts.since
    union all
    -- What other staff changed. Looking at something is not a change, and the owner knows their own work.
    select 'STAFF', e.university_id, coalesce(p.display_name, 'A staff member') || ': ' || replace(replace(e.action, '.', ' '), '_', ' '), left(coalesce(e.metadata->>'reason', ''), 300), '/admin/audit', jsonb_build_object('auditId', e.id), 'staff:' || e.id, e.occurred_at
    from app_private.audit_events e cross join opts left join public.profiles p on p.user_id = e.actor_user_id
    where e.occurred_at >= opts.since and e.outcome = 'succeeded' and e.action !~ '(^auth\.|\.viewed$|\.read$|^order\.|^payment\.|^product\.(created|saved|archived)|^profile\.updated|^storefront\.(saved|fulfilment)|^payout\.account|^kira\.checkout|^agent\.application\.submitted|^community\.|^circle\.)'
      and (exists (select 1 from app_private.staff_access a where a.user_id = e.actor_user_id and a.status = 'ACTIVE') or exists (select 1 from public.operator_roles o where o.user_id = e.actor_user_id and o.role <> 'PLATFORM_ADMIN'))
      and not exists (select 1 from public.operator_roles o where o.user_id = e.actor_user_id and o.role = 'PLATFORM_ADMIN')
    union all
    select 'SECURITY', k.institution_id, coalesce(p.display_name, 'Someone') || case k.kind when 'CODE_INJECTION' then ' sent database code to Kira' else ' tried to break Kira''s rules' end, '“' || k.excerpt || '”', '/admin/people', jsonb_build_object('userId', k.user_id), 'strike:' || k.id, k.created_at
    from app_private.kira_strikes k cross join opts left join public.profiles p on p.user_id = k.user_id where k.created_at >= opts.since
    union all
    select 'SYSTEM', null, 'A background job keeps failing: ' || j.job, coalesce(j.last_error, 'No detail recorded.'), '/admin/controls/system', jsonb_build_object('job', j.job, 'failures', j.failures), 'job:' || j.job || ':' || to_char(now() at time zone 'Africa/Lagos', 'YYYY-MM-DD'), now()
    from app_private.job_health j where j.failures >= 5
  ), saved as (
    insert into app_private.noah_alerts(kind, institution_id, title, body, path, data, dedupe_key, created_at)
    select kind, institution_id, left(title, 200), left(body, 1500), path, data, dedupe_key, at from found order by at
    on conflict (dedupe_key) do nothing returning 1
  ) select count(*)::int from saved;
$$;

-- The data Noah may read by himself. These views leave out email addresses, phone numbers, passwords, codes,
-- bank details, private messages and what students write to Kira. The role below can read them and nothing else.
create schema if not exists noah_data;

create or replace view noah_data.people as
select u.id, coalesce(p.display_name, p.username, 'Unnamed') as name, p.username, s.name as school, f.name as faculty, d.name as department, p.current_level::text as level,
  u.created_at at time zone 'UTC' as joined_at, greatest(u.last_login_at at time zone 'UTC', seen.at) as last_seen_at, u.email_verified_at is not null as email_confirmed,
  case when u.deleted_at is not null then 'DELETED' else coalesce(ban.kind, u.status::text) end as status,
  coalesce(p.public_badge_verified, false) as verified_badge,
  (select array_agg(distinct a.agent_type) from public.agent_profiles a where a.user_id = u.id and a.status = 'ACTIVE') as sells_as,
  exists (select 1 from app_private.staff_access a where a.user_id = u.id and a.status = 'ACTIVE') or exists (select 1 from public.operator_roles o where o.user_id = u.id) as is_staff,
  case when p.settings->>'birthDate' ~ '^\d{4}-\d\d-\d\d$' then extract(year from age(now(), (p.settings->>'birthDate')::date))::int end as age,
  (select count(*)::int from public.profile_follows w where w.followed_id = u.id) as followers,
  (select count(*)::int from public.profile_follows w where w.follower_id = u.id) as following,
  coalesce(k.current_days, 0) as streak_days, coalesce(k.longest_days, 0) as longest_streak_days,
  coalesce((select b.tier from app_private.ai_subscriptions b where b.user_id = u.id and b.status = 'ACTIVE' and b.current_period_end > now()), 'free') as kira_plan
from public.users u left join public.profiles p on p.user_id = u.id left join public.universities s on s.id = p.university_id
  left join public.faculties f on f.id = p.faculty_id left join public.departments d on d.id = p.department_id left join public.user_streaks k on k.user_id = u.id
  left join lateral (select max(g.ended_at) as at from app_private.foreground_usage_samples g where g.user_id = u.id) seen on true
  left join lateral (select r.kind from public.account_restrictions r where r.user_id = u.id and r.revoked_at is null and r.starts_at <= now() and (r.ends_at is null or r.ends_at > now()) order by r.starts_at desc limit 1) ban on true;

create or replace view noah_data.schools as
select s.id, s.name, s.slug, (select count(*)::int from public.profiles p where p.university_id = s.id and p.deleted_at is null) as people,
  (select count(*)::int from public.agent_profiles a where a.university_id = s.id and a.status = 'ACTIVE') as sellers,
  (select count(*)::int from public.feed_posts f where f.university_id = s.id and f.status in ('PUBLISHED', 'CORRECTED')) as posts
from public.universities s where s.deleted_at is null;

create or replace view noah_data.sales as
select x.paid_at, x.kind as type, s.name as school, x.buyer_id, b.display_name as buyer, x.seller_id, v.display_name as seller, x.item,
  round(x.gross_kobo / 100.0, 2) as total_naira, round(x.service_kobo / 100.0, 2) as platform_keeps_naira, round(x.delivery_kobo / 100.0, 2) as delivery_naira, x.reference
from app_private.paid_sales x left join public.universities s on s.id = x.institution_id left join public.profiles b on b.user_id = x.buyer_id left join public.profiles v on v.user_id = x.seller_id;

create or replace view noah_data.orders as
select o.id, o.created_at as placed_at, o.completed_at, o.status::text as status, s.name as school, o.buyer_user_id as buyer_id, b.display_name as buyer, a.user_id as seller_id, a.display_name as seller,
  (select string_agg(v.name || ' x' || i.quantity, ', ') from public.order_items i join public.vendor_products v on v.id = i.product_id where i.order_id = o.id) as items,
  round(o.total_kobo / 100.0, 2) as total_naira, round(o.delivery_fee_kobo / 100.0, 2) as delivery_naira, o.fulfilment_mode::text as delivery_type
from public.orders o left join public.universities s on s.id = o.university_id left join public.profiles b on b.user_id = o.buyer_user_id left join public.agent_profiles a on a.id = o.vendor_profile_id;

create or replace view noah_data.products as
select v.id, v.name, v.category, a.display_name as seller, a.user_id as seller_id, s.name as school, round(v.price_kobo / 100.0, 2) as price_naira, v.stock_quantity as stock, v.status::text as status, v.created_at,
  (select coalesce(sum(i.quantity), 0)::int from public.order_items i join public.orders o on o.id = i.order_id where i.product_id = v.id and o.status::text not in ('PENDING_PAYMENT', 'CANCELLED')) as sold
from public.vendor_products v left join public.agent_profiles a on a.id = v.vendor_profile_id left join public.universities s on s.id = v.university_id;

create or replace view noah_data.posts as
select f.id, f.title, f.category::text as category, left(f.body, 600) as text, f.author_user_id as author_id, p.display_name as author, s.name as school, f.status::text as status, coalesce(f.published_at, f.created_at) as posted_at,
  (select count(*)::int from public.feed_likes l where l.post_id = f.id) as likes, (select count(*)::int from public.feed_comments c where c.post_id = f.id and c.deleted_at is null) as comments,
  (select count(*)::int from public.feed_reposts r where r.post_id = f.id) as reposts, (select count(*)::int from public.feed_post_views w where w.post_id = f.id) as views
from public.feed_posts f left join public.profiles p on p.user_id = f.author_user_id left join public.universities s on s.id = f.university_id;

create or replace view noah_data.events as
select e.id, e.title, p.display_name as host, e.owner as host_id, s.name as school, e.venue, e.starts_at, e.created_at, e.removed_at is not null as removed,
  (select count(*)::int from app_private.campus_event_likes l where l.event_id = e.id) as likes
from app_private.campus_events e left join public.profiles p on p.user_id = e.owner left join public.universities s on s.id = e.institution_id;

create or replace view noah_data.communities as
select g.id, g.name, g.kind::text as kind, s.name as school, g.private, g.created_at, p.display_name as owner,
  (select count(*)::int from app_private.circle_members m where m.circle_id = g.id and m.state = 'joined') as members
from app_private.circles g left join public.profiles p on p.user_id = g.owner left join public.universities s on s.id = g.institution_id;

create or replace view noah_data.stories as
select t.id, p.display_name as author, t.author_id, s.name as school, t.kind::text as kind, t.created_at, t.deleted_at is not null as removed,
  (select count(*)::int from app_private.story_views w where w.story_id = t.id) as views
from app_private.stories t left join public.profiles p on p.user_id = t.author_id left join public.universities s on s.id = t.institution_id;

create or replace view noah_data.kira_requests as
select r.created_at as asked_at, r.user_id as person_id, p.display_name as person, s.name as school, r.mode::text as mode, r.status::text as status, r.provider, r.failure_code as failure, r.result->'feedback'->>'rating' as rating
from app_private.ai_requests r left join public.profiles p on p.user_id = r.user_id left join public.universities s on s.id = p.university_id;

create or replace view noah_data.kira_plans as
select b.user_id as person_id, p.display_name as person, s.name as school, b.tier, b.status::text as status, b.current_period_end as ends_at, b.cancel_at_expiry as will_not_renew
from app_private.ai_subscriptions b left join public.profiles p on p.user_id = b.user_id left join public.universities s on s.id = p.university_id;

create or replace view noah_data.payouts as
select r.id, a.display_name as seller, a.user_id as seller_id, s.name as school, round(r.amount_kobo / 100.0, 2) as amount_naira, r.status::text as status, r.requested_at, r.reviewed_at, r.paid_at
from public.payout_requests r left join public.agent_profiles a on a.id = r.agent_profile_id left join public.universities s on s.id = r.university_id;

create or replace view noah_data.wallets as
select a.owner_user_id as person_id, p.display_name as person, s.name as school, a.account_code as wallet,
  round(coalesce(sum(case when l.direction::text = 'CREDIT' then l.amount_kobo else -l.amount_kobo end), 0) / 100.0, 2) as balance_naira
from public.ledger_accounts a left join public.ledger_lines l on l.account_id = a.id left join public.profiles p on p.user_id = a.owner_user_id left join public.universities s on s.id = a.university_id
where a.owner_user_id is not null and a.account_type::text = 'LIABILITY' group by a.owner_user_id, p.display_name, s.name, a.account_code;

create or replace view noah_data.support as
select r.id, r.user_id as person_id, p.display_name as person, s.name as school, r.category, r.subject, left(r.body, 600) as first_message, r.status::text as status, r.awaiting as waiting_for,
  r.created_at as opened_at, r.first_staff_reply_at as first_reply_at, r.last_message_at, r.resolved_at
from public.support_requests r left join public.profiles p on p.user_id = r.user_id left join public.universities s on s.id = r.institution_id;

create or replace view noah_data.app_use as
select (g.started_at at time zone 'Africa/Lagos')::date as day, g.user_id as person_id, p.display_name as person, s.name as school, g.platform, g.screen, sum(g.seconds)::int as seconds
from app_private.foreground_usage_samples g left join public.profiles p on p.user_id = g.user_id left join public.universities s on s.id = g.institution_id group by 1, 2, 3, 4, 5, 6;

create or replace view noah_data.taps as
select e.created_at as at, e.user_id as person_id, s.name as school, e.event_name::text as event, e.screen, e.feature, e.action, e.component, e.platform, e.percent_scrolled, e.error_code
from public.product_events e left join public.universities s on s.id = e.institution_id;

create or replace view noah_data.website_visits as
select v.created_at as at, v.path, v.source, v.campaign, v.country, v.device, md5(v.visitor::text) as visitor from app_private.website_visits v;

create or replace view noah_data.tutorials as
select t.id, t.title, t.course_code, t.resource_type::text as type, coalesce(t.publisher_name, a.display_name) as tutor, a.user_id as tutor_id, s.name as school, round(coalesce(t.price_kobo, 0) / 100.0, 2) as price_naira, t.status::text as status, t.created_at, t.deleted_at is not null as removed,
  (select count(*)::int from app_private.tutorial_resource_views w where w.resource_id = t.id) as views, (select count(*)::int from app_private.tutorial_resource_likes w where w.resource_id = t.id) as likes
from public.tutorial_resources t left join public.agent_profiles a on a.id = t.tutor_profile_id left join public.universities s on s.id = t.university_id;

create or replace view noah_data.staff_actions as
select e.occurred_at as at, p.display_name as person, e.actor_user_id as person_id, e.action, e.target_type as target, e.target_id, s.name as school, e.outcome, e.metadata->>'reason' as reason
from app_private.audit_events e left join public.profiles p on p.user_id = e.actor_user_id left join public.universities s on s.id = e.university_id
where exists (select 1 from app_private.staff_access a where a.user_id = e.actor_user_id) or exists (select 1 from public.operator_roles o where o.user_id = e.actor_user_id);

create or replace view noah_data.content_checks as
select c.created_at as found_at, c.kind::text as kind, c.title, c.label::text as problem, c.severity::text as severity, c.state::text as state, c.reason, p.display_name as author, c.author_id, s.name as school, c.decided_at
from app_private.content_reviews c left join public.profiles p on p.user_id = c.author_id left join public.universities s on s.id = c.institution_id;

create or replace view noah_data.kira_strikes as
select k.created_at as at, k.user_id as person_id, p.display_name as person, s.name as school, k.kind, k.excerpt, k.cleared_at is not null as cleared
from app_private.kira_strikes k left join public.profiles p on p.user_id = k.user_id left join public.universities s on s.id = k.institution_id;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'noah_reader') then
    create role noah_reader nologin;
  end if;
  execute format('grant noah_reader to %I with set true, inherit false', current_user);
end $$;
revoke all on schema noah_data from public;
grant usage on schema noah_data to noah_reader;
grant select on all tables in schema noah_data to noah_reader;
