-- Release 0.3.62 added these objects to production before they reached this repository.
-- Every statement is safe to repeat, so this file changes nothing on production.
begin;

-- Roommate conversations are separate from general chat.
create table if not exists app_private.padi_threads (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references app_private.padi_rooms(id) on delete cascade,
  guest_id uuid not null references public.users(id) on delete cascade,
  request_id uuid references app_private.padi_requests(id) on delete cascade,
  guest_intro jsonb not null,
  created_at timestamptz not null default now(),
  unique (room_id, guest_id),
  constraint padi_threads_guest_intro_check check (jsonb_typeof(guest_intro) = 'object')
);
create index if not exists padi_thread_guest on app_private.padi_threads (guest_id, room_id);
create table if not exists app_private.padi_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references app_private.padi_threads(id) on delete cascade,
  sender_id uuid not null references public.users(id) on delete cascade,
  request_key uuid not null,
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (sender_id, request_key),
  constraint padi_messages_body_check check (char_length(body) between 1 and 3000)
);
create index if not exists padi_message_page on app_private.padi_messages (thread_id, created_at desc, id desc);
create or replace function app_private.padi_access(viewer uuid, campus uuid)
returns table (id uuid, peer uuid, area text, avatar text, intro jsonb)
language sql stable set search_path to 'pg_catalog' as $function$
  select t.id,peer.user_id,r.area,peer.profile_image_url::text,
    case when viewer=r.owner then coalesce(q.intro,t.guest_intro) else r.intro end
  from app_private.padi_threads t
  join app_private.padi_rooms r on r.id=t.room_id and r.institution_id=campus
  left join app_private.padi_requests q on q.room_id=r.id and q.user_id=t.guest_id
  join public.profiles me on me.user_id=viewer and me.university_id=campus and me.deleted_at is null
  join public.profiles peer on peer.user_id=case when viewer=r.owner then t.guest_id else r.owner end
    and peer.university_id=campus and peer.deleted_at is null
  join public.users a on a.id=me.user_id and a.status::text='ACTIVE' and a.deleted_at is null
  join public.users b on b.id=peer.user_id and b.status::text='ACTIVE' and b.deleted_at is null
  where viewer in(t.guest_id,r.owner) and t.guest_id<>r.owner
    -- Merely opening a listing cannot disclose the guest to the owner.
    and (viewer=t.guest_id or q.id is not null
      or exists(select from app_private.padi_messages sent where sent.thread_id=t.id))
    and q.status is distinct from 'declined'
    and (t.request_id is null or t.request_id=q.id)
    and not exists(select from public.user_blocks k
      where (k.blocker_id=viewer and k.blocked_id=peer.user_id)
         or (k.blocked_id=viewer and k.blocker_id=peer.user_id))
$function$;
alter table app_private.padi_threads enable row level security;
alter table app_private.padi_messages enable row level security;
revoke all on app_private.padi_threads, app_private.padi_messages from public;
revoke all on function app_private.padi_access(uuid, uuid) from public;
commit;
