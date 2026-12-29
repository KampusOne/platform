import { sql, type SQL } from "drizzle-orm";
import { AppError } from "./errors";
import { nextFeedCursor, parseFeedCursor, visiblePost } from "./feed-social";
import { unblockedAuthor } from "./profile-safety";

type Row = Record<string, unknown>;
const count = (value: unknown) => Math.max(0, Math.min(100000, Number(value) || 0));
const authorOf = (row: Row) => String(row.source_user_id || row.source_name || row.id);

/** A page may lead with reserved posts. Their IDs travel in the cursor so they are not repeated. */
export function discoveryCursor(value: string | undefined) {
  const [cursor, ...skip] = (value || "").split("~");
  if (skip.length > 4 || skip.some((id) => !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) || (!cursor && skip.length))
    throw new AppError(400, "BAD_REQUEST", "Refresh your feed to continue.");
  return { cursor: parseFeedCursor(cursor), skip };
}

export function discoveryPage(rows: Row[], limit: number, skip: string[], now: number) {
  const page = rows.slice(0, limit), reserved = page.filter((row) => !!row.rank_slot), last = page.filter((row) => !row.rank_slot).at(-1);
  const nextCursor = rows.length > limit && last ? [nextFeedCursor(last, "activity_at"), ...skip, ...reserved.map((row) => row.id)].join("~") : null;
  const candidates = page.map((post) => {
    const hours = Math.max(0, now - Date.parse(String(post.published_at))) / 3600000 || 0;
    const reactions = count(post.like_count) + Math.min(20, count(post.rank_replies)) * 2 + count(post.repost_count) * 2;
    const viewers = Math.log1p(Math.min(200, count(post.rank_unique))) * 0.14, samples = count(post.rank_samples);
    const points =
      (samples >= 5 ? ((count(post.rank_watched) + 6) / (samples + 12) - 0.5) * 2.3 : 0) +
      Math.min(3.8, Math.log1p(reactions) * 0.85) + viewers -
      Math.min(2, Math.log1p(count(post.rank_reports)) * 0.9) +
      Math.min(0.45, Math.log1p(count(post.rank_followers)) * 0.07) +
      (post.rank_followed ? 1.6 : 0) - (post.rank_seen ? 1.8 : 0) + (post.urgent && hours < 24 ? 10 : 0) - Math.log1p(hours / 4) * 1.75;
    return { post, points, creator: authorOf(post) };
  });
  const posts: Row[] = [], appearances = new Map<string, number>();
  let previous = "", boosted = 0;
  for (; candidates.length; ) {
    const fresh = candidates.filter((entry) => entry.post.rank_slot === "fresh");
    const placed = reserved.filter((row) => row.rank_slot === "fresh").length - fresh.length;
    // New campus videos get spaced places, never two in a row from one creator.
    const due = fresh.length > 0 && posts.length >= ([1, 4, 8][placed] ?? 9) &&
      (fresh.some((entry) => entry.creator !== previous) || candidates.every((entry) => entry.creator === previous));
    let best = 0, top = -Infinity;
    for (let index = 0; index < candidates.length; index++) {
      const { post, points, creator } = candidates[index]!, seen = appearances.get(creator) ?? 0;
      const boost = !post.rank_seen && !seen && boosted < 2 ? Math.min(5, count(post.rank_tier)) * 0.28 : 0;
      const value = points + boost - seen * 0.75 - (creator === previous ? 30 : 0) + (post.rank_slot === "pin" ? 500 : due && post.rank_slot === "fresh" ? 100 : 0);
      if (value > top) { best = index; top = value; }
    }
    const { post, creator } = candidates.splice(best, 1)[0]!;
    if (!appearances.has(creator) && count(post.rank_tier) > 0) boosted++;
    appearances.set(creator, (appearances.get(creator) ?? 0) + 1);
    previous = creator;
    posts.push(Object.fromEntries(Object.entries(post).filter(([key]) => !key.startsWith("rank_"))));
  }
  return { posts, nextCursor };
}

const today = sql`date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'`;
export const isVideo = sql`(posts.audience->>'mediaType' like 'video%' or
  exists(select 1 from jsonb_array_elements(case when jsonb_typeof(posts.audience->'media')='array' then posts.audience->'media' else '[]'::jsonb end) m where m->>'type' like 'video/%'))`;
const playable = sql`not exists (
  select 1 from jsonb_array_elements(case
    when jsonb_typeof(posts.audience->'media')='array' and posts.audience->'media'<>'[]'::jsonb then posts.audience->'media'
    else jsonb_build_array(jsonb_build_object('type',posts.audience->>'mediaType','url',posts.image_url)) end) m
  where m->>'type' like 'video%' and not exists (
    select 1 from public.media_objects o where o.id=substring(m->>'url' from '/v1/media/([0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})$')::uuid
      and o.kind='post' and o.owner_user_id=posts.author_user_id and o.deleted_at is null
      and o.content_type in ('video/mp4','video/webm')
  ))`;

/** What this person may see at all: right school, not blocked, not reported by them, author still here, media ready. */
export const eligiblePost = (viewer: string, campus: string) => sql`${visiblePost(campus)}
    and ${unblockedAuthor(viewer, sql`posts.author_user_id`)}
    and not exists(select 1 from public.feed_reports r where r.post_id=posts.id and r.status='OPEN' and r.reporter_user_id=${viewer}::uuid)
    and (posts.audience->>'studentPost' is distinct from 'true' or exists(
      select 1 from public.users u join public.profiles p on p.user_id=u.id
      where u.id=posts.author_user_id and u.status='ACTIVE' and p.deleted_at is null))
    and coalesce(posts.audience->>'mediaStatus','READY') in ('READY','ready')
    and (not coalesce(${isVideo},false) or ${playable})`;
export function discoverySQL(viewer: string, campus: string, cursor: { at: string; id: string } | null, skip: string[], limit: number, spotlight: boolean) {
  const eligible = eligiblePost(viewer, campus);
  const none = sql`select null::uuid as id where false`;
  const pinned: SQL = !cursor && spotlight ? sql`
    select posts.id from app_private.feed_pins p join public.feed_posts posts on posts.id=p.post_id
    where (p.institution_id=${campus}::uuid or p.global_reach) and p.expires_at>now() and p.starts_at<=now() and ${eligible}
    order by p.starts_at desc limit 1` : none;
  const fresh: SQL = cursor ? none : sql`
    select pick.id from (
      select distinct on (posts.author_user_id) posts.id,posts.author_user_id
      from public.feed_posts posts
      where posts.university_id=${campus}::uuid and posts.published_at >= ${today}
        and not exists(select 1 from app_private.feed_cases k where k.post_id=posts.id and k.state='FLAGGED')
        and posts.author_user_id <> ${viewer}::uuid and ${isVideo} and ${eligible}
        and not exists(select 1 from pinned where pinned.id=posts.id)
        and not exists(select 1 from public.feed_post_views v where v.post_id=posts.id and v.user_id=${viewer}::uuid)
      order by posts.author_user_id,posts.published_at desc, posts.id desc
    ) pick order by md5(pick.id::text || ${viewer}::text) limit 3`;
  const cte = sql`with pinned as (${pinned}), fresh as (${fresh}), reserved as (
      select id,'pin' as slot from pinned union all select id,'fresh' as slot from fresh
    ), candidates as (
      select id,slot from reserved union all (
        select posts.id,null::text as slot from public.feed_posts posts
        where ${eligible}
          and not exists(select 1 from reserved where reserved.id=posts.id)
          ${skip.length ? sql`and posts.id not in (${sql.join(skip.map((id) => sql`${id}::uuid`), sql`,`)})` : sql``}
          ${cursor ? sql`and (posts.published_at,posts.id)<(${cursor.at}::timestamptz,${cursor.id}::uuid)` : sql``}
        order by posts.published_at desc,posts.id desc limit ${limit + 1}
      )
    )`;
  const tier = spotlight && !cursor ? sql`case when posts.university_id=${campus}::uuid and ${isVideo}
    and posts.published_at >= ${today} then (
      select s.tier from app_private.feed_spotlight s
      where s.institution_id=posts.university_id and s.creator_id=posts.author_user_id
        and s.starts_at<=posts.published_at and s.expires_at>now() and s.tier>0
        and posts.id in (select posts.id from public.feed_posts posts where posts.author_user_id=s.creator_id
          and posts.university_id=s.institution_id and posts.published_at>=greatest(s.starts_at,${today})
          and posts.status in ('PUBLISHED','CORRECTED') and ${isVideo} order by posts.published_at,posts.id limit 2)
        and not exists(select 1 from app_private.feed_cases k where k.post_id=posts.id and k.state='FLAGGED')
    ) end` : sql`0`;
  return {
    cte,
    from: sql`join candidates c on c.id=posts.id
    left join lateral (
      select count(*) as viewers,count(v.watched_fraction) as samples,sum(v.watched_fraction) as watched
      from public.feed_post_views v where v.post_id=posts.id and v.user_id<>posts.author_user_id
    ) watch on true`,
    order: sql`(c.slot is not null) desc,`,
    signals: sql`c.slot as rank_slot, ${tier} as rank_tier,
      watch.viewers as rank_unique,watch.samples as rank_samples,watch.watched as rank_watched,
      coalesce(${isVideo},false) and posts.author_user_id<>${viewer}::uuid as watch_enabled,
      (select count(*) from public.feed_reports r where r.post_id=posts.id and r.status='OPEN' and r.reporter_user_id<>posts.author_user_id) as rank_reports,
      (select count(distinct r.author_user_id) from public.feed_comments r where r.post_id=posts.id and r.author_user_id<>posts.author_user_id and r.deleted_at is null) as rank_replies,
      (select count(*) from public.profile_follows f where f.followed_id=posts.author_user_id) as rank_followers,`,
  };
}
