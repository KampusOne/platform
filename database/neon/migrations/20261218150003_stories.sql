begin;
set local lock_timeout = '5s';

alter table app_private.stories add column duration_ms integer
  check (duration_ms is null or (duration_ms between 1 and 60000 and media_id is not null));

create table app_private.story_views (
  story_id uuid not null references app_private.stories(id) on delete cascade,
  institution_id uuid not null references public.universities(id),
  viewer_id uuid not null references public.users(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  liked boolean not null default false,
  primary key (story_id,viewer_id)
);
create index story_views_recent on app_private.story_views(story_id,viewed_at desc);
alter table app_private.story_views enable row level security;
revoke all on app_private.story_views from public;
commit;
