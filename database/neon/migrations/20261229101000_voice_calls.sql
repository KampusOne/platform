-- Voice calls in a direct chat, for everyone. The two phones speak to each other
-- directly; the server only passes on how to reach the other phone, and forgets it
-- when the call ends. No sound ever reaches the server.
create table if not exists app_private.voice_signals (
  id bigint generated always as identity primary key,
  room_id uuid not null references app_private.voice_rooms(id) on delete cascade,
  sender uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('offer', 'answer', 'candidates', 'restart')),
  data jsonb not null check (octet_length(data::text) <= 40000),
  created_at timestamptz not null default now()
);
create index if not exists voice_signals_room_idx on app_private.voice_signals(room_id, id);
create index if not exists voice_signals_age_idx on app_private.voice_signals(created_at);
revoke all on app_private.voice_signals from public;

/* Calls used to be open to a short list of testers. Now an active student at the
   school can call and be called, unless they switched calls off. Group calls stay on the list. */
create or replace function app_private.voice_eligible(who uuid, campus uuid, groups boolean)
returns boolean language sql stable as $$
 select exists(
  select 1 from public.profiles p join public.users u on u.id=p.user_id and u.status::text='ACTIVE' and u.deleted_at is null
  where p.user_id=who and p.university_id=campus and p.deleted_at is null
  and coalesce(p.settings->>'voiceCalls','true')<>'false'
  and (not groups or exists(select 1 from app_private.voice_pilot e where e.user_id=who and e.institution_id=campus and e.groups_enabled))
  and not exists(select 1 from public.account_restrictions r where r.user_id=who and r.revoked_at is null
                 and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()))
 )
$$;

/* Keeps one message for the other phone. Only somebody who is in this call on this device can leave one. */
create or replace function app_private.voice_signal(who uuid, campus uuid, rid uuid, sid uuid, k text, body jsonb)
returns bigint language sql as $$
 insert into app_private.voice_signals(room_id,sender,kind,data)
 select r.id,who,k,body from app_private.voice_rooms r join app_private.voice_seats s on s.room_id=r.id and s.user_id=who and s.left_at is null and s.device_session=sid
 where r.id=rid and r.institution_id=campus and r.kind='direct' and r.ended_at is null
   and (select count(*) from app_private.voice_signals v where v.room_id=rid and v.sender=who)<120
 returning id
$$;
revoke execute on function app_private.voice_signal(uuid,uuid,uuid,uuid,text,jsonb) from public;
