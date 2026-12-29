import { Hono, type Context } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { resolveAdminScope } from "../lib/admin-access";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { id, input } from "../lib/input";
import { currentUser, requireAuth } from "../middleware/auth";
import type { Bindings, Variables } from "../types";

type AppContext = Context<{ Bindings: Bindings; Variables: Variables }>;
/** Staff tools. Mounted under /v1/admin, which authenticates and checks content.manage. */
export const feedControlRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
/** A student's own decisions and appeals. */
export const feedAppealRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const reason = z.string().trim().min(5).max(600);
const version = z.number().int().min(0).max(2147483646);
const unavailable = () => new AppError(503, "PROVIDER_UNAVAILABLE", "This Feed tool is not enabled here.");
const conflict = () => new AppError(409, "CONFLICT", "The post or decision changed. Reload it and review the latest details.");
const scopeOf = (c: AppContext) => resolveAdminScope(c.env, currentUser(c), c.req.query("universityId"), "content.manage");
export const feedControlFlags = (env: Bindings) => ({
  promotions: env.FEED_SPOTLIGHT_ENABLED === "true" && env.FEED_DISCOVERY_V2 === "true",
  review: env.FEED_REVIEW_ENABLED === "true",
  ai: env.FEED_REVIEW_ENABLED === "true" && env.FEED_AI_REVIEW_ENABLED === "true" && !!env.AI,
});
export function sharedPostId(value: string) {
  const link = /^https:\/\/(?:links\.)?kampusone\.app\/s\/post\/([\da-f-]{36})\/?(?:\?[^#]*)?$/i.exec(value.trim());
  return id(link?.[1] ?? value.trim());
}

feedControlRoutes.get("/", async (c) => {
  const scope = await scopeOf(c), enabled = feedControlFlags(c.env);
  if (!enabled.review && !enabled.promotions) return c.json({ enabled, cases: [], history: [], highlights: [] });
  const db = database(c.env);
  const [cases, history, highlights] = await Promise.all([
    db.execute(sql`
      with queue as (
        select r.post_id,r.state,r.reason,r.updated_at,left(p.title,90) as title
        from app_private.feed_cases r join public.feed_posts p on p.id=r.post_id
        where (${scope}::uuid is null or r.institution_id=${scope}::uuid)
          and ((r.state in ('APPEALED','REMOVED') and p.updated_at=r.held_at)
            or (r.state='FLAGGED' and p.status in ('PUBLISHED','CORRECTED')))
        union all
        select p.id,'REPORTED',count(*)||case when count(*)=1 then ' open report' else ' open reports' end,min(r.created_at),left(p.title,90)
        from public.feed_reports r join public.feed_posts p on p.id=r.post_id and p.university_id=r.institution_id
        where r.status='OPEN' and p.status in ('PUBLISHED','CORRECTED') and (${scope}::uuid is null or r.institution_id=${scope}::uuid)
          and not exists(select 1 from app_private.feed_cases f where f.post_id=p.id and f.state='FLAGGED')
        group by p.id,p.title
      ) select * from queue order by case state when 'APPEALED' then 0 when 'FLAGGED' then 1 when 'REPORTED' then 2 else 3 end,updated_at limit 60`),
    db.execute(sql`
      select h.post_id,h.action,h.revision,h.tier,h.reason,h.created_at,h.expires_at,h.actor_id,
        coalesce(a.display_name,a.username,case when h.actor_id is null then 'Automatic review' else 'Account' end) as actor
      from app_private.feed_control_history h left join public.profiles a on a.user_id=h.actor_id
      where (${scope}::uuid is null or h.institution_id=${scope}::uuid)
      order by h.id desc limit 50`),
    db.execute(sql`
      select distinct on (h.post_id,h.action) h.post_id,h.action,h.tier,h.expires_at,p.title
      from app_private.feed_control_history h join public.feed_posts p on p.id=h.post_id
      left join app_private.feed_spotlight s on s.creator_id=h.creator_id and s.institution_id=h.institution_id
      left join app_private.feed_pins pin on pin.post_id=h.post_id
      where (${scope}::uuid is null or h.institution_id=${scope}::uuid) and h.expires_at>now()
        and ((h.action='PIN' and pin.revision=h.revision and pin.expires_at>now())
          or (h.action='SPOTLIGHT' and s.revision=h.revision and s.tier>0))
      order by h.post_id,h.action,h.id desc limit 60`),
  ]);
  return c.json({ enabled, cases: cases.rows, history: history.rows, highlights: highlights.rows });
});

feedControlRoutes.get("/preview", async (c) => {
  const scope = await scopeOf(c), enabled = feedControlFlags(c.env);
  if (!enabled.review && !enabled.promotions) throw unavailable();
  const postId = sharedPostId(c.req.query("link") ?? "");
  const post = firstRow(await database(c.env).execute(sql`
    select p.id,p.status,p.title,p.body,p.published_at,p.audience->>'visibility' as visibility,
      p.author_user_id,coalesce(a.display_name,a.username,'Campus publisher') as author,u.name as campus,
      coalesce(r.revision,0) as review_version,r.state,r.reason,r.appeal,r.response,
      coalesce(pin.revision,0) as pin_version,pin.expires_at>now() as pinned,pin.global_reach,
      coalesce(s.revision,0) as tier_version,case when s.expires_at>now() then s.tier else 0 end as tier,
      s.expires_at as tier_expiry,
      array(select left(reports.reason,600) from public.feed_reports reports
        where reports.post_id=p.id and reports.institution_id=p.university_id and reports.status='OPEN'
        order by reports.created_at limit 10) as reports
    from public.feed_posts p join public.universities u on u.id=p.university_id
    left join public.profiles a on a.user_id=p.author_user_id and a.deleted_at is null
    left join app_private.feed_cases r on r.post_id=p.id
    left join app_private.feed_pins pin on pin.post_id=p.id
    left join app_private.feed_spotlight s on s.creator_id=p.author_user_id and s.institution_id=p.university_id
    where p.id=${postId}::uuid and (${scope}::uuid is null or p.university_id=${scope}::uuid)
      and p.published_at<=now() and (p.status in ('PUBLISHED','CORRECTED') or
        (p.status='ARCHIVED' and r.state in ('REMOVED','APPEALED','UPHELD') and p.updated_at=r.held_at))`));
  if (!post) throw new AppError(404, "NOT_FOUND", "No accessible post matches that link.");
  return c.json({ post, global: scope === null });
});

feedControlRoutes.post("/decide", async (c) => {
  const scope = await scopeOf(c), enabled = feedControlFlags(c.env);
  const decision = await input(c, z.object({
    postId: z.string().uuid(), reason, version,
    tier: z.number().int().min(0).max(5).default(0), hours: z.number().int().min(1).max(720).default(24),
    action: z.enum(["PIN", "UNPIN", "SPOTLIGHT", "REMOVE", "RESTORE", "CLEAR", "UPHOLD"]),
  }).strict() as z.ZodType<{ postId: string; reason: string; version: number; tier: number; hours: number; action: string }>);
  if (["PIN", "UNPIN", "SPOTLIGHT"].includes(decision.action) ? !enabled.promotions : !enabled.review) throw unavailable();
  const result = firstRow(await database(c.env).execute<{ revision: number | null }>(sql`
    select app_private.feed_decide(${currentUser(c).id}::uuid,${scope}::uuid,${decision.postId}::uuid,
      ${decision.action},${decision.version},${decision.reason},${decision.tier},${decision.hours}) as revision`));
  if (!result?.revision) throw conflict();
  return c.json(result);
});

feedAppealRoutes.get("/appeals", requireAuth, async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (!feedControlFlags(c.env).review) throw unavailable();
  const user = currentUser(c), selected = c.req.query("id") ? id(c.req.query("id")!) : null;
  const decisions = await database(c.env).execute(sql`
    select r.post_id,r.revision,r.state,r.reason,r.appeal,r.response,r.updated_at,left(p.body,240) as excerpt
    from app_private.feed_cases r join public.feed_posts p on p.id=r.post_id
    where p.author_user_id=${user.id}::uuid and p.university_id=r.institution_id
      and r.state in ('REMOVED','APPEALED','UPHELD','RESTORED')
      and (p.updated_at=r.held_at or r.state='RESTORED' and p.status in ('PUBLISHED','CORRECTED'))
    order by (p.id=${selected}::uuid) desc,r.updated_at desc limit 50`);
  return c.json({ decisions: decisions.rows });
});

feedAppealRoutes.post("/appeals/:id", requireAuth, async (c) => {
  c.header("Cache-Control", "private, no-store");
  if (!feedControlFlags(c.env).review) throw unavailable();
  const user = currentUser(c), appeal = await input(c, z.object({ reason, version }).strict());
  const result = firstRow(await database(c.env).execute<{ revision: number | null }>(sql`
    select app_private.feed_decide(${user.id}::uuid,null,${id(c.req.param("id"))}::uuid,
      'APPEAL',${appeal.version},${appeal.reason}) as revision`));
  if (!result?.revision) throw conflict();
  return c.json(result);
});
