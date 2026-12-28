-- Noah, the operations assistant. He reads through the same permissions as the
-- person asking, and every change he prepares waits for a staff member to confirm.
create table if not exists app_private.noah_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default true,
  slack_team_id text, slack_team_name text, slack_bot_user_id text, slack_channel_id text, slack_channel_name text,
  slack_token_cipher text, slack_signing_cipher text,
  -- An optional private model server with an OpenAI-compatible address, such as Ollama.
  model_url text check (model_url is null or model_url ~ '^https://'), model_name text, model_key_cipher text,
  slack_alerts text[] not null default array['PAYMENT','SUBSCRIPTION','SIGNUP','REPORT','CONTENT','APPLICATION','SUPPORT','PAYOUT','SYSTEM','DIGEST'],
  alerts_since timestamptz not null default now(),
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into app_private.noah_settings(singleton) values (true) on conflict do nothing;

create table if not exists app_private.noah_slack_people (
  team_id text not null, slack_user_id text not null,
  user_id uuid not null references public.users(id) on delete cascade,
  linked_at timestamptz not null default now(),
  primary key (team_id, slack_user_id), unique (team_id, user_id)
);
create table if not exists app_private.noah_link_codes (
  user_id uuid primary key references public.users(id) on delete cascade,
  code_hash text not null, expires_at timestamptz not null, attempts integer not null default 0
);
create table if not exists app_private.noah_slack_events (event_id text primary key, received_at timestamptz not null default now());

create table if not exists app_private.noah_threads (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.users(id) on delete cascade,
  channel text not null check (channel in ('ADMIN','SLACK')),
  slack_key text unique,
  title text not null default 'New chat' check (char_length(title) between 1 and 120),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists noah_threads_owner_idx on app_private.noah_threads(owner, updated_at desc);
create table if not exists app_private.noah_messages (
  id bigint generated always as identity primary key,
  thread_id uuid not null references app_private.noah_threads(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null check (char_length(content) <= 12000),
  data jsonb not null default '{}' check (octet_length(data::text) <= 60000),
  created_at timestamptz not null default now()
);
create index if not exists noah_messages_thread_idx on app_private.noah_messages(thread_id, id desc);

create table if not exists app_private.noah_actions (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid references app_private.noah_threads(id) on delete set null,
  requested_by uuid not null references public.users(id) on delete cascade,
  kind text not null check (char_length(kind) between 3 and 40),
  title text not null check (char_length(title) between 1 and 200),
  preview jsonb not null check (octet_length(preview::text) <= 60000),
  payload jsonb not null check (octet_length(payload::text) <= 60000),
  status text not null default 'PENDING' check (status in ('PENDING','RUNNING','DONE','FAILED','CANCELLED')),
  result jsonb, error text check (char_length(error) <= 600),
  decided_by uuid references public.users(id) on delete set null, decided_at timestamptz,
  slack_channel text, slack_ts text,
  created_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '6 hours'
);
create index if not exists noah_actions_recent_idx on app_private.noah_actions(created_at desc);

create table if not exists app_private.noah_alerts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('PAYMENT','SUBSCRIPTION','SIGNUP','REPORT','CONTENT','APPLICATION','SUPPORT','PAYOUT','SYSTEM','DIGEST')),
  institution_id uuid references public.universities(id),
  title text not null check (char_length(title) between 1 and 200),
  body text not null default '' check (char_length(body) <= 1500),
  path text, data jsonb not null default '{}',
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  slack_state text not null default 'WAITING' check (slack_state in ('WAITING','SENT','SKIPPED','FAILED'))
);
create index if not exists noah_alerts_recent_idx on app_private.noah_alerts(created_at desc);
create index if not exists noah_alerts_waiting_idx on app_private.noah_alerts(id) where slack_state = 'WAITING';
create table if not exists app_private.noah_alert_reads (user_id uuid primary key references public.users(id) on delete cascade, read_to bigint not null default 0);
create table if not exists app_private.noah_usage (day date primary key, requests integer not null default 0, neurons numeric not null default 0);

/* Every paid sale, whatever was bought. "service" is what the platform keeps, "delivery" goes to riders. */
create or replace view app_private.paid_sales as
  select 'STORE'::text kind, s.created_at paid_at, s.university_id institution_id, o.buyer_user_id buyer_id, a.user_id seller_id,
    (s.amount_kobo)::bigint gross_kobo,
    coalesce((select sum(case when l.direction = 'CREDIT' then l.amount_kobo else -l.amount_kobo end) from public.ledger_transactions t join public.ledger_lines l on l.transaction_id = t.id join public.ledger_accounts la on la.id = l.account_id
      where t.reference_type = 'STORE_ORDER' and t.reference_id = s.order_id::text and la.account_code = 'PLATFORM_COMMISSION'), 0)::bigint service_kobo,
    coalesce(s.digital_fare_kobo, 0)::bigint delivery_kobo, s.order_id::text reference,
    coalesce((select string_agg(p.name, ', ') from public.order_items i join public.vendor_products p on p.id = i.product_id where i.order_id = o.id), 'Store order') item
  from app_private.commerce_settlements s join public.orders o on o.id = s.order_id left join public.agent_profiles a on a.id = o.vendor_profile_id
  union all
  select 'COLLECTION', r.paid_at, c.institution_id, o.payer, r.beneficiary, (r.credit_payable_kobo + coalesce(r.credit_service_fee_kobo, 0))::bigint, coalesce(r.credit_service_fee_kobo, 0)::bigint, 0, r.reference, c.title
  from app_private.contribution_receipts r join app_private.collections c on c.id = r.collection_id join app_private.contribution_orders o on o.reference = r.reference
  union all
  select 'WRITING_REPORT', r.paid_at, o.institution_id, o.user_id, null, o.amount_kobo::bigint, o.amount_kobo::bigint, 0, r.reference, 'Writing report'
  from app_private.report_receipts r join app_private.report_orders o on o.reference = r.reference
  union all
  select 'KIRA', b.recorded_at, k.university_id, b.user_id, null, k.amount_kobo::bigint, k.amount_kobo::bigint, 0, b.provider_reference, 'Kira ' || initcap(lower(coalesce(b.tier, 'plan')))
  from app_private.kira_billing_periods b join app_private.kira_checkouts k on k.id = b.checkout_id
  union all
  select 'MATERIAL', p.paid_at, p.university_id, p.student_user_id, p.tutor_user_id, p.amount_kobo::bigint, greatest(p.amount_kobo - coalesce(p.seller_net_kobo, p.amount_kobo), 0)::bigint, 0, p.provider_reference, p.title
  from app_private.tutorial_material_purchases p where p.paid_at is not null
  union all
  select 'TUTORIAL', s.settled_at, b.university_id, b.student_user_id, x.tutor_user_id, b.amount_kobo::bigint, greatest(b.amount_kobo - coalesce(x.seller_net_kobo, b.amount_kobo), 0)::bigint, 0, s.provider_reference, l.title
  from app_private.tutorial_settlements s join public.tutorial_bookings b on b.id = s.booking_id join public.tutorial_listings l on l.id = b.listing_id left join app_private.tutorial_booking_prices x on x.booking_id = b.id;

/* Turns new records into alerts. Safe to run every minute: each record has one key. */
create or replace function app_private.collect_noah_alerts() returns integer
language sql set search_path = pg_catalog, public, app_private as $$
  with opts as (select greatest(alerts_since, now() - interval '2 days') since from app_private.noah_settings),
  naira as (select 1),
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
    select 'SYSTEM', null, 'A background job keeps failing: ' || j.job, coalesce(j.last_error, 'No detail recorded.'), '/admin/controls/system', jsonb_build_object('job', j.job, 'failures', j.failures), 'job:' || j.job || ':' || to_char(now() at time zone 'Africa/Lagos', 'YYYY-MM-DD'), now()
    from app_private.job_health j where j.failures >= 5
  ), saved as (
    insert into app_private.noah_alerts(kind, institution_id, title, body, path, data, dedupe_key, created_at)
    select kind, institution_id, left(title, 200), left(body, 1500), path, data, dedupe_key, at from found order by at
    on conflict (dedupe_key) do nothing returning 1
  ) select count(*)::int from saved;
$$;
