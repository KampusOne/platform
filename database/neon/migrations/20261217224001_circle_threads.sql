-- Apply after 20261217183000_campus_tools. Existing messages remain plain text.
begin;
alter table app_private.circles
  add column guidelines text not null default '',
  add column avatar_media_id uuid references public.media_objects(id) on delete set null,
  add column cover_media_id uuid references public.media_objects(id) on delete set null;
alter table app_private.circle_messages
  add column deleted_at timestamptz,
  add column media_id uuid references public.media_objects(id) on delete set null,
  add column reply_to uuid references app_private.circle_messages(id) on delete set null,
  add column kind text not null default 'message' check(kind in ('message','poll','question')),
  add column answer text,
  add column options jsonb not null default '[]'::jsonb,
  add constraint circle_message_options check (
    case when kind='poll' then jsonb_typeof(options)='array' and jsonb_array_length(options) between 2 and 6
         else options='[]'::jsonb end
  );
create index circle_attachments on app_private.circle_messages(media_id) where media_id is not null;
create index circle_replies on app_private.circle_messages(reply_to,created_at) where reply_to is not null and deleted_at is null;
create table app_private.circle_votes (
  institution_id uuid not null,
  message_id uuid not null references app_private.circle_messages(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  choice smallint not null check(choice between 0 and 5),
  primary key(message_id,user_id)
);
create table app_private.circle_hidden (
  institution_id uuid not null,
  message_id uuid not null references app_private.circle_messages(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  primary key(message_id,user_id)
);
alter table app_private.circle_votes enable row level security;
alter table app_private.circle_hidden enable row level security;
revoke all on table app_private.circle_votes,app_private.circle_hidden from public;
commit;
