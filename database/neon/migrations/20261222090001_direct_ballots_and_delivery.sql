-- Release 0.3.62 added these objects to production before they reached this repository.
-- Every statement is safe to repeat, so this file changes nothing on production.
begin;

-- Direct conversation polls and quizzes. The answer key stays private.
create table if not exists app_private.direct_ballots (
  message_id uuid primary key references public.direct_messages(id) on delete cascade,
  options jsonb not null,
  correct smallint,
  constraint direct_ballots_check check (correct >= 0 and correct < jsonb_array_length(options)),
  constraint direct_ballots_options_check check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 6)
);
create table if not exists app_private.direct_votes (
  message_id uuid not null references app_private.direct_ballots(message_id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  choice smallint not null,
  primary key (message_id, user_id),
  constraint direct_votes_choice_check check (choice between 0 and 5)
);
alter table public.direct_messages add column if not exists delivered_at timestamptz;
alter table app_private.direct_ballots enable row level security;
alter table app_private.direct_votes enable row level security;
revoke all on app_private.direct_ballots, app_private.direct_votes from public;
commit;
