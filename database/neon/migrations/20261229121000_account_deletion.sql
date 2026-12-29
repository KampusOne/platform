-- People can delete their account from the app. The public side goes at once. One locked record stays for a
-- limited time, for fraud, disputes and the law, and only the owner of the platform can open it.
create table if not exists app_private.deleted_accounts (
  user_id uuid primary key references public.users(id) on delete cascade,
  email text not null,
  name text,
  username text,
  school_id uuid references public.universities(id) on delete set null,
  joined_at timestamptz,
  deleted_at timestamptz not null default now(),
  deleted_by text not null check (deleted_by in ('SELF', 'STAFF')),
  reason text not null default '' check (char_length(reason) <= 1000),
  record jsonb not null,
  keep_until timestamptz not null,
  opened_at timestamptz,
  opened_by uuid references public.users(id) on delete set null
);
create index if not exists deleted_accounts_time on app_private.deleted_accounts(deleted_at desc);
create index if not exists deleted_accounts_keep on app_private.deleted_accounts(keep_until);
alter table app_private.deleted_accounts enable row level security;
revoke all on app_private.deleted_accounts from public;

alter table app_private.profile_change_codes drop constraint if exists profile_change_codes_purpose_check;
alter table app_private.profile_change_codes add constraint profile_change_codes_purpose_check check (purpose in ('ACADEMIC', 'IDENTITY', 'DELETION'));

-- When the stored bytes of a deleted file were removed.
alter table public.media_objects add column if not exists purged_at timestamptz;
create index if not exists media_objects_to_purge on public.media_objects(deleted_at) where deleted_at is not null and purged_at is null;

create or replace function app_private.delete_account(p_user uuid, p_by text, p_reason text default '', p_months integer default 24) returns text language plpgsql
set search_path = pg_catalog, public, app_private as $$
declare
  person record;
  held numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('delete-account:' || p_user::text, 0));
  select u.id, u.email, u.created_at at time zone 'UTC' joined, p.display_name, p.username, p.university_id into person from public.users u left join public.profiles p on p.user_id = u.id where u.id = p_user and u.deleted_at is null for update of u;
  if not found then return 'GONE'; end if;
  if exists (select 1 from public.operator_roles r where r.user_id = p_user and r.role = 'PLATFORM_ADMIN' and (r.expires_at is null or r.expires_at > now())) then return 'OWNER'; end if;
  select coalesce(sum(case when l.direction::text = 'CREDIT' then l.amount_kobo else -l.amount_kobo end), 0) into held from public.ledger_accounts a join public.ledger_lines l on l.account_id = a.id where a.owner_user_id = p_user and a.account_type::text = 'LIABILITY';
  if held > 0 then return 'BALANCE'; end if;
  if exists (select 1 from public.payout_requests r where r.requested_by_user_id = p_user and r.status in ('REQUESTED', 'IN_REVIEW', 'APPROVED', 'PROCESSING', 'OTP_REQUIRED', 'REQUIRES_REVIEW')) then return 'PAYOUT'; end if;
  if exists (select 1 from public.orders o left join public.agent_profiles a on a.id = o.vendor_profile_id where (o.buyer_user_id = p_user or a.user_id = p_user) and o.status in ('PAID', 'ACCEPTED', 'READY', 'IN_DELIVERY', 'DISPUTED')) then return 'ORDER'; end if;

  insert into app_private.deleted_accounts(user_id, email, name, username, school_id, joined_at, deleted_by, reason, keep_until, record)
  select p_user, person.email, person.display_name, person.username, person.university_id, person.joined, p_by, left(coalesce(p_reason, ''), 1000), now() + make_interval(months => greatest(1, least(p_months, 84))), jsonb_build_object(
    'profile', (select jsonb_build_object('name', p.display_name, 'firstName', p.first_name, 'lastName', p.last_name, 'username', p.username, 'school', s.name, 'faculty', f.name, 'department', d.name, 'level', p.current_level, 'matric', p.matriculation_number, 'birthDate', p.settings->>'birthDate', 'biography', p.biography, 'verification', p.verification_status, 'verifiedBadge', p.public_badge_verified)
      from public.profiles p left join public.universities s on s.id = p.university_id left join public.faculties f on f.id = p.faculty_id left join public.departments d on d.id = p.department_id where p.user_id = p_user),
    'posts', (select coalesce(jsonb_agg(jsonb_build_object('at', x.created_at, 'title', x.title, 'text', left(x.body, 2000), 'status', x.status) order by x.created_at desc), '[]') from (select * from public.feed_posts where author_user_id = p_user order by created_at desc limit 500) x),
    'comments', (select coalesce(jsonb_agg(jsonb_build_object('at', x.created_at, 'text', left(x.body, 600)) order by x.created_at desc), '[]') from (select * from public.feed_comments where author_user_id = p_user order by created_at desc limit 500) x),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('at', x.paid_at, 'kind', x.kind, 'item', x.item, 'kobo', x.gross_kobo, 'bought', x.buyer_id = p_user, 'reference', x.reference) order by x.paid_at desc), '[]') from (select * from app_private.paid_sales where buyer_id = p_user or seller_id = p_user order by paid_at desc limit 500) x),
    'orders', (select coalesce(jsonb_agg(jsonb_build_object('at', o.created_at, 'status', o.status, 'kobo', o.total_kobo, 'bought', o.buyer_user_id = p_user, 'id', o.id) order by o.created_at desc), '[]') from (select o.* from public.orders o left join public.agent_profiles a on a.id = o.vendor_profile_id where o.buyer_user_id = p_user or a.user_id = p_user order by o.created_at desc limit 500) o),
    'payouts', (select coalesce(jsonb_agg(jsonb_build_object('at', r.requested_at, 'status', r.status, 'kobo', r.amount_kobo) order by r.requested_at desc), '[]') from public.payout_requests r where r.requested_by_user_id = p_user),
    'selling', (select coalesce(jsonb_agg(jsonb_build_object('type', a.agent_type, 'name', a.display_name, 'status', a.status, 'since', a.created_at)), '[]') from public.agent_profiles a where a.user_id = p_user),
    'support', (select coalesce(jsonb_agg(jsonb_build_object('at', r.created_at, 'category', r.category, 'subject', r.subject, 'status', r.status, 'messages', (select coalesce(jsonb_agg(jsonb_build_object('at', m.created_at, 'from', m.author_role, 'text', left(m.body, 1500)) order by m.position), '[]') from public.support_request_messages m where m.request_id = r.id)) order by r.created_at desc), '[]') from (select * from public.support_requests where user_id = p_user order by created_at desc limit 100) r),
    'restrictions', (select coalesce(jsonb_agg(jsonb_build_object('at', r.starts_at, 'kind', r.kind, 'reason', r.reason, 'until', r.ends_at, 'lifted', r.revoked_at) order by r.starts_at desc), '[]') from public.account_restrictions r where r.user_id = p_user),
    'warnings', (select coalesce(jsonb_agg(jsonb_build_object('at', k.created_at, 'kind', k.kind, 'text', k.excerpt) order by k.created_at desc), '[]') from app_private.kira_strikes k where k.user_id = p_user),
    'reports', (select coalesce(jsonb_agg(jsonb_build_object('at', r.created_at, 'reason', r.reason, 'post', f.title) order by r.created_at desc), '[]') from public.feed_reports r join public.feed_posts f on f.id = r.post_id where f.author_user_id = p_user),
    'use', (select coalesce(jsonb_agg(jsonb_build_object('month', x.month, 'minutes', x.minutes) order by x.month desc), '[]') from (select to_char(started_at, 'YYYY-MM') as month, (sum(seconds) / 60)::int as minutes from app_private.foreground_usage_samples where user_id = p_user group by 1) x),
    'signIns', (select coalesce(jsonb_agg(jsonb_build_object('at', x.created_at, 'device', x.device_label, 'address', x.ip_address) order by x.created_at desc), '[]') from (select distinct on (family_id) created_at, device_label, ip_address::text as ip_address from public.refresh_tokens where user_id = p_user order by family_id, created_at limit 60) x));

  -- The public side.
  update public.feed_posts set status = 'ARCHIVED', updated_at = now() where author_user_id = p_user and status <> 'ARCHIVED';
  update public.feed_comments set deleted_at = coalesce(deleted_at, now()) where author_user_id = p_user;
  update app_private.stories set deleted_at = coalesce(deleted_at, now()) where author_id = p_user;
  update app_private.campus_events set removed_at = coalesce(removed_at, now()) where owner = p_user;
  update public.vendor_products v set status = 'ARCHIVED', updated_at = now() from public.agent_profiles a where a.id = v.vendor_profile_id and a.user_id = p_user and v.status <> 'ARCHIVED';
  update public.vendor_storefronts f set status = 'SUSPENDED', updated_at = now() from public.agent_profiles a where a.id = f.vendor_profile_id and a.user_id = p_user;
  update public.agent_profiles set status = 'PAUSED', updated_at = now() where user_id = p_user and status = 'ACTIVE';
  delete from public.feed_likes where user_id = p_user;
  delete from public.profile_follows where follower_id = p_user or followed_id = p_user;
  delete from app_private.circle_members m where m.user_id = p_user and not exists (select 1 from app_private.circles g where g.id = m.circle_id and g.owner = p_user);
  -- What was only theirs.
  delete from public.student_alarms where user_id = p_user;
  delete from public.timetable_entries where user_id = p_user;
  delete from public.student_calendar_events where user_id = p_user;
  delete from app_private.student_grade_plans where user_id = p_user;
  delete from app_private.kira_memories where user_id = p_user;
  update app_private.push_devices set active = false, token = 'deleted:' || id::text, native_token = null, updated_at = now() where user_id = p_user;
  delete from public.in_app_notifications where user_id = p_user;
  update app_private.ai_study_sessions set prompt = '', result = '{"deleted":true,"version":3}'::jsonb where user_id = p_user;
  update app_private.ai_requests set result = '{"deleted":true,"version":3}'::jsonb where user_id = p_user and status <> 'PROCESSING';
  update public.media_objects set deleted_at = coalesce(deleted_at, now()) where owner_user_id = p_user and kind in ('avatar', 'cover', 'post', 'product');
  -- Their name, and every way back in.
  update public.refresh_tokens set revoked_at = coalesce(revoked_at, now()) where user_id = p_user;
  update public.profiles set display_name = 'Deleted account', first_name = null, last_name = null, username = 'deleted_' || left(md5(p_user::text), 16), biography = null, profile_image_url = null, cover_image_url = null, matriculation_number = null, current_level = null,
    settings = '{}'::jsonb, public_badge_verified = false, deleted_at = coalesce(deleted_at, now()), updated_at = now() where user_id = p_user;
  delete from app_private.staff_access where user_id = p_user;
  delete from public.operator_roles where user_id = p_user;
  update public.users set email = 'deleted+' || p_user::text || '@deleted.invalid', password_hash = 'deleted', status = 'DEACTIVATED', email_verified_at = null, supabase_user_id = null, deleted_at = now() at time zone 'UTC', updated_at = now() where id = p_user;
  return 'DELETED';
end;
$$;
