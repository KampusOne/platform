-- The feed becomes a competition: each creator has a reach level from 1 (everyone) to 10 (a few people),
-- worked out from what they give to the campus. Staff can boost a post to real people and decide what trends.

-- Counts that the feed sorts by, kept beside each recent post. Reading a feed never counts every like again.
create table if not exists app_private.post_heat (
  post_id uuid primary key references public.feed_posts(id) on delete cascade,
  institution_id uuid not null,
  author_id uuid,
  everywhere boolean not null default false,
  published_at timestamptz not null,
  likes integer not null default 0,
  commenters integer not null default 0,
  reposts integer not null default 0,
  viewers integer not null default 0,
  samples integer not null default 0,
  watched real not null default 0,
  reports integer not null default 0,
  heat real not null default 0,
  rising real not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists post_heat_school on app_private.post_heat(institution_id, heat desc);
create index if not exists post_heat_everywhere on app_private.post_heat(heat desc) where everywhere;
create index if not exists post_heat_rising on app_private.post_heat(rising desc) where rising > 0;

create table if not exists app_private.creator_reach (
  user_id uuid primary key references public.users(id) on delete cascade,
  level smallint not null default 7 check (level between 1 and 10),
  score real not null default 0,
  parts jsonb not null default '{}'::jsonb,
  fixed smallint check (fixed between 1 and 10),
  fixed_until timestamptz,
  fixed_reason text check (char_length(fixed_reason) <= 500),
  fixed_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists creator_reach_level on app_private.creator_reach(level, score desc);

create table if not exists app_private.post_boosts (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.feed_posts(id) on delete cascade,
  target integer not null check (target between 1 and 1000000),
  views_before integer not null default 0,
  reached integer not null default 0,
  status text not null default 'ON' check (status in ('ON', 'DONE', 'STOPPED')),
  reason text not null default '' check (char_length(reason) <= 500),
  created_by uuid references public.users(id) on delete set null,
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  updated_at timestamptz not null default now()
);
create unique index if not exists post_boosts_one on app_private.post_boosts(post_id) where status = 'ON';
create index if not exists post_boosts_time on app_private.post_boosts(starts_at desc);

create table if not exists app_private.post_trends (
  post_id uuid primary key references public.feed_posts(id) on delete cascade,
  state text not null check (state in ('UP', 'DOWN')),
  until timestamptz not null,
  reason text not null default '' check (char_length(reason) <= 500),
  actor uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Fresh counts for posts younger than p_age. A post that nobody has counted yet still shows, with zeros.
create or replace function app_private.refresh_post_heat(p_age interval default interval '1 day') returns integer language sql
set search_path = pg_catalog, public, app_private as $$
  with recent as (
    select f.id, f.university_id, f.author_user_id, coalesce(f.audience->>'visibility', '') = 'PUBLIC' as everywhere, f.published_at from public.feed_posts f
    where f.status in ('PUBLISHED', 'CORRECTED') and f.published_at > now() - p_age and f.published_at <= now()
  ), counted as (
    select r.*, l.likes, l.likes_day, c.commenters, c.comments_day, s.reposts, s.reposts_day, v.viewers, v.views_day, v.samples, v.watched, x.reports from recent r
    left join lateral (select count(*)::int as likes, count(*) filter (where created_at > now() - interval '1 day')::int as likes_day from public.feed_likes where post_id = r.id and user_id is distinct from r.author_user_id) l on true
    left join lateral (select count(distinct author_user_id)::int as commenters, count(*) filter (where created_at > now() - interval '1 day')::int as comments_day from public.feed_comments where post_id = r.id and deleted_at is null and author_user_id is distinct from r.author_user_id) c on true
    left join lateral (select count(*)::int as reposts, count(*) filter (where created_at > now() - interval '1 day')::int as reposts_day from public.feed_reposts where post_id = r.id and user_id is distinct from r.author_user_id) s on true
    left join lateral (select count(*)::int as viewers, count(*) filter (where first_viewed_at > now() - interval '1 day')::int as views_day, count(watched_fraction)::int as samples, coalesce(sum(watched_fraction), 0)::real as watched from public.feed_post_views where post_id = r.id and user_id is distinct from r.author_user_id) v on true
    left join lateral (select count(*)::int as reports from public.feed_reports where post_id = r.id and status = 'OPEN' and reporter_user_id is distinct from r.author_user_id) x on true
  ), saved as (
    insert into app_private.post_heat as h (post_id, institution_id, author_id, everywhere, published_at, likes, commenters, reposts, viewers, samples, watched, reports, heat, rising, updated_at)
    select id, university_id, author_user_id, everywhere, published_at, likes, commenters, reposts, viewers, samples, watched, reports,
      (least(4, ln(1 + likes + 2.5 * commenters + 3 * reposts) * 0.9) + least(1.5, 3.0 * (likes + 2.5 * commenters + 3 * reposts) / greatest(viewers, 8)) + case when samples >= 5 then ((watched + 6) / (samples + 12) - 0.5) * 2.3 else 0 end - least(2.5, ln(1 + reports) * 1.1))::real,
      ((likes_day + 2.5 * comments_day + 3 * reposts_day + 0.15 * views_day) / (1 + 0.12 * greatest(0, extract(epoch from now() - published_at) / 3600 - 12)))::real, now()
    from counted
    on conflict (post_id) do update set everywhere = excluded.everywhere, likes = excluded.likes, commenters = excluded.commenters, reposts = excluded.reposts, viewers = excluded.viewers, samples = excluded.samples, watched = excluded.watched,
      reports = excluded.reports, heat = excluded.heat, rising = excluded.rising, updated_at = now()
    returning h.post_id, h.viewers
  ), progress as (
    update app_private.post_boosts b set reached = greatest(0, h.viewers - b.views_before), updated_at = now(),
      status = case when h.viewers - b.views_before >= b.target or b.ends_at <= now() then 'DONE' else b.status end
    from saved h where h.post_id = b.post_id and b.status = 'ON' returning b.id
  ) select count(*)::int from saved;
$$;

-- Each night every creator competes again. What counts: being around without long breaks, posts that people react to,
-- helping others (comments, materials, events), and no takedowns. A verified badge never falls below level 2.
create or replace function app_private.refresh_creator_reach() returns integer language sql
set search_path = pg_catalog, public, app_private as $$
  with people as (
    select u.id, coalesce(p.public_badge_verified, false) as verified, u.created_at at time zone 'UTC' as joined from public.users u join public.profiles p on p.user_id = u.id
    where u.deleted_at is null and u.status::text = 'ACTIVE' and (coalesce(p.public_badge_verified, false) or exists (select 1 from public.feed_posts f where f.author_user_id = u.id and f.published_at > now() - interval '90 days'))
  ), days as (
    select g.user_id, (g.started_at at time zone 'Africa/Lagos')::date as day from app_private.foreground_usage_samples g join people on people.id = g.user_id where g.started_at > now() - interval '28 days' group by 1, 2
    union select f.author_user_id, (f.published_at at time zone 'Africa/Lagos')::date from public.feed_posts f join people on people.id = f.author_user_id where f.published_at > now() - interval '28 days'
  ), gaps as (
    select user_id, count(*)::int as active_days, max(day - before) as longest_break, current_date - max(day) as away from (select user_id, day, coalesce(lag(day) over (partition by user_id order by day), day) as before from days) d group by 1
  ), work as (
    select people.id, people.verified, people.joined, coalesce(g.active_days, 0) as active_days, coalesce(greatest(g.longest_break, g.away), 28) as longest_break,
      coalesce(posts.n, 0) as posts, coalesce(posts.quality, 0) as quality, coalesce(said.n, 0) as comments,
      (select count(*)::int from public.tutorial_resources t join public.agent_profiles a on a.id = t.tutor_profile_id where a.user_id = people.id and t.status = 'PUBLISHED' and t.created_at > now() - interval '60 days') + (select count(*)::int from app_private.campus_events e where e.owner = people.id and e.removed_at is null and e.created_at > now() - interval '60 days') as extras,
      (select count(*)::int from app_private.content_reviews c where c.author_id = people.id and c.state = 'REMOVED' and c.decided_at > now() - interval '60 days') as takedowns
    from people left join gaps g on g.user_id = people.id
      left join lateral (select count(*)::int as n, avg(h.heat) as quality from (select x.heat from app_private.post_heat x where x.author_id = people.id and x.published_at > now() - interval '45 days' order by x.published_at desc limit 10) h) posts on true
      left join lateral (select count(*)::int as n from public.feed_comments c where c.author_user_id = people.id and c.deleted_at is null and c.created_at > now() - interval '28 days') said on true
  ), scored as (
    select id, verified, joined, active_days, longest_break, posts, comments, extras, takedowns, quality,
      (28.0 * least(1, active_days / 18.0) + 14.0 * greatest(0, 1 - longest_break / 14.0) + 30.0 * least(1, greatest(0, quality) / 3.0) + 10.0 * least(1, posts / 8.0) + 10.0 * least(1, comments / 25.0) + 8.0 * least(1, extras / 3.0) + case when verified then 6 else 0 end - 14.0 * least(3, takedowns))::real as score
    from work
  ), placed as (
    select *, percent_rank() over (order by score desc) as place from scored
  )
  insert into app_private.creator_reach as r (user_id, level, score, parts, updated_at)
  select id, least(case when verified then 2 else 10 end,
      -- Someone who just arrived starts in the middle, so a first post has a fair chance.
      case when joined > now() - interval '14 days' then least(6, l.level) else l.level end)::smallint, score,
    jsonb_build_object('activeDays', active_days, 'longestBreak', longest_break, 'posts', posts, 'quality', round(quality::numeric, 2), 'comments', comments, 'extras', extras, 'takedowns', takedowns), now()
  from placed cross join lateral (select case when place <= .02 then 1 when place <= .06 then 2 when place <= .12 then 3 when place <= .22 then 4 when place <= .36 then 5 when place <= .52 then 6 when place <= .68 then 7 when place <= .82 then 8 when place <= .93 then 9 else 10 end as level) l
  on conflict (user_id) do update set level = excluded.level, score = excluded.score, parts = excluded.parts, updated_at = now();
  select count(*)::int from app_private.creator_reach;
$$;

-- The level that counts now: what staff fixed, or else what the person earned.
create or replace function app_private.reach_level(p_user uuid) returns smallint language sql stable
set search_path = pg_catalog, public, app_private as $$
  select coalesce((select case when r.fixed is not null and (r.fixed_until is null or r.fixed_until > now()) then r.fixed else r.level end from app_private.creator_reach r where r.user_id = p_user), 7)::smallint;
$$;
