begin;
alter table app_private.circle_members add column if not exists is_admin boolean not null default false;
alter table public.student_group_comments add column if not exists parent_id uuid references public.student_group_comments(id) on delete set null;
create index if not exists student_comment_thread on public.student_group_comments(post_id,created_at,id);
create table if not exists app_private.circle_comments(
 id uuid primary key default gen_random_uuid(),
 post_id uuid not null references app_private.circle_messages(id) on delete cascade,
 group_id uuid not null references app_private.circles(id) on delete cascade,
 institution_id uuid not null references public.universities(id),
 author_user_id uuid not null references public.users(id) on delete cascade,
 body text not null check(length(body) between 1 and 2000),
 request_id uuid not null, parent_id uuid references app_private.circle_comments(id) on delete set null,
 media_id uuid references public.media_objects(id) on delete set null,
 created_at timestamptz not null default now(),unique(author_user_id,request_id)
);
create index if not exists circle_comment_thread on app_private.circle_comments(post_id,created_at,id);
create table if not exists app_private.group_interactions(
 legacy boolean not null, post_id uuid not null, user_id uuid not null references public.users(id) on delete cascade,
 seen boolean not null default false, emoji text check(length(emoji)<=12),
 student_post uuid generated always as (case when legacy then post_id end) stored references public.student_group_posts(id) on delete cascade,
 circle_post uuid generated always as (case when not legacy then post_id end) stored references app_private.circle_messages(id) on delete cascade,
 primary key(legacy,post_id,user_id)
);
alter table app_private.circle_comments enable row level security;
alter table app_private.group_interactions enable row level security;
revoke all on app_private.circle_comments,app_private.group_interactions from public;
alter table public.student_group_posts add column if not exists quote_comment_id uuid references public.student_group_comments(id) on delete set null;
alter table app_private.circle_messages add column if not exists quote_comment_id uuid references app_private.circle_comments(id) on delete set null;
create index if not exists student_quote_source on public.student_group_posts(quote_comment_id) where quote_comment_id is not null;
create index if not exists circle_quote_source on app_private.circle_messages(quote_comment_id) where quote_comment_id is not null;
commit;
