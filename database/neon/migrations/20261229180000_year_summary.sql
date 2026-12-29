-- A summary of the year for each student, from counts of their own activity. Only that student sees it, and they can switch it off.
create table if not exists app_private.year_choices (
  user_id uuid primary key references public.users(id) on delete cascade,
  off boolean not null default false,
  opened_at timestamptz,
  card_media uuid references public.media_objects(id) on delete set null,
  card_hash text,
  updated_at timestamptz not null default now()
);
-- Kira's conversations are deleted after ninety days. Only the name of the subject and a number stay for the summary, never the words.
create table if not exists app_private.year_topics (
  user_id uuid not null references public.users(id) on delete cascade,
  year smallint not null check (year between 2026 and 2100),
  topic text not null check (char_length(topic) between 2 and 60),
  questions integer not null default 0,
  primary key (user_id, year, topic)
);
create table if not exists app_private.year_counting (
  singleton boolean primary key default true check (singleton),
  counted_until timestamptz not null default '2026-01-01'::timestamptz
);
insert into app_private.year_counting(singleton) values (true) on conflict do nothing;

create or replace function app_private.year_summary(p_user uuid, p_year integer) returns jsonb language sql stable
set search_path = pg_catalog, public, app_private as $$
  with span as (
    select make_timestamptz(p_year, 1, 1, 0, 0, 0, 'Africa/Lagos') as since, make_timestamptz(p_year + 1, 1, 1, 0, 0, 0, 'Africa/Lagos') as until
  ), uses as (
    select (g.started_at at time zone 'Africa/Lagos') as at, g.seconds from app_private.foreground_usage_samples g, span where g.user_id = p_user and g.started_at >= span.since and g.started_at < span.until
  ), days as (
    select at::date as day from uses union select s.day from public.streak_activity_days s where s.user_id = p_user and extract(year from s.day) = p_year
  ), runs as (
    select count(*)::int as length, min(day) as first, max(day) as last from (select day, day - (row_number() over (order by day))::int as island from days) d group by island order by 1 desc, 3 desc limit 1
  ), mine as (
    select p.id, p.title, p.body, p.image_url from public.feed_posts p, span where p.author_user_id = p_user and p.status in ('PUBLISHED', 'CORRECTED') and p.published_at >= span.since and p.published_at < span.until
  ), best as (
    select m.id, left(coalesce(nullif(m.title, ''), m.body, 'Photo'), 120) as title, (select count(*)::int from public.feed_likes l where l.post_id = m.id and l.user_id <> p_user) as likes, (select count(*)::int from public.feed_post_views v where v.post_id = m.id and v.user_id <> p_user) as views from mine m order by 3 desc, 4 desc limit 1
  ), viewers as (
    select count(distinct v.user_id)::int as people from public.feed_post_views v where v.post_id in (select id from mine) and v.user_id <> p_user
  ), everyone as (
    select count(distinct v.user_id)::int as people from public.feed_post_views v, span where v.first_viewed_at >= span.since and v.first_viewed_at < span.until and v.user_id <> p_user
  ), given as (
    select p.author_user_id as person, 1 as points from public.feed_likes l join public.feed_posts p on p.id = l.post_id, span where l.user_id = p_user and l.created_at >= span.since and l.created_at < span.until and p.author_user_id is distinct from p_user
    union all select p.author_user_id, 2 from public.feed_comments c join public.feed_posts p on p.id = c.post_id, span where c.author_user_id = p_user and c.deleted_at is null and c.created_at >= span.since and c.created_at < span.until and p.author_user_id is distinct from p_user
  ), favourite as (
    select g.person, count(*)::int as times from given g join public.users u on u.id = g.person and u.deleted_at is null where not exists (select 1 from public.user_blocks b where (b.blocker_id = p_user and b.blocked_id = g.person) or (b.blocker_id = g.person and b.blocked_id = p_user)) group by g.person order by sum(g.points) desc, g.person limit 1
  ), asked as (
    select r.mode, (r.created_at at time zone 'Africa/Lagos') as at from app_private.ai_requests r, span where r.user_id = p_user and r.created_at >= span.since and r.created_at < span.until and r.mode in ('study', 'explanation', 'quiz', 'notes', 'summary')
  )
  select jsonb_build_object(
    'year', p_year,
    'activeDays', (select count(*) from days),
    'longestRun', (select jsonb_build_object('days', length, 'from', first, 'to', last) from runs),
    'minutes', (select coalesce(round(sum(seconds) / 60), 0)::int from uses),
    'busiestHour', (select extract(hour from at)::int from uses group by 1 order by sum(seconds) desc limit 1),
    'busiestMonth', (select extract(month from at)::int from uses group by 1 order by sum(seconds) desc limit 1),
    'posts', (select count(*) from mine), 'viewers', (select people from viewers), 'campusViewers', (select people from everyone),
    'likesReceived', (select count(*) from public.feed_likes l where l.post_id in (select id from mine) and l.user_id <> p_user),
    'commentsReceived', (select count(*) from public.feed_comments c where c.post_id in (select id from mine) and c.author_user_id <> p_user and c.deleted_at is null),
    'bestPost', (select to_jsonb(best) from best where likes + views > 0),
    'postsSeen', (select count(*) from public.feed_post_views v, span where v.user_id = p_user and v.first_viewed_at >= span.since and v.first_viewed_at < span.until),
    'favourite', (select jsonb_build_object('id', p.user_id, 'name', p.display_name, 'username', p.username, 'photo', p.profile_image_url, 'times', f.times) from favourite f join public.profiles p on p.user_id = f.person),
    'questions', (select count(*) from asked), 'quizzes', (select count(*) from asked where mode = 'quiz'), 'audioLessons', (select count(*) from asked where mode = 'summary'),
    'topics', (select coalesce(jsonb_agg(jsonb_build_object('name', topic, 'questions', questions) order by questions desc, topic), '[]'::jsonb) from (select topic, questions from app_private.year_topics where user_id = p_user and year = p_year order by questions desc, topic limit 5) t),
    'lessonsWatched', (select count(*) from app_private.tutorial_resource_views v, span where v.user_id = p_user and v.created_at >= span.since and v.created_at < span.until),
    'newFollowers', (select count(*) from public.profile_follows f, span where f.followed_id = p_user and f.created_at >= span.since and f.created_at < span.until),
    'orders', (select count(*) from public.orders o, span where o.buyer_user_id = p_user and o.created_at >= span.since and o.created_at < span.until and o.status in ('COMPLETED', 'DELIVERED')),
    'foundPadi', exists (select 1 from app_private.padi_threads t, span where (t.guest_id = p_user or t.room_id in (select r.id from app_private.padi_rooms r where r.owner = p_user)) and t.created_at >= span.since and t.created_at < span.until),
    'joined', (select u.created_at::date from public.users u, span where u.id = p_user and u.created_at >= span.since)
  );
$$;

-- Whoever deletes their account takes the counts and the picture along.
create or replace function app_private.forget_year() returns trigger language plpgsql
set search_path = pg_catalog, public, app_private as $$
begin
  update public.media_objects set deleted_at = coalesce(deleted_at, now()) where id = (select c.card_media from app_private.year_choices c where c.user_id = new.id);
  delete from app_private.year_topics where user_id = new.id;
  delete from app_private.year_choices where user_id = new.id;
  return null;
end;
$$;
drop trigger if exists users_forget_year on public.users;
create trigger users_forget_year after update of deleted_at on public.users for each row when (old.deleted_at is null and new.deleted_at is not null) execute function app_private.forget_year();
