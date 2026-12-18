-- KampusOne admin V2: official university calendars, threaded support and milestone history.
-- Additive and re-runnable. No existing row is deleted; personal student calendars are untouched.
begin;

-- ---------------------------------------------------------------------------
-- 1. Official university calendars
-- The calendar belongs to the university. Drafts are private staff work; only a
-- confirmed publication creates a version that students of that university read.
-- ---------------------------------------------------------------------------
create table if not exists app_private.official_calendar_drafts (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.universities(id),
  title text not null check (char_length(title) between 3 and 160),
  academic_session text not null default '' check (char_length(academic_session) <= 40),
  source_object_key text check (source_object_key is null or source_object_key ~ '^official-calendars/[0-9a-f-]{36}/[0-9a-f-]{36}$'),
  source_file_name text not null default '' check (char_length(source_file_name) <= 200),
  source_content_type text not null default '' check (source_content_type in ('', 'application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  source_sha256 text check (source_sha256 is null or source_sha256 ~ '^[a-f0-9]{64}$'),
  extraction_provider text not null check (extraction_provider in ('PDF_TEXT', 'FIXTURE', 'MANUAL', 'UNAVAILABLE')),
  extraction_note text not null default '' check (char_length(extraction_note) <= 500),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 300),
  status text not null default 'DRAFT' check (status in ('DRAFT', 'PUBLISHED', 'DISCARDED')),
  revision integer not null default 1 check (revision > 0),
  published_version_id uuid,
  created_by uuid not null references public.users(id),
  updated_by uuid not null references public.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists official_calendar_drafts_queue on app_private.official_calendar_drafts(institution_id, status, updated_at desc);

create table if not exists public.official_calendar_versions (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.universities(id),
  version_number integer not null check (version_number > 0),
  title text not null check (char_length(title) between 3 and 160),
  academic_session text not null default '',
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  draft_id uuid references app_private.official_calendar_drafts(id),
  restored_from_version_id uuid references public.official_calendar_versions(id),
  publish_note text not null default '' check (char_length(publish_note) <= 500),
  published_by uuid not null references public.users(id),
  published_at timestamptz not null default now(),
  superseded_at timestamptz,
  superseded_by uuid references public.official_calendar_versions(id),
  unique (institution_id, version_number)
);
-- Exactly one current publication per university; earlier versions are retained.
create unique index if not exists official_calendar_current on public.official_calendar_versions(institution_id) where superseded_at is null;
alter table public.official_calendar_versions enable row level security;

create or replace function app_private.official_calendar_blocking_rows(p_items jsonb)
returns integer language sql immutable as $$
  select count(*)::int from jsonb_array_elements(p_items) item
  where coalesce((item->>'excluded')::boolean, false) = false
    and (
      coalesce(btrim(item->>'title'), '') = ''
      or coalesce(item->>'startsOn', '') !~ '^\d{4}-\d{2}-\d{2}$'
      or coalesce(item->>'endsOn', '') !~ '^\d{4}-\d{2}-\d{2}$'
      or (item->>'endsOn') < (item->>'startsOn')
      or (jsonb_array_length(coalesce(item->'flags', '[]'::jsonb)) > 0 and coalesce((item->>'reviewed')::boolean, false) = false)
    )
$$;

create or replace function app_private.official_calendar_items_for_publication(p_items jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'key', item->>'key',
      'title', btrim(item->>'title'),
      'startsOn', (item->>'startsOn')::date::text,
      'endsOn', (item->>'endsOn')::date::text,
      'semester', coalesce(btrim(item->>'semester'), ''),
      'category', coalesce(item->>'category', 'OTHER')
    ) order by item->>'startsOn', item->>'title'), '[]'::jsonb)
  from jsonb_array_elements(p_items) item
  where coalesce((item->>'excluded')::boolean, false) = false
$$;

-- Publication is explicit, revision-checked, atomic and audited. It never writes
-- public.student_calendar_events or any other personal schedule.
create or replace function app_private.publish_official_calendar(
  p_actor uuid, p_draft uuid, p_expected_revision integer, p_note text default ''
) returns table(version_id uuid, version_number integer, institution_id uuid)
language plpgsql as $$
declare
  draft app_private.official_calendar_drafts%rowtype;
  current_version public.official_calendar_versions%rowtype;
  next_number integer;
  created_id uuid;
  published jsonb;
begin
  select * into draft from app_private.official_calendar_drafts d where d.id = p_draft for update;
  if not found then raise exception 'CALENDAR_DRAFT_NOT_FOUND'; end if;
  if draft.status <> 'DRAFT' or draft.revision <> p_expected_revision then raise exception 'CALENDAR_DRAFT_CONFLICT'; end if;
  if app_private.official_calendar_blocking_rows(draft.items) > 0 then raise exception 'CALENDAR_DRAFT_INCOMPLETE'; end if;
  published := app_private.official_calendar_items_for_publication(draft.items);
  if jsonb_array_length(published) = 0 then raise exception 'CALENDAR_DRAFT_INCOMPLETE'; end if;
  perform pg_advisory_xact_lock(hashtextextended('official-calendar:' || draft.institution_id::text, 0));
  select * into current_version from public.official_calendar_versions v
    where v.institution_id = draft.institution_id and v.superseded_at is null for update;
  select coalesce(max(v.version_number), 0) + 1 into next_number from public.official_calendar_versions v where v.institution_id = draft.institution_id;
  if current_version.id is not null then
    update public.official_calendar_versions set superseded_at = now() where id = current_version.id;
  end if;
  insert into public.official_calendar_versions(institution_id, version_number, title, academic_session, items, draft_id, publish_note, published_by)
    values (draft.institution_id, next_number, draft.title, draft.academic_session, published, draft.id, left(coalesce(p_note, ''), 500), p_actor)
    returning id into created_id;
  if current_version.id is not null then
    update public.official_calendar_versions set superseded_by = created_id where id = current_version.id;
  end if;
  update app_private.official_calendar_drafts
    set status = 'PUBLISHED', published_version_id = created_id, revision = revision + 1, updated_by = p_actor, updated_at = now()
    where id = draft.id;
  insert into app_private.audit_events(actor_user_id, university_id, action, target_type, target_id, outcome, metadata)
    values (p_actor, draft.institution_id, 'calendar.official.published', 'official_calendar_version', created_id::text, 'succeeded',
      jsonb_build_object('draftId', draft.id, 'versionNumber', next_number, 'rows', jsonb_array_length(published), 'supersededVersionId', current_version.id));
  return query select created_id, next_number, draft.institution_id;
end;
$$;

-- A bad publication is corrected by republishing an earlier version as a new one.
create or replace function app_private.restore_official_calendar_version(
  p_actor uuid, p_version uuid, p_note text
) returns table(version_id uuid, version_number integer, institution_id uuid)
language plpgsql as $$
declare
  source public.official_calendar_versions%rowtype;
  current_version public.official_calendar_versions%rowtype;
  next_number integer;
  created_id uuid;
begin
  if char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'CALENDAR_RESTORE_REASON_REQUIRED'; end if;
  select * into source from public.official_calendar_versions v where v.id = p_version;
  if not found then raise exception 'CALENDAR_VERSION_NOT_FOUND'; end if;
  perform pg_advisory_xact_lock(hashtextextended('official-calendar:' || source.institution_id::text, 0));
  select * into current_version from public.official_calendar_versions v
    where v.institution_id = source.institution_id and v.superseded_at is null for update;
  if current_version.id = source.id then raise exception 'CALENDAR_VERSION_ALREADY_CURRENT'; end if;
  select coalesce(max(v.version_number), 0) + 1 into next_number from public.official_calendar_versions v where v.institution_id = source.institution_id;
  if current_version.id is not null then
    update public.official_calendar_versions set superseded_at = now() where id = current_version.id;
  end if;
  insert into public.official_calendar_versions(institution_id, version_number, title, academic_session, items, draft_id, restored_from_version_id, publish_note, published_by)
    values (source.institution_id, next_number, source.title, source.academic_session, source.items, source.draft_id, source.id, left(p_note, 500), p_actor)
    returning id into created_id;
  if current_version.id is not null then
    update public.official_calendar_versions set superseded_by = created_id where id = current_version.id;
  end if;
  insert into app_private.audit_events(actor_user_id, university_id, action, target_type, target_id, outcome, metadata)
    values (p_actor, source.institution_id, 'calendar.official.restored', 'official_calendar_version', created_id::text, 'succeeded',
      jsonb_build_object('restoredFromVersionId', source.id, 'restoredFromVersionNumber', source.version_number, 'versionNumber', next_number, 'reason', left(p_note, 500)));
  return query select created_id, next_number, source.institution_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Support: extend the existing support_requests foundation with an ordered
-- conversation. A ticket keeps one ID for its whole life, including human takeover.
-- ---------------------------------------------------------------------------
alter table public.support_requests
  add column if not exists client_request_id uuid,
  add column if not exists assigned_to uuid references public.users(id),
  add column if not exists assigned_at timestamptz,
  add column if not exists handler text not null default 'HUMAN',
  add column if not exists awaiting text not null default 'STAFF',
  add column if not exists last_message_at timestamptz,
  add column if not exists first_staff_reply_at timestamptz,
  add column if not exists resolved_at timestamptz;
alter table public.support_requests drop constraint if exists support_requests_status_check;
alter table public.support_requests add constraint support_requests_status_check check (status in ('OPEN', 'IN_REVIEW', 'WAITING_ON_STUDENT', 'RESOLVED'));
alter table public.support_requests drop constraint if exists support_requests_handler_check;
alter table public.support_requests add constraint support_requests_handler_check check (handler in ('AUTOMATED', 'HUMAN'));
alter table public.support_requests drop constraint if exists support_requests_awaiting_check;
alter table public.support_requests add constraint support_requests_awaiting_check check (awaiting in ('STAFF', 'STUDENT', 'NONE'));
create unique index if not exists support_requests_client_request on public.support_requests(user_id, client_request_id) where client_request_id is not null;
create index if not exists support_requests_queue on public.support_requests(institution_id, awaiting, last_message_at);
create index if not exists support_requests_assignee on public.support_requests(assigned_to, status) where assigned_to is not null;

create table if not exists public.support_request_messages (
  id uuid primary key default gen_random_uuid(),
  position bigint generated always as identity unique,
  request_id uuid not null references public.support_requests(id),
  institution_id uuid references public.universities(id),
  author_user_id uuid references public.users(id),
  author_role text not null check (author_role in ('STUDENT', 'STAFF', 'AUTOMATED', 'SYSTEM')),
  body text not null check (char_length(body) between 1 and 4000),
  client_request_id uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (request_id, client_request_id)
);
create index if not exists support_request_messages_thread on public.support_request_messages(request_id, position);
alter table public.support_request_messages enable row level security;

-- Backfill: each existing request gets its opening message and, where present,
-- its single legacy reply. Deterministic keys make the backfill re-runnable.
insert into public.support_request_messages(request_id, institution_id, author_user_id, author_role, body, client_request_id, created_at)
select s.id, s.institution_id, s.user_id, 'STUDENT', s.body, md5(s.id::text || ':opening')::uuid, s.created_at
from public.support_requests s
on conflict (request_id, client_request_id) do nothing;
insert into public.support_request_messages(request_id, institution_id, author_user_id, author_role, body, client_request_id, created_at)
select s.id, s.institution_id, null, 'STAFF', s.reply, md5(s.id::text || ':legacy-reply')::uuid, greatest(s.updated_at, s.created_at)
from public.support_requests s where coalesce(btrim(s.reply), '') <> ''
on conflict (request_id, client_request_id) do nothing;
update public.support_requests s set
  last_message_at = coalesce(s.last_message_at, greatest(s.updated_at, s.created_at)),
  first_staff_reply_at = case when coalesce(btrim(s.reply), '') <> '' then coalesce(s.first_staff_reply_at, s.updated_at) else s.first_staff_reply_at end,
  awaiting = case when s.status = 'RESOLVED' then 'NONE' when coalesce(btrim(s.reply), '') <> '' then 'STUDENT' else 'STAFF' end,
  resolved_at = case when s.status = 'RESOLVED' then coalesce(s.resolved_at, s.updated_at) else s.resolved_at end
where s.last_message_at is null;

-- Opening a ticket is idempotent per student request ID: a retried submit returns the same ticket.
create or replace function app_private.support_open_request(
  p_user uuid, p_institution uuid, p_category text, p_subject text, p_body text, p_client_request uuid
) returns table(id uuid, status text, created boolean)
language plpgsql as $$
declare
  existing public.support_requests%rowtype;
  created_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('support-open:' || p_user::text || ':' || p_client_request::text, 0));
  select * into existing from public.support_requests s where s.user_id = p_user and s.client_request_id = p_client_request;
  if found then return query select existing.id, existing.status, false; return; end if;
  insert into public.support_requests(user_id, institution_id, category, subject, body, client_request_id, awaiting, last_message_at)
    values (p_user, p_institution, p_category, p_subject, p_body, p_client_request, 'STAFF', now())
    returning support_requests.id into created_id;
  insert into public.support_request_messages(request_id, institution_id, author_user_id, author_role, body, client_request_id)
    values (created_id, p_institution, p_user, 'STUDENT', p_body, p_client_request);
  return query select created_id, 'OPEN'::text, true;
end;
$$;

-- One message per (ticket, client request ID). A retried reply returns the original
-- message and repeats no side effect: no second message, notification or status change.
create or replace function app_private.support_post_message(
  p_request uuid, p_actor uuid, p_role text, p_body text, p_client_request uuid, p_status text default null
) returns table(message_id uuid, created boolean, status text)
language plpgsql as $$
declare
  ticket public.support_requests%rowtype;
  inserted_id uuid;
  next_status text;
begin
  if p_role not in ('STUDENT', 'STAFF') then raise exception 'SUPPORT_ROLE_INVALID'; end if;
  if p_status is not null and p_status not in ('OPEN', 'IN_REVIEW', 'WAITING_ON_STUDENT', 'RESOLVED') then raise exception 'SUPPORT_STATUS_INVALID'; end if;
  select * into ticket from public.support_requests s where s.id = p_request for update;
  if not found then raise exception 'SUPPORT_REQUEST_NOT_FOUND'; end if;
  if p_role = 'STUDENT' and ticket.user_id <> p_actor then raise exception 'SUPPORT_REQUEST_NOT_FOUND'; end if;
  select m.id into inserted_id from public.support_request_messages m where m.request_id = p_request and m.client_request_id = p_client_request;
  if found then return query select inserted_id, false, ticket.status; return; end if;
  insert into public.support_request_messages(request_id, institution_id, author_user_id, author_role, body, client_request_id)
    values (p_request, ticket.institution_id, p_actor, p_role, p_body, p_client_request)
    returning id into inserted_id;
  if p_role = 'STAFF' then
    next_status := coalesce(p_status, 'WAITING_ON_STUDENT');
    update public.support_requests s set
      reply = p_body, status = next_status, handler = 'HUMAN',
      awaiting = case when next_status = 'RESOLVED' then 'NONE' when next_status = 'IN_REVIEW' then 'STAFF' else 'STUDENT' end,
      assigned_to = coalesce(s.assigned_to, p_actor), assigned_at = coalesce(s.assigned_at, now()),
      first_staff_reply_at = coalesce(s.first_staff_reply_at, now()),
      resolved_at = case when next_status = 'RESOLVED' then now() else null end,
      last_message_at = now(), updated_at = now()
    where s.id = p_request;
    insert into public.in_app_notifications(user_id, institution_id, title, body, path, dedupe_key, actor_user_id)
      values (ticket.user_id, ticket.institution_id, 'Support replied', left(p_body, 240), '/support?request=' || p_request::text, 'support-reply:' || inserted_id::text, null)
      on conflict (dedupe_key) do nothing;
  else
    next_status := case when ticket.status in ('RESOLVED', 'WAITING_ON_STUDENT') then 'OPEN' else ticket.status end;
    update public.support_requests s set status = next_status, awaiting = 'STAFF', resolved_at = null, last_message_at = now(), updated_at = now()
    where s.id = p_request;
  end if;
  return query select inserted_id, true, next_status;
end;
$$;

-- Staff who may hold a ticket: an active account with support management for the
-- ticket's campus. Mirrors adminAccess(): a staff_access row (when present) is
-- authoritative; otherwise legacy PLATFORM_ADMIN (global, or its campus) and
-- campus SUPPORT roles. Tickets without a campus go only to all-campus staff.
create or replace function app_private.support_staff_for_institution(p_institution uuid)
returns table(user_id uuid, email text)
language sql stable as $$
  select u.id, u.email::text from public.users u
  where u.deleted_at is null and u.status::text = 'ACTIVE' and (
    exists (
      select 1 from app_private.staff_access a
      where a.user_id = u.id and a.status = 'ACTIVE' and 'support.manage' = any(a.permissions)
        and (a.all_universities or (p_institution is not null and p_institution = any(a.university_ids))))
    or (
      not exists (select 1 from app_private.staff_access a where a.user_id = u.id)
      and exists (
        select 1 from public.operator_roles r
        where r.user_id = u.id and (r.expires_at is null or r.expires_at > now())
          and ((r.role = 'PLATFORM_ADMIN' and (r.university_id is null or r.university_id = p_institution))
            or (r.role = 'SUPPORT' and p_institution is not null and r.university_id = p_institution)))))
  order by u.email
$$;

-- Assignment and human takeover keep the same ticket and history. Takeover adds one
-- visible system note; repeating it is a no-op.
create or replace function app_private.support_assign(
  p_request uuid, p_actor uuid, p_assignee uuid, p_takeover boolean default false
) returns table(changed boolean, assigned_to uuid, handler text)
language plpgsql as $$
declare
  ticket public.support_requests%rowtype;
begin
  select * into ticket from public.support_requests s where s.id = p_request for update;
  if not found then raise exception 'SUPPORT_REQUEST_NOT_FOUND'; end if;
  -- Enforced here as well as in the Worker: only staff with support access to this campus.
  if p_assignee is not null and not exists (
    select 1 from app_private.support_staff_for_institution(ticket.institution_id) staff where staff.user_id = p_assignee
  ) then raise exception 'SUPPORT_ASSIGNEE_NOT_ELIGIBLE'; end if;
  if ticket.assigned_to is not distinct from p_assignee and (not p_takeover or ticket.handler = 'HUMAN') then
    return query select false, ticket.assigned_to, ticket.handler; return;
  end if;
  update public.support_requests s set
    assigned_to = p_assignee, assigned_at = case when p_assignee is null then null else now() end,
    handler = case when p_takeover then 'HUMAN' else s.handler end,
    status = case when s.status = 'OPEN' and p_assignee is not null then 'IN_REVIEW' else s.status end,
    updated_at = now()
  where s.id = p_request;
  if p_takeover and ticket.handler <> 'HUMAN' then
    insert into public.support_request_messages(request_id, institution_id, author_user_id, author_role, body, client_request_id)
      values (p_request, ticket.institution_id, p_actor, 'SYSTEM', 'A KampusOne support team member has joined this conversation.', md5(p_request::text || ':takeover')::uuid)
      on conflict (request_id, client_request_id) do nothing;
  end if;
  return query select true, p_assignee, case when p_takeover then 'HUMAN' else ticket.handler end;
end;
$$;

create or replace function app_private.support_set_status(p_request uuid, p_status text)
returns table(changed boolean, status text)
language plpgsql as $$
declare
  ticket public.support_requests%rowtype;
begin
  if p_status not in ('OPEN', 'IN_REVIEW', 'WAITING_ON_STUDENT', 'RESOLVED') then raise exception 'SUPPORT_STATUS_INVALID'; end if;
  select * into ticket from public.support_requests s where s.id = p_request for update;
  if not found then raise exception 'SUPPORT_REQUEST_NOT_FOUND'; end if;
  if ticket.status = p_status then return query select false, ticket.status; return; end if;
  update public.support_requests s set status = p_status,
    awaiting = case when p_status = 'RESOLVED' then 'NONE' when p_status = 'WAITING_ON_STUDENT' then 'STUDENT' else 'STAFF' end,
    resolved_at = case when p_status = 'RESOLVED' then now() else null end, updated_at = now()
  where s.id = p_request;
  return query select true, p_status;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Milestones: remember when each milestone was first reached so it never
-- disappears after a one-time celebration. Downloads are counted from this release.
-- ---------------------------------------------------------------------------
create table if not exists app_private.admin_milestones_reached (
  scope_key text not null,
  metric text not null check (metric in ('users', 'active_users', 'activity', 'website_views', 'downloads', 'waitlist')),
  threshold bigint not null check (threshold > 0),
  reached_at timestamptz not null,
  observed_value bigint not null,
  reached_at_exact boolean not null default false,
  recorded_at timestamptz not null default now(),
  primary key (scope_key, metric, threshold)
);

create table if not exists app_private.android_download_events (
  id uuid primary key default gen_random_uuid(),
  release_sha text not null check (release_sha ~ '^[a-f0-9]{40}$'),
  created_at timestamptz not null default now()
);
create index if not exists android_download_events_time on app_private.android_download_events(created_at);
insert into app_private.reporting_collection(key, started_at) values ('android_downloads', now()) on conflict (key) do nothing;

revoke all on all tables in schema app_private from public;
revoke all on function app_private.publish_official_calendar(uuid, uuid, integer, text) from public;
revoke all on function app_private.restore_official_calendar_version(uuid, uuid, text) from public;
revoke all on function app_private.support_open_request(uuid, uuid, text, text, text, uuid) from public;
revoke all on function app_private.support_post_message(uuid, uuid, text, text, uuid, text) from public;
revoke all on function app_private.support_assign(uuid, uuid, uuid, boolean) from public;
revoke all on function app_private.support_staff_for_institution(uuid) from public;
revoke all on function app_private.support_set_status(uuid, text) from public;
commit;
