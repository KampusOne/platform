-- Noah finishes what he starts: he says when something he did is complete, and keeps his own reminders.
alter table app_private.noah_actions add column if not exists reported_at timestamptz;
-- What was finished before this day has been seen already.
update app_private.noah_actions set reported_at = coalesce(decided_at, now()) where reported_at is null and status = 'DONE';
create index if not exists noah_actions_unreported on app_private.noah_actions(decided_at) where reported_at is null and status = 'DONE';

create table if not exists app_private.noah_follow_ups (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.users(id) on delete cascade,
  thread_id uuid references app_private.noah_threads(id) on delete set null,
  task text not null check (char_length(task) between 3 and 1500),
  due_at timestamptz not null,
  repeats text check (repeats in ('DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY')),
  state text not null default 'WAITING' check (state in ('WAITING', 'DONE', 'CANCELLED')),
  runs integer not null default 0,
  last_run_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists noah_follow_ups_due on app_private.noah_follow_ups(due_at) where state = 'WAITING';

-- Groups that staff took down. Nothing is deleted, so a group can come back exactly as it was.
create table if not exists app_private.group_takedowns (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('GROUP', 'CIRCLE', 'CLASS')),
  group_id uuid not null,
  institution_id uuid references public.universities(id),
  owner_id uuid references public.users(id) on delete set null,
  name text not null default '',
  reason text not null check (char_length(reason) between 3 and 1000),
  actor uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  restored_at timestamptz,
  restored_by uuid references public.users(id) on delete set null,
  restore_reason text check (char_length(restore_reason) <= 1000)
);
create unique index if not exists group_takedowns_open on app_private.group_takedowns(group_id) where restored_at is null;
create index if not exists group_takedowns_school on app_private.group_takedowns(institution_id, created_at desc);

-- Every place where several people write together, in one shape for staff.
create or replace view app_private.campus_groups as
  select 'GROUP'::text as kind, g.kind as sort, g.id, g.institution_id, g.owner_user_id as owner_id, g.name, g.description, g.kind = 'STUDY_GROUP' as private, g.created_at, null::timestamptz as archived_at from public.student_groups g
  union all
  select 'CIRCLE', case g.kind when 'chat' then 'GROUP_CHAT' when 'study' then 'STUDY_CIRCLE' else 'INFO_GROUP' end, g.id, g.institution_id, g.owner, g.name, g.description, g.private, g.created_at, null from app_private.circles g
  union all
  select 'CLASS', 'CLASS', g.id, g.institution_id, g.rep_user_id, g.name, '', true, g.created_at, g.archived_at from public.cohort_communities g;

create or replace function app_private.group_member_ids(p_kind text, p_id uuid) returns setof uuid language sql stable
set search_path = pg_catalog, public, app_private as $$
  select user_id from public.student_group_members where p_kind = 'GROUP' and group_id = p_id
  union all select user_id from app_private.circle_members where p_kind = 'CIRCLE' and circle_id = p_id and state = 'joined'
  union all select user_id from public.community_members where p_kind = 'CLASS' and community_id = p_id;
$$;

-- Closes a group or opens it again. The person who runs it reads why and how to appeal. Members read only that it closed.
create or replace function app_private.decide_group(p_actor uuid, p_scope uuid, p_kind text, p_id uuid, p_action text, p_reason text) returns jsonb language plpgsql
set search_path = pg_catalog, public, app_private as $$
declare
  item record;
  noun text;
  stamp text := extract(epoch from clock_timestamp())::bigint::text;
  told integer := 0;
begin
  if p_action not in ('REMOVE', 'RESTORE') or p_reason is null or char_length(btrim(p_reason)) not between 3 and 1000 then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('group:' || p_id::text, 0));
  select * into item from app_private.campus_groups g where g.kind = p_kind and g.id = p_id;
  if not found or (p_scope is not null and item.institution_id is distinct from p_scope) then return null; end if;
  noun := case item.sort when 'GROUP_CHAT' then 'group chat' when 'STUDY_GROUP' then 'study group' when 'STUDY_CIRCLE' then 'study group' when 'CLASS' then 'class group' when 'COMMUNITY' then 'community' else 'group' end;
  if p_action = 'REMOVE' then
    insert into app_private.group_takedowns(kind, group_id, institution_id, owner_id, name, reason, actor) values (p_kind, p_id, item.institution_id, item.owner_id, item.name, btrim(p_reason), p_actor)
      on conflict (group_id) where restored_at is null do nothing;
    if not found then return null; end if;
  else
    update app_private.group_takedowns set restored_at = now(), restored_by = p_actor, restore_reason = btrim(p_reason) where group_id = p_id and restored_at is null;
    if not found then return null; end if;
  end if;
  insert into app_private.audit_events(actor_user_id, university_id, action, target_type, target_id, outcome, metadata)
    values (p_actor, item.institution_id, 'group.' || lower(p_action), lower(item.sort), p_id::text, 'succeeded', jsonb_build_object('reason', btrim(p_reason), 'name', item.name));
  if item.owner_id is not null then
    insert into public.in_app_notifications(user_id, institution_id, title, body, path, dedupe_key)
      select item.owner_id, item.institution_id, case when p_action = 'REMOVE' then 'Your ' || noun || ' was taken down' else 'Your ' || noun || ' is back' end,
        left('“' || left(item.name, 80) || '”: ' || case when p_action = 'REMOVE' then btrim(p_reason) || ' If you think this is a mistake, reply through Help & support.' else 'It is open again, with everything in it.' end, 1000),
        case when p_action = 'REMOVE' then '/support' else '/notifications' end, 'group-review:' || p_id || ':' || stamp
      where exists (select 1 from public.users u where u.id = item.owner_id and u.deleted_at is null) on conflict do nothing;
    insert into app_private.notification_outbox(user_id, channel, subject, body, dedupe_key)
      select n.user_id, 'PUSH', n.title, left(n.body, 400), n.dedupe_key from public.in_app_notifications n where n.dedupe_key = 'group-review:' || p_id || ':' || stamp on conflict do nothing;
  end if;
  with members as (
    insert into public.in_app_notifications(user_id, institution_id, title, body, path, dedupe_key)
      select distinct m.id, item.institution_id, '“' || left(item.name, 80) || '” ' || case when p_action = 'REMOVE' then 'was closed' else 'is open again' end,
        case when p_action = 'REMOVE' then 'Campus One closed this ' || noun || '. You cannot read or write in it now.' else 'You can read and write in it as before.' end, '/notifications', 'group-closed:' || p_id || ':' || stamp || ':' || m.id
      from app_private.group_member_ids(p_kind, p_id) m(id) join public.users u on u.id = m.id and u.deleted_at is null where m.id is distinct from item.owner_id limit 5000
      on conflict do nothing returning 1
  ) select count(*)::int into told from members;
  return jsonb_build_object('id', p_id, 'kind', p_kind, 'sort', item.sort, 'name', item.name, 'ownerId', item.owner_id, 'institutionId', item.institution_id, 'membersTold', told, 'state', case when p_action = 'REMOVE' then 'REMOVED' else 'OPEN' end);
end; $$;

-- Email that people send us. An appeal or a question by email joins the same support conversation as one from the app.
create table if not exists app_private.support_emails (
  id uuid primary key default gen_random_uuid(),
  message_id text not null unique check (char_length(message_id) <= 500),
  sender text not null check (char_length(sender) <= 320),
  sender_name text check (char_length(sender_name) <= 200),
  subject text not null default '' check (char_length(subject) <= 300),
  body text not null default '' check (char_length(body) <= 20000),
  trusted boolean not null default false,
  user_id uuid references public.users(id) on delete set null,
  request_id uuid references public.support_requests(id) on delete set null,
  state text not null default 'NEW' check (state in ('NEW', 'JOINED', 'ANSWERED', 'IGNORED')),
  received_at timestamptz not null default now()
);
create index if not exists support_emails_new on app_private.support_emails(received_at desc) where state = 'NEW';
create index if not exists support_emails_request on app_private.support_emails(request_id) where request_id is not null;
