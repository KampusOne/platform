import { sql } from "drizzle-orm";
import { recordAudit } from "./audit";
import { database, firstRow } from "./database";
import { AppError } from "./errors";
import type { Bindings } from "../types";

/** What staff may do to the order of the feed. The dashboard and Noah both use these, and every change is audited. */
export type Actor = { env: Bindings; id: string; scope: string | null };
const inScope = (scope: string | null, column: ReturnType<typeof sql>) => sql`(${scope}::uuid is null or ${column}=${scope}::uuid)`;
export type PostCard = { id: string; author_id: string | null; author: string; title: string; school: string; school_id: string; everywhere: boolean; viewers: number; people: number };

/** A live post inside the actor's schools, with the number of people who are allowed to see it. */
export async function livePost(actor: Actor, postId: string) {
  const post = firstRow(await database(actor.env).execute<PostCard>(sql`
    select p.id,p.author_user_id author_id,coalesce(a.display_name,(select src.name from public.content_sources src where src.id=p.source_id),'Campus publisher') author,left(coalesce(nullif(p.title,''),p.body,'Post'),120) title,u.name school,p.university_id school_id,coalesce(p.audience->>'visibility','')='PUBLIC' everywhere,
      (select count(*)::int from public.feed_post_views v where v.post_id=p.id and v.user_id is distinct from p.author_user_id) viewers,
      (select count(*)::int from public.users x join public.profiles y on y.user_id=x.id and y.deleted_at is null where x.deleted_at is null and x.status::text='ACTIVE' and x.id is distinct from p.author_user_id and (coalesce(p.audience->>'visibility','')='PUBLIC' or y.university_id=p.university_id)) people
    from public.feed_posts p join public.universities u on u.id=p.university_id left join public.profiles a on a.user_id=p.author_user_id
    where p.id=${postId}::uuid and p.status in ('PUBLISHED','CORRECTED') and p.published_at<=now() and ${inScope(actor.scope, sql`p.university_id`)}`));
  if (!post) throw new AppError(404, "NOT_FOUND", "That post is not live, or it belongs to another school.");
  return post;
}

/** Puts a post in front of real people until that many have seen it. It never writes a view that nobody made. */
export async function boostPost(actor: Actor, postId: string, target: number | null, days: number, reason: string) {
  const post = await livePost(actor, postId), wanted = target ?? post.people;
  if (post.people < 1) throw new AppError(409, "CONFLICT", "Nobody else can see this post yet.");
  if (wanted > post.people) throw new AppError(400, "BAD_REQUEST", `${post.people} people can see this post. Choose ${post.people} or fewer.`);
  const saved = firstRow(await database(actor.env).execute<{ id: string; ends_at: string }>(sql`
    insert into app_private.post_boosts(post_id,target,views_before,reason,created_by,ends_at) values(${post.id}::uuid,${wanted},${post.viewers},${reason},${actor.id}::uuid,now()+${days}*interval '1 day')
    on conflict (post_id) where status='ON' do update set target=excluded.target,reason=excluded.reason,created_by=excluded.created_by,ends_at=excluded.ends_at,updated_at=now() returning id,ends_at`));
  await recordAudit(actor.env, { actorUserId: actor.id, universityId: post.school_id, action: "feed.boosted", targetType: "feed_post", targetId: post.id, metadata: { target: wanted, days, reason } });
  return { ...post, boost: saved, target: wanted };
}
export async function stopBoost(actor: Actor, boostId: string) {
  const row = firstRow(await database(actor.env).execute<{ post_id: string; university_id: string }>(sql`update app_private.post_boosts b set status='STOPPED',updated_at=now() from public.feed_posts p where b.id=${boostId}::uuid and b.status='ON' and p.id=b.post_id and ${inScope(actor.scope, sql`p.university_id`)} returning b.post_id,p.university_id`));
  if (!row) throw new AppError(404, "NOT_FOUND", "That boost has ended already.");
  await recordAudit(actor.env, { actorUserId: actor.id, universityId: row.university_id, action: "feed.boost_stopped", targetType: "feed_post", targetId: row.post_id });
}

/** UP keeps a post in Trending, DOWN keeps it out, AUTO lets the numbers decide again. */
export async function setTrend(actor: Actor, postId: string, state: "UP" | "DOWN" | "AUTO", hours: number, reason: string) {
  const post = await livePost(actor, postId), db = database(actor.env);
  if (state === "AUTO") await db.execute(sql`delete from app_private.post_trends where post_id=${post.id}::uuid`);
  else await db.execute(sql`insert into app_private.post_trends(post_id,state,until,reason,actor) values(${post.id}::uuid,${state},now()+${hours}*interval '1 hour',${reason},${actor.id}::uuid) on conflict (post_id) do update set state=excluded.state,until=excluded.until,reason=excluded.reason,actor=excluded.actor,updated_at=now()`);
  await recordAudit(actor.env, { actorUserId: actor.id, universityId: post.school_id, action: "feed.trend_" + state.toLowerCase(), targetType: "feed_post", targetId: post.id, metadata: { hours, reason } });
  return post;
}

/** Fixes the reach level of a creator, or hands it back to the nightly count with null. */
export async function setReach(actor: Actor, userId: string, level: number | null, days: number | null, reason: string) {
  const person = firstRow(await database(actor.env).execute<{ id: string; name: string; school: string | null }>(sql`
    with target as (select u.id,p.display_name name,p.university_id school from public.users u join public.profiles p on p.user_id=u.id where u.id=${userId}::uuid and u.deleted_at is null and ${inScope(actor.scope, sql`p.university_id`)}),
    saved as (insert into app_private.creator_reach(user_id,fixed,fixed_until,fixed_reason,fixed_by) select id,${level}::smallint,case when ${level}::int is null or ${days}::int is null then null else now()+${days}*interval '1 day' end,${level === null ? null : reason},${actor.id}::uuid from target
      on conflict (user_id) do update set fixed=excluded.fixed,fixed_until=excluded.fixed_until,fixed_reason=excluded.fixed_reason,fixed_by=excluded.fixed_by,updated_at=now() returning user_id)
    select target.* from target join saved on saved.user_id=target.id`));
  if (!person) throw new AppError(404, "NOT_FOUND", "That account is not in your schools.");
  await recordAudit(actor.env, { actorUserId: actor.id, universityId: person.school, action: level === null ? "feed.reach_automatic" : "feed.reach_fixed", targetType: "user", targetId: person.id, metadata: { level, days, reason } });
  return person;
}

export type TrendRow = { id: string; title: string; author: string; author_id: string | null; school: string; image: string | null; rising: number; likes: number; commenters: number; reposts: number; viewers: number; published_at: string; state: string | null; until: string | null };
/** What rises now, for staff: also the posts that somebody holds up or down. */
export const trendingNow = (env: Bindings, scope: string | null, limit = 30) => database(env).execute<TrendRow>(sql`
  select p.id,left(coalesce(nullif(p.title,''),p.body,'Post'),140) title,coalesce(a.display_name,(select src.name from public.content_sources src where src.id=p.source_id),'Campus publisher') author,p.author_user_id author_id,u.name school,case when p.audience->>'mediaType' like 'video%' then null else p.image_url end image,
    round(coalesce(h.rising,0)::numeric,1)::float8 rising,coalesce(h.likes,0) likes,coalesce(h.commenters,0) commenters,coalesce(h.reposts,0) reposts,coalesce(h.viewers,0) viewers,p.published_at,t.state,t.until
  from public.feed_posts p join public.universities u on u.id=p.university_id left join app_private.post_heat h on h.post_id=p.id left join app_private.post_trends t on t.post_id=p.id and t.until>now() left join public.profiles a on a.user_id=p.author_user_id
  where p.status in ('PUBLISHED','CORRECTED') and (t.state is not null or (h.rising>0 and p.published_at>now()-interval '10 days')) and ${inScope(scope, sql`p.university_id`)}
  order by coalesce(t.state,'')='UP' desc,coalesce(t.state,'')='DOWN',h.rising desc nulls last,p.published_at desc limit ${limit}`).then((result) => result.rows);
