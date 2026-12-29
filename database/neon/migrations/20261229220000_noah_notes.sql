-- Tags the owner puts on people ("ambassador", "VIP"), and his own list of things to do. Noah keeps both, and emails can go to a tag.
create table if not exists app_private.person_tags (
  user_id uuid not null references public.users(id) on delete cascade,
  tag text not null check (char_length(tag) between 1 and 40 and tag = btrim(tag)),
  added_by uuid references public.users(id) on delete set null,
  added_at timestamptz not null default now()
);
create unique index if not exists person_tags_once on app_private.person_tags (user_id, lower(tag));
create index if not exists person_tags_name on app_private.person_tags (lower(tag));

create table if not exists app_private.noah_list (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references public.users(id) on delete cascade,
  words text not null check (char_length(words) between 2 and 500),
  state text not null default 'OPEN' check (state in ('OPEN', 'DONE', 'DROPPED')),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists noah_list_open on app_private.noah_list (owner, created_at) where state = 'OPEN';

revoke all on app_private.person_tags, app_private.noah_list from public;

-- So that he can count and compare by tag with his own questions.
create or replace view noah_data.tags as
  select t.user_id person_id, p.display_name person, p.username, s.name school, t.tag, t.added_at
  from app_private.person_tags t left join public.profiles p on p.user_id = t.user_id left join public.universities s on s.id = p.university_id;
grant select on noah_data.tags to noah_reader;

-- What became of an email: asked from the mail service when its webhook is not connected.
alter table app_private.noah_settings add column if not exists arrivals_state jsonb not null default '{}'::jsonb;
create index if not exists email_recipients_unconfirmed on app_private.email_recipients (accepted_at) where status = 'ACCEPTED';
