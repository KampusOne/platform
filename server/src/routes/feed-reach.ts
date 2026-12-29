import { Hono, type Context } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { resolveAdminScope } from "../lib/admin-access";
import { database } from "../lib/database";
import { boostPost, livePost, setReach, setTrend, stopBoost, trendingNow, type Actor } from "../lib/feed-staff";
import { id, input } from "../lib/input";
import { currentUser } from "../middleware/auth";
import type { Bindings, Variables } from "../types";
import { sharedPostId } from "./feed-control";

type AppContext = Context<{ Bindings: Bindings; Variables: Variables }>;
/** Reach levels, boosts and trends. Mounted under /v1/admin/feed-control, which checks content.manage. */
export const feedReachRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const actorOf = async (c: AppContext): Promise<Actor> => ({ env: c.env, id: currentUser(c).id, scope: await resolveAdminScope(c.env, currentUser(c), c.req.query("universityId"), "content.manage") });
const reason = z.string().trim().min(3).max(500), whole = (low: number, high: number) => z.number().int().min(low).max(high);

feedReachRoutes.get("/trending", async (c) => { const actor = await actorOf(c); return c.json({ posts: await trendingNow(c.env, actor.scope) }); });
feedReachRoutes.post("/trending/:id", async (c) => {
  const actor = await actorOf(c), value = await input(c, z.object({ state: z.enum(["UP", "DOWN", "AUTO"]), hours: whole(1, 720).default(48), reason: reason.default("Chosen by staff") }).strict() as z.ZodType<{ state: "UP" | "DOWN" | "AUTO"; hours: number; reason: string }>);
  return c.json({ post: await setTrend(actor, id(c.req.param("id")), value.state, value.hours, value.reason) });
});

feedReachRoutes.get("/boosts", async (c) => {
  const actor = await actorOf(c), rows = await database(c.env).execute(sql`
    select b.id,b.post_id,b.target,b.reached,b.status,b.reason,b.starts_at,b.ends_at,left(coalesce(nullif(p.title,''),p.body,'Post'),120) title,coalesce(a.display_name,(select src.name from public.content_sources src where src.id=p.source_id),'Campus publisher') author,u.name school,s.display_name staff
    from app_private.post_boosts b join public.feed_posts p on p.id=b.post_id join public.universities u on u.id=p.university_id left join public.profiles a on a.user_id=p.author_user_id left join public.profiles s on s.user_id=b.created_by
    where (${actor.scope}::uuid is null or p.university_id=${actor.scope}::uuid) order by (b.status='ON') desc,b.starts_at desc limit 60`);
  return c.json({ boosts: rows.rows });
});
/** The post behind a link or an ID, with how many people can see it. */
feedReachRoutes.get("/post", async (c) => c.json({ post: await livePost(await actorOf(c), sharedPostId(c.req.query("link") ?? "")) }));
feedReachRoutes.post("/boosts", async (c) => {
  const actor = await actorOf(c), value = await input(c, z.object({ link: z.string().trim().min(10).max(300), people: whole(1, 1000000).nullable().default(null), days: whole(1, 14).default(3), reason }).strict() as z.ZodType<{ link: string; people: number | null; days: number; reason: string }>);
  return c.json(await boostPost(actor, sharedPostId(value.link), value.people, value.days, value.reason), 201);
});
feedReachRoutes.post("/boosts/:id/stop", async (c) => { await stopBoost(await actorOf(c), id(c.req.param("id"))); return c.json({ ok: true }); });

feedReachRoutes.get("/reach", async (c) => {
  const actor = await actorOf(c), q = (c.req.query("q") ?? "").trim().replace(/^@/, "").slice(0, 80), like = `%${q.replace(/[\\%_]/g, "\\$&")}%`, level = Math.min(10, Math.max(0, Number(c.req.query("level")) || 0)), page = Math.min(500, Math.max(1, Number(c.req.query("page")) || 1)), size = 40;
  const now = sql`case when r.fixed is not null and (r.fixed_until is null or r.fixed_until>now()) then r.fixed else r.level end`;
  const [people, levels] = await Promise.all([
    database(c.env).execute(sql`
      select p.user_id id,p.display_name name,p.username,p.profile_image_url image,coalesce(p.public_badge_verified,false) verified,u.name school,coalesce(${now},7)::int level,r.level::int earned,round(coalesce(r.score,0)::numeric,1)::float8 score,coalesce(r.parts,'{}'::jsonb) parts,
        (r.fixed is not null and (r.fixed_until is null or r.fixed_until>now())) is true fixed,r.fixed_until,r.fixed_reason,r.updated_at,count(*) over()::int total
      from public.profiles p join public.users x on x.id=p.user_id and x.deleted_at is null left join public.universities u on u.id=p.university_id left join app_private.creator_reach r on r.user_id=p.user_id
      where p.deleted_at is null and (${actor.scope}::uuid is null or p.university_id=${actor.scope}::uuid) and (${q === ""} and r.user_id is not null or ${q !== ""} and (p.display_name ilike ${like} or p.username ilike ${like})) and (${level}=0 or coalesce(${now},7)=${level})
      order by coalesce(${now},7),coalesce(r.score,0) desc,p.user_id limit ${size} offset ${(page - 1) * size}`),
    database(c.env).execute(sql`select ${now}::int level,count(*)::int people from app_private.creator_reach r join public.profiles p on p.user_id=r.user_id where p.deleted_at is null and (${actor.scope}::uuid is null or p.university_id=${actor.scope}::uuid) group by 1 order by 1`),
  ]);
  return c.json({ people: people.rows, total: Number((people.rows[0] as { total?: number } | undefined)?.total ?? 0), page, size, levels: levels.rows });
});
feedReachRoutes.post("/reach/:id", async (c) => {
  const actor = await actorOf(c), value = await input(c, z.object({ level: whole(1, 10).nullable(), days: whole(1, 365).nullable().default(null), reason }).strict() as z.ZodType<{ level: number | null; days: number | null; reason: string }>);
  return c.json({ person: await setReach(actor, id(c.req.param("id")), value.level, value.days, value.reason) });
});
