-- Deploy after the group study, announcement thread and DM migrations.
begin;
set local lock_timeout = '5s';

alter table public.direct_messages add column if not exists edited_at timestamptz;
alter table public.student_group_posts add column if not exists edited_at timestamptz;
alter table app_private.circle_messages add column if not exists edited_at timestamptz;
alter table public.student_group_comments add column if not exists edited_at timestamptz;
alter table app_private.circle_comments add column if not exists edited_at timestamptz;

create table if not exists app_private.discussion_reactions (
  institution_id uuid not null references public.universities(id),
  legacy boolean not null,
  comment_id uuid not null,
  user_id uuid not null references public.users(id) on delete cascade,
  emoji text not null check(emoji in ('👍','❤️','😂','😮','😢','🙏','🔥')),
  student_comment uuid generated always as (case when legacy then comment_id end) stored
    references public.student_group_comments(id) on delete cascade,
  circle_comment uuid generated always as (case when not legacy then comment_id end) stored
    references app_private.circle_comments(id) on delete cascade,
  primary key(legacy,comment_id,user_id)
);
alter table app_private.discussion_reactions enable row level security;
revoke all on app_private.discussion_reactions from public;
alter table public.community_announcements add column if not exists edited_at timestamptz;
create table if not exists app_private.announcement_reactions (
  institution_id uuid not null references public.universities(id),
  announcement_id uuid not null references public.community_announcements(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  emoji text not null check(emoji in ('👍','❤️','😂','😮','😢','🙏','🔥')),
  primary key(announcement_id,user_id)
);
alter table app_private.announcement_reactions enable row level security;
revoke all on app_private.announcement_reactions from public;
-- Presence compares the newest visible change without reading each message or counting seen events.
alter table app_private.group_interactions add column if not exists reaction_at timestamptz;
create index if not exists group_interactions_recent_reaction_idx
  on app_private.group_interactions(legacy,post_id,reaction_at desc) where reaction_at is not null;
commit;
