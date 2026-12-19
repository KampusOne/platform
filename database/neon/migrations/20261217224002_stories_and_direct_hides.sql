begin;
set local lock_timeout = '5s';

create table app_private.stories (
  id uuid primary key,
  institution_id uuid not null references public.universities(id),
  author_id uuid not null references public.users(id) on delete cascade,
  kind text not null check (kind in ('STORY', 'MILESTONE')),
  body text not null check (length(body) <= 400),
  media_id uuid references public.media_objects(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  deleted_at timestamptz,
  check (length(trim(body)) > 0 or media_id is not null),
  check (expires_at = created_at + interval '24 hours')
);
create index stories_active on app_private.stories(institution_id, expires_at desc) where deleted_at is null;
create index stories_author on app_private.stories(author_id, created_at desc);

-- A clear only applies to this participant and earlier messages. Future replies
-- revive the thread without restoring its history. Preserve all peer receipts.
create table app_private.direct_thread_hides (
  user_id uuid not null references public.users(id) on delete cascade,
  thread_id uuid not null references public.direct_threads(id) on delete cascade,
  institution_id uuid references public.universities(id),
  cleared_at timestamptz,
  changed_at timestamptz not null default now(),
  primary key (user_id, thread_id)
);
create table app_private.direct_message_hides (
  user_id uuid not null references public.users(id) on delete cascade,
  message_id uuid not null references public.direct_messages(id) on delete cascade,
  institution_id uuid references public.universities(id),
  primary key (user_id, message_id)
);

alter table app_private.stories enable row level security;
alter table app_private.direct_thread_hides enable row level security;
alter table app_private.direct_message_hides enable row level security;
revoke all on app_private.stories, app_private.direct_thread_hides, app_private.direct_message_hides from public;
commit;
