-- Things a student asked Kira to remember. Each one is the student's own words,
-- can be read and removed by them, and goes when the account goes.
create table if not exists app_private.kira_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  fact text not null check (char_length(btrim(fact)) between 3 and 240),
  created_at timestamptz not null default now()
);
create unique index if not exists kira_memories_once on app_private.kira_memories(user_id, lower(fact));
create index if not exists kira_memories_recent on app_private.kira_memories(user_id, created_at desc);
