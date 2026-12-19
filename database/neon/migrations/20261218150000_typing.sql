begin;
-- Only a short-lived presence signal. Never persist the user's draft.
create table if not exists app_private.chat_presence (
 user_id uuid primary key references public.users(id) on delete cascade,
 institution_id uuid not null references public.universities(id) on delete cascade,
 kind text not null check(kind in ('direct','circle','legacy')),
 room_id uuid not null, expires_at timestamptz not null
);
create index if not exists chat_presence_room on app_private.chat_presence(institution_id,kind,room_id,expires_at desc);
alter table app_private.chat_presence enable row level security;
revoke all on app_private.chat_presence from public;
commit;
