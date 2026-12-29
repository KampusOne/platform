import { sql } from "drizzle-orm";
import { AppError } from "./errors";
import { eligiblePost, isVideo } from "./feed-discovery";

type Row = Record<string, unknown>;
/** Everyone reads the whole list from one moment, so new likes never shift a page under somebody's thumb. */
export type ReachCursor = { at: string; score: number; id: string };
export function reachCursor(value: string | undefined): ReachCursor | null {
  const found = /^r3\.(\d{13})\.(-?\d{1,4}(?:\.\d{1,6})?)\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(value ?? "");
  if (!found) return null;
  const at = Number(found[1]);
  if (at > Date.now() + 60_000 || at < Date.now() - 86_400_000) throw new AppError(400, "BAD_REQUEST", "Refresh your feed to continue.");
  return { at: new Date(at).toISOString(), score: Number(found[2]), id: found[3]! };
}
export const nextReachCursor = (at: string, row: Row) => `r3.${Date.parse(at)}.${Number(row.rank_score).toFixed(6)}.${String(row.id)}`;

/** A number between 0 and 1 that is always the same for the same words. */
const chance = (...parts: ReturnType<typeof sql>[]) => sql`(('x'||substr(md5(${sql.join(parts, sql`||':'||`)}),1,8))::bit(32)::bigint/4294967296.0)`;
/** How many of the people who do not follow a creator see a new post before it has proved itself. Level 1 reaches everyone, level 10 one in ten. */
const share = sql`(array[1.0,0.95,0.85,0.7,0.55,0.42,0.32,0.24,0.17,0.10])[level]`;

/**
 * One page of the personal feed. Every post competes on the same points: reactions for each viewer, how much of a
 * video people watch, freshness, who the reader follows and reacts to, their department, and the reach level of the
 * creator. A good post grows out of its level, and a little luck gives everyone a chance.
 */
export function reachSQL(viewer: string, campus: string, cursor: ReachCursor | null, at: string, limit: number) {
  const eligible = eligiblePost(viewer, campus), me = sql`${viewer}::uuid`, school = sql`${campus}::uuid`, now = sql`${at}::timestamptz`;
  const live = sql`posts.status in ('PUBLISHED','CORRECTED') and posts.published_at<=${now}`;
  return sql`with reader as (
      select u.created_at at time zone 'UTC' joined,p.department_id,p.faculty_id from public.users u left join public.profiles p on p.user_id=u.id where u.id=${me}
    ), close as materialized (
      select posts.author_user_id author,least(1.2,0.35*count(*)) points from (select post_id from public.feed_likes where user_id=${me} order by created_at desc limit 150) l join public.feed_posts posts on posts.id=l.post_id group by 1
    ), pool as (
      (select posts.id from public.feed_posts posts where posts.university_id=${school} and ${live} order by posts.published_at desc limit 140)
      union (select posts.id from public.feed_posts posts where posts.audience->>'visibility'='PUBLIC' and ${live} order by posts.published_at desc limit 140)
      union (select h.post_id from app_private.post_heat h where h.institution_id=${school} order by h.heat desc limit 50)
      union (select h.post_id from app_private.post_heat h where h.everywhere order by h.heat desc limit 50)
      union (select posts.id from public.profile_follows f join lateral (select id from public.feed_posts posts where posts.author_user_id=f.followed_id and ${live} order by posts.published_at desc limit 4) posts on true where f.follower_id=${me} limit 120)
      union (select b.post_id from app_private.post_boosts b where b.status='ON' and b.ends_at>now())
      union (select t.post_id from app_private.post_trends t where t.state='UP' and t.until>now())
      union (select p.post_id from app_private.feed_pins p where (p.institution_id=${school} or p.global_reach) and p.starts_at<=now() and p.expires_at>now())
    ), facts as (
      select posts.id,posts.author_user_id author,posts.university_id,posts.urgent,posts.published_at,
        greatest(0,extract(epoch from ${now}-posts.published_at)/3600.0) hours,coalesce(h.heat,0) heat,coalesce(h.likes+2.5*h.commenters+3*h.reposts,0) reactions,
        case when r.fixed is not null and (r.fixed_until is null or r.fixed_until>now()) then r.fixed else coalesce(r.level,7) end::int as level,
        posts.author_user_id=${me} mine,exists(select 1 from public.profile_follows f where f.follower_id=${me} and f.followed_id=posts.author_user_id) followed,
        exists(select 1 from public.feed_post_views v where v.post_id=posts.id and v.user_id=${me} and v.first_viewed_at<${now}) seen,
        coalesce(${isVideo},false) video,coalesce(posts.audience->>'visibility','')='PUBLIC' everywhere,a.department_id,a.faculty_id,b.id is not null boosted,t.state trend,pin.post_id is not null pinned
      from pool join public.feed_posts posts on posts.id=pool.id left join app_private.post_heat h on h.post_id=posts.id left join app_private.creator_reach r on r.user_id=posts.author_user_id
        left join public.profiles a on a.user_id=posts.author_user_id left join app_private.post_boosts b on b.post_id=posts.id and b.status='ON' and b.ends_at>now() and b.reached<b.target
        left join app_private.post_trends t on t.post_id=posts.id and t.until>now() left join app_private.feed_pins pin on pin.post_id=posts.id and (pin.institution_id=${school} or pin.global_reach) and pin.starts_at<=now() and pin.expires_at>now()
      where ${eligible}
    ), scored as (
      select f.*,round((
        heat-case when boosted and not seen then 0 else ln(1+hours/4.0)*1.6 end
        +case when followed then 1.7 else 0 end+coalesce(close.points,0)
        +case when f.department_id is not null and f.department_id=reader.department_id then 0.55 when f.faculty_id is not null and f.faculty_id=reader.faculty_id then 0.25 else 0 end
        +case when f.university_id=${school} then 0.5 else 0 end+case when video and hours<12 then 0.6 else 0 end
        +(6-level)*0.12
        -- Not in the part of the campus that this level reaches yet. Reactions widen that part.
        -case when not followed and not mine and not boosted and ${chance(sql`f.id::text`, sql`${viewer}::text`)}>${share}+least(0.7,greatest(0,heat)*0.13+reactions*0.012) then 2.2 else 0 end
        +case when reader.joined>${now}-interval '3 days' and level<=3 then 0.9 else 0 end
        -case when seen then 2.4 else 0 end+case when mine then case when hours<0.5 then 3 else -1.5 end else 0 end
        +(${chance(sql`f.id::text`, sql`${viewer}::text`, sql`${at.slice(0, 10)}::text`)}-0.5)*0.9
        +case when hours<48 and ${chance(sql`f.id::text`, sql`'luck'`)}<0.07 then 1.3 else 0 end
        +case when trend='UP' and not seen then 2.4 when trend='DOWN' then -3 else 0 end
        +case when boosted and not seen and not mine then 4.5 else 0 end
        +case when f.urgent and hours<24 then 10 else 0 end+case when pinned then 40 else 0 end
      )::numeric,6) score from facts f cross join reader left join close on close.author=f.author
    ), picked as (
      select id,score,boosted and not seen and not mine boosted,pinned,video and not mine watch,trend from scored where ${cursor ? sql`(score,id)<(${cursor.score}::numeric,${cursor.id}::uuid)` : sql`true`} order by score desc,id desc limit ${limit + 1}
    )`;
}

/** The highest points come first, but never two posts of one person in a row while there is another, and boosts keep their distance. */
export function reachPage(rows: Row[], limit: number, at: string) {
  const page = rows.slice(0, limit), last = page.at(-1), left = page.map((post) => ({ post, points: Number(post.rank_score) || 0, creator: String(post.source_user_id || post.source_name || post.id) }));
  const posts: Row[] = [], seen = new Map<string, number>();
  let before = "", boostAt = -4;
  while (left.length) {
    let best = 0, top = -Infinity;
    left.forEach(({ post, points, creator }, index) => {
      const value = points - (seen.get(creator) ?? 0) * 0.8 - (creator === before ? 60 : 0) - (post.rank_boosted && posts.length - boostAt < 4 ? 20 : 0) + (post.rank_pinned ? 200 : 0);
      if (value > top) { best = index; top = value; }
    });
    const { post, creator } = left.splice(best, 1)[0]!;
    if (post.rank_boosted) boostAt = posts.length;
    seen.set(creator, (seen.get(creator) ?? 0) + 1); before = creator;
    posts.push({ ...Object.fromEntries(Object.entries(post).filter(([key]) => !key.startsWith("rank_"))), ...(post.rank_trend === "UP" ? { trending: true } : {}) });
  }
  return { posts, nextCursor: rows.length > limit && last ? nextReachCursor(at, last) : null };
}
