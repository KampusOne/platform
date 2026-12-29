import { Hono } from "hono";
import { sql, type SQL } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { adminAccess, resolveAdminScope } from "../lib/admin-access";
import { recordAudit } from "../lib/audit";
import { database, firstRow } from "../lib/database";
import { batch } from "../lib/database-batch";
import { AppError } from "../lib/errors";
import { id, input } from "../lib/input";
import { insightPeriod } from "../lib/insights";
import { setting } from "../lib/platform-settings";
import { currentUser } from "../middleware/auth";
import { cloudSpeech, encoded, voiceService } from "../services/kira-studio";
import { expressivePaused, expressiveVoice, reserveVoice } from "../services/kira-voice";
import type { Bindings, Variables } from "../types";
import type { Context } from "hono";

/**
 * Lists for the staff dashboard: searchable, one page at a time, one database trip each.
 * Mounted under /v1/admin, which signs the person in and checks the permission for the path.
 */
export const deskRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
type AppContext = Context<{ Bindings: Bindings; Variables: Variables }>;
const size = 40;
const scopeOf = (c: AppContext, permission: string) => resolveAdminScope(c.env, currentUser(c), c.req.query("universityId"), permission);
const pageOf = (c: AppContext) => Math.max(1, Math.min(5_000, Math.trunc(Number(c.req.query("page"))) || 1));
/** Every typed word must appear somewhere, in any order. */
const words = (value: string | undefined) => (value ?? "").trim().slice(0, 120).split(/\s+/).filter(Boolean).slice(0, 6).map((word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`);
const matches = (text: SQL, value: string | undefined) => { const parts = words(value); return parts.length ? sql`${text} ilike all(${sql.param(parts)}::text[])` : sql`true`; };
async function list(c: AppContext, source: SQL, order: SQL) {
  const page = pageOf(c);
  const result = firstRow(await database(c.env).execute<{ rows: unknown[] | null; total: number }>(sql`with found as (${source}), shown as (select * from found order by ${order} limit ${size} offset ${(page - 1) * size})
    select (select jsonb_agg(to_jsonb(shown)) from shown) rows,(select count(*)::int from found) total`));
  return { rows: result?.rows ?? [], total: result?.total ?? 0, page, size };
}

const kinds = ["all", "students", "sellers", "staff", "paying", "restricted", "unverified"] as const;
deskRoutes.get("/desk/people", async (c) => {
  const scope = await scopeOf(c, "users.view"), kind = z.enum(kinds).catch("all").parse(c.req.query("kind")), sort = z.enum(["new", "seen", "name"]).catch("new").parse(c.req.query("sort"));
  const only = { all: sql`true`, students: sql`not exists(select 1 from public.agent_profiles a where a.user_id=u.id) and not exists(select 1 from app_private.staff_access s where s.user_id=u.id)`, sellers: sql`exists(select 1 from public.agent_profiles a where a.user_id=u.id)`,
    staff: sql`(exists(select 1 from app_private.staff_access s where s.user_id=u.id and s.status='ACTIVE') or exists(select 1 from public.operator_roles r where r.user_id=u.id))`, paying: sql`plan.tier is not null`,
    restricted: sql`(u.status<>'ACTIVE' or ban.kind is not null)`, unverified: sql`u.email_verified_at is null` }[kind];
  const order = { new: sql`joined desc,id`, seen: sql`seen desc nulls last,id`, name: sql`name nulls last,id` }[sort];
  return c.json(await list(c, sql`select u.id,u.email,p.display_name name,p.username,p.profile_image_url photo,p.university_id "schoolId",s.name school,p.current_level level,u.status::text status,ban.kind restriction,
      p.verification_status::text verification,coalesce(p.public_badge_verified,false) badge,plan.tier plan,u.email_verified_at is not null confirmed,u.created_at at time zone 'UTC' joined,u.last_login_at at time zone 'UTC' seen,
      (select array_agg(distinct a.agent_type) from public.agent_profiles a where a.user_id=u.id and a.status='ACTIVE') sells
    from public.users u left join public.profiles p on p.user_id=u.id and p.deleted_at is null left join public.universities s on s.id=p.university_id
      left join lateral (select kind from public.account_restrictions r where r.user_id=u.id and r.revoked_at is null and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()) order by r.starts_at desc limit 1) ban on true
      left join lateral (select tier from (select a.tier from app_private.ai_subscriptions a where a.user_id=u.id and a.status='ACTIVE' and a.current_period_end>now() union all select g.tier from app_private.plan_gifts g where g.user_id=u.id and g.ended_at is null and g.ends_at>now()) t order by tier='pro' desc limit 1) plan on true
    where u.deleted_at is null and (${scope}::uuid is null or p.university_id=${scope}::uuid) and ${only} and ${matches(sql`concat_ws(' ',u.email,p.display_name,p.username,p.matriculation_number)`, c.req.query("q"))}`, order));
});

/** Everything about one person that is not on their public profile. The view itself is recorded. */
deskRoutes.get("/desk/people/:id", async (c) => {
  const target = id(c.req.param("id")), user = currentUser(c), access = await adminAccess(c.env, user), money = access.permissions.includes("finance.view");
  const [basic, more] = await batch<[{ id: string; school: string | null }[], Record<string, unknown>[]]>(c.env, [
    sql`select u.id,p.university_id school from public.users u left join public.profiles p on p.user_id=u.id where u.id=${target}::uuid and u.deleted_at is null`,
    sql`select jsonb_build_object('id',u.id,'email',u.email,'status',u.status,'joined',u.created_at at time zone 'UTC','seen',u.last_login_at at time zone 'UTC','confirmed',u.email_verified_at is not null,'name',p.display_name,'username',p.username,'photo',p.profile_image_url,
          'schoolId',p.university_id,'school',s.name,'faculty',f.name,'department',d.name,'level',p.current_level,'matric',p.matriculation_number,'biography',p.biography,'verification',p.verification_status,'badge',coalesce(p.public_badge_verified,false),'badgeKind',coalesce(to_jsonb(p)->>'public_badge_kind','STANDARD'),
          'birthDate',to_jsonb(p)->'settings'->>'birthDate') person,
      (select jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'reason',r.reason,'from',r.starts_at,'until',r.ends_at,'ended',r.revoked_at) order by r.starts_at desc) from (select * from public.account_restrictions where user_id=u.id order by starts_at desc limit 20) r) restrictions,
      (select jsonb_agg(jsonb_build_object('id',a.id,'type',a.agent_type,'name',a.display_name,'status',a.status) order by a.created_at) from public.agent_profiles a where a.user_id=u.id) sells,
      (select jsonb_agg(jsonb_build_object('id',a.id,'type',a.agent_type,'status',a.status,'at',a.submitted_at) order by a.submitted_at desc) from public.agent_applications a where a.user_id=u.id) applications,
      (select jsonb_agg(jsonb_build_object('id',o.id,'title',o.title,'status',o.status,'at',o.created_at) order by o.created_at desc) from (select * from public.feed_posts where author_user_id=u.id order by created_at desc limit 12) o) posts,
      (select jsonb_build_object('tier',a.tier,'until',a.current_period_end,'paid',true) from app_private.ai_subscriptions a where a.user_id=u.id and a.status='ACTIVE' and a.current_period_end>now()) plan,
      (select jsonb_build_object('id',g.id,'tier',g.tier,'until',g.ends_at,'reason',g.reason) from app_private.plan_gifts g where g.user_id=u.id and g.ended_at is null and g.ends_at>now() order by g.ends_at desc limit 1) gift,
      (select jsonb_build_object('requests',count(*)::int,'likes',count(*) filter(where result->'feedback'->>'rating'='like')::int,'dislikes',count(*) filter(where result->'feedback'->>'rating'='dislike')::int,'last',max(created_at)) from app_private.ai_requests where user_id=u.id and created_at>now()-interval '30 days') kira,
      (select jsonb_build_object('minutes',coalesce(sum(seconds),0)::int/60,'last',max(ended_at)) from app_private.foreground_usage_samples where user_id=u.id and ended_at>now()-interval '30 days') time,
      (select jsonb_agg(capability) from app_private.publishing_capabilities where user_id=u.id and revoked_at is null) capabilities,
      (select jsonb_build_object('current',current_days,'longest',longest_days) from public.user_streaks where user_id=u.id) streak,
      (select count(*)::int from public.feed_reports r join public.feed_posts o on o.id=r.post_id where o.author_user_id=u.id) reports,
      (select jsonb_agg(jsonb_build_object('id',t.id,'subject',t.subject,'status',t.status,'at',t.created_at) order by t.created_at desc) from (select * from public.support_requests where user_id=u.id order by created_at desc limit 6) t) support,
      case when ${money} then (select jsonb_build_object('spent',coalesce(sum(gross_kobo) filter(where buyer_id=u.id),0),'purchases',count(*) filter(where buyer_id=u.id),'sold',coalesce(sum(gross_kobo) filter(where seller_id=u.id),0),'sales',count(*) filter(where seller_id=u.id)) from app_private.paid_sales where buyer_id=u.id or seller_id=u.id) end money,
      case when ${money} then (select jsonb_agg(to_jsonb(x)) from (select kind,item,gross_kobo gross,paid_at at,buyer_id=u.id bought from app_private.paid_sales where buyer_id=u.id or seller_id=u.id order by paid_at desc limit 12) x) end payments,
      exists(select 1 from public.operator_roles r where r.user_id=u.id and r.role='PLATFORM_ADMIN') owner,exists(select 1 from app_private.staff_access a where a.user_id=u.id and a.status='ACTIVE') staff
    from public.users u left join public.profiles p on p.user_id=u.id left join public.universities s on s.id=p.university_id left join public.faculties f on f.id=p.faculty_id left join public.departments d on d.id=p.department_id where u.id=${target}::uuid and u.deleted_at is null`,
  ]);
  if (!basic[0]) throw new AppError(404, "NOT_FOUND", "This account does not exist any more.");
  await resolveAdminScope(c.env, user, basic[0].school ?? undefined, "users.view");
  if (!basic[0].school && !access.allUniversities) throw new AppError(403, "FORBIDDEN", "This person has not chosen a school yet.");
  await recordAudit(c.env, { actorUserId: user.id, universityId: basic[0].school, action: "user.record.viewed", targetType: "user", targetId: target, requestId: c.get("requestId") });
  return c.json(more[0] ?? {});
});
deskRoutes.patch("/desk/people/:id", async (c) => {
  const user = currentUser(c), target = id(c.req.param("id"));
  const change = await input(c, z.object({ name: z.string().trim().min(2).max(120), username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,30}$/), level: z.string().trim().max(80), biography: z.string().trim().max(300), reason: z.string().trim().min(5).max(600) }).strict(), { username: "Username (letters, numbers and _)" });
  const found = firstRow(await database(c.env).execute<{ school: string | null; name: string | null; username: string | null; level: string | null; owner: boolean }>(sql`select p.university_id school,p.display_name name,p.username,p.current_level::text level,exists(select 1 from public.operator_roles r where r.user_id=p.user_id and r.role='PLATFORM_ADMIN') owner from public.profiles p where p.user_id=${target}::uuid and p.deleted_at is null`));
  if (!found) throw new AppError(404, "NOT_FOUND", "This account has no profile yet.");
  await resolveAdminScope(c.env, user, found.school ?? undefined, "users.manage");
  if (found.owner && user.id !== target && !user.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Only a platform administrator can change this account.");
  const [first = "", ...rest] = change.name.split(/\s+/);
  const saved = await database(c.env).execute(sql`update public.profiles set display_name=${change.name},first_name=${first.slice(0, 60)},last_name=${rest.join(" ").slice(0, 60)},username=${change.username},current_level=${change.level},biography=${change.biography},updated_at=now()
    where user_id=${target}::uuid and not exists(select 1 from public.profiles o where lower(o.username)=${change.username} and o.user_id<>${target}::uuid and o.deleted_at is null) returning user_id`);
  if (!saved.rows.length) throw new AppError(409, "CONFLICT", "Someone else already uses that username.");
  await recordAudit(c.env, { actorUserId: user.id, universityId: found.school, action: "user.profile.changed", targetType: "user", targetId: target, requestId: c.get("requestId"), metadata: { reason: change.reason, before: { name: found.name, username: found.username, level: found.level }, after: { name: change.name, username: change.username, level: change.level } } });
  return c.json({ saved: true });
});
/** A free plan for a person: for a complaint, a prize or a tester. It never touches money records. */
deskRoutes.post("/desk/people/:id/plan", async (c) => {
  const user = currentUser(c), target = id(c.req.param("id"));
  if (!user.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Only a platform administrator can give a plan.");
  const gift = await input(c, z.object({ tier: z.enum(["standard", "pro"]).nullable(), days: z.number().int().min(1).max(366).default(30), reason: z.string().trim().min(5).max(600) }).strict() as z.ZodType<{ tier: "standard" | "pro" | null; days: number; reason: string }>);
  const saved = firstRow(await database(c.env).execute<{ until: string | null }>(sql`with ended as (update app_private.plan_gifts set ended_at=now() where user_id=${target}::uuid and ended_at is null and ends_at>now() returning id),
      given as (insert into app_private.plan_gifts(user_id,tier,ends_at,reason,given_by) select u.id,${gift.tier},now()+make_interval(days=>${gift.days}),${gift.reason},${user.id}::uuid from public.users u where u.id=${target}::uuid and u.deleted_at is null and ${gift.tier}::text is not null returning user_id,ends_at),
      told as (insert into public.in_app_notifications(user_id,title,body,path,dedupe_key) select user_id,${`You have Kira ${gift.tier === "pro" ? "Pro" : "Standard"} for ${gift.days} days`},'Campus One added it to your account at no cost.','/ai','plan-gift:'||gen_random_uuid() from given returning id)
    select (select ends_at from given) until,(select count(*) from ended) ended,(select count(*) from told) told`));
  if (gift.tier && !saved?.until) throw new AppError(404, "NOT_FOUND", "This account does not exist any more.");
  await recordAudit(c.env, { actorUserId: user.id, action: gift.tier ? "plan.given" : "plan.gift.ended", targetType: "user", targetId: target, requestId: c.get("requestId"), metadata: gift });
  return c.json({ until: saved?.until ?? null });
});

deskRoutes.get("/desk/products", async (c) => {
  const scope = await scopeOf(c, "marketplace.view"), state = z.enum(["SUBMITTED", "PUBLISHED", "NEEDS_CORRECTION", "REJECTED", "ALL"]).catch("SUBMITTED").parse(c.req.query("state"));
  return c.json(await list(c, sql`select p.id,p.name,p.description,p.category,p.price_kobo price,p.stock_quantity stock,p.image_url image,p.image_urls images,p.status,p.moderation_note note,p.submitted_at submitted,p.reviewed_at reviewed,p.listing_revision revision,p.package_weight_grams weight,p.preparation_minutes minutes,
      a.display_name seller,a.user_id "sellerId",s.name school,(select coalesce(sum(i.quantity),0)::int from public.order_items i join public.orders o on o.id=i.order_id and o.status not in ('PENDING_PAYMENT','CANCELLED') where i.product_id=p.id) sold
    from public.vendor_products p left join public.agent_profiles a on a.id=p.vendor_profile_id left join public.universities s on s.id=p.university_id
    where (${scope}::uuid is null or p.university_id=${scope}::uuid) and (${state}='ALL' or p.status=${state}) and ${matches(sql`concat_ws(' ',p.name,p.category,a.display_name)`, c.req.query("q"))}`, sql`submitted desc nulls last,id`));
});
deskRoutes.get("/desk/stores", async (c) => {
  const scope = await scopeOf(c, "marketplace.view"), state = z.enum(["SUBMITTED", "APPROVED", "NEEDS_CORRECTION", "SUSPENDED", "ALL"]).catch("ALL").parse(c.req.query("state"));
  return c.json(await list(c, sql`select f.vendor_profile_id id,f.display_name name,f.description,f.status,f.contact_phone_e164 phone,f.pickup_location pickup,f.pickup_instructions instructions,f.opening_hours hours,f.default_preparation_minutes minutes,f.review_note note,f.submitted_at submitted,f.updated_at updated,
      a.user_id "ownerId",u.email,s.name school,(select count(*)::int from public.vendor_products p where p.vendor_profile_id=f.vendor_profile_id and p.status='PUBLISHED') products
    from public.vendor_storefronts f join public.agent_profiles a on a.id=f.vendor_profile_id join public.users u on u.id=a.user_id left join public.universities s on s.id=f.university_id
    where (${scope}::uuid is null or f.university_id=${scope}::uuid) and (${state}='ALL' or f.status=${state}) and ${matches(sql`concat_ws(' ',f.display_name,u.email,f.pickup_location)`, c.req.query("q"))}`, sql`status='SUBMITTED' desc,submitted desc nulls last,id`));
});
deskRoutes.get("/desk/categories", async (c) => {
  const scope = await scopeOf(c, "marketplace.view");
  if (!scope) throw new AppError(400, "BAD_REQUEST", "Choose a school to see its product categories.");
  const rows = await database(c.env).execute(sql`select c.id,c.name,c.status,c.listing_rules rules,c.updated_at updated,(select count(*)::int from public.vendor_products p where p.category_id=c.id and p.status='PUBLISHED') products from public.product_categories c where c.university_id=${scope}::uuid order by c.name limit 200`);
  return c.json({ rows: rows.rows });
});
deskRoutes.get("/desk/disputes", async (c) => {
  const scope = await scopeOf(c, "finance.view"), open = c.req.query("state") !== "closed";
  return c.json(await list(c, sql`select d.id,d.category,d.reason,d.status,d.order_id "orderId",d.tutorial_booking_id "bookingId",d.tutorial_purchase_id "purchaseId",d.resolution_code outcome,d.resolution_note note,d.created_at at,d.resolved_at resolved,p.display_name person,u.email,o.total_kobo total,o.status "orderStatus",s.name school
    from public.disputes d join public.users u on u.id=d.opened_by_user_id left join public.profiles p on p.user_id=u.id left join public.orders o on o.id=d.order_id left join public.universities s on s.id=d.university_id
    where (${scope}::uuid is null or d.university_id=${scope}::uuid) and (d.status not in ('RESOLVED','CLOSED'))=${open} and ${matches(sql`concat_ws(' ',d.reason,p.display_name,u.email)`, c.req.query("q"))}`, sql`at desc,id`));
});

const saleNames = ["STORE", "TUTORIAL", "COLLECTION", "WRITING_REPORT", "KIRA"] as const;
deskRoutes.get("/desk/payments", async (c) => {
  const scope = await scopeOf(c, "finance.view"), kind = z.enum(saleNames).nullable().catch(null).parse(c.req.query("kind") || null), period = insightPeriod(c.req.query("period") || "all");
  const page = pageOf(c), found = sql`select s.kind,s.paid_at at,s.item,s.reference,s.gross_kobo gross,s.service_kobo service,s.delivery_kobo delivery,s.buyer_id "buyerId",s.seller_id "sellerId",coalesce(b.display_name,b.username) buyer,coalesce(v.display_name,v.username) seller,u.name school
    from app_private.paid_sales s left join public.profiles b on b.user_id=s.buyer_id left join public.profiles v on v.user_id=s.seller_id left join public.universities u on u.id=s.institution_id
    where (${scope}::uuid is null or s.institution_id=${scope}::uuid) and s.paid_at>=${period.start}::timestamptz and s.paid_at<${period.end}::timestamptz and (${kind}::text is null or s.kind=${kind}) and ${matches(sql`concat_ws(' ',s.item,s.reference,b.display_name,b.username,v.display_name)`, c.req.query("q"))}`;
  const result = firstRow(await database(c.env).execute<{ rows: unknown[] | null; total: number; gross: number; service: number }>(sql`with found as (${found}) select (select jsonb_agg(to_jsonb(x)) from (select * from found order by at desc limit ${size} offset ${(page - 1) * size}) x) rows,count(*)::int total,coalesce(sum(gross),0)::float8 gross,coalesce(sum(service),0)::float8 service from found`));
  return c.json({ rows: result?.rows ?? [], total: result?.total ?? 0, gross: result?.gross ?? 0, service: result?.service ?? 0, page, size });
});
deskRoutes.get("/desk/payment-events", async (c) => {
  const scope = await scopeOf(c, "finance.view"), all = c.req.query("state") === "all";
  return c.json(await list(c, sql`select e.id,e.provider,e.provider_reference reference,e.event_type event,e.amount_kobo amount,e.state,e.resource_type kind,e.resource_id "resourceId",e.review_reason why,e.resolution_code outcome,e.resolution_note note,e.received_at at,e.resolved_at resolved,s.name school
    from public.payment_provider_events e left join public.tutorial_bookings b on e.resource_type='TUTORIAL_BOOKING' and b.id=e.resource_id left join public.orders o on e.resource_type='STORE_ORDER' and o.id=e.resource_id left join app_private.verified_paystack_receipts r on r.provider_reference=e.provider_reference and e.provider='PAYSTACK' left join public.universities s on s.id=coalesce(r.university_id,b.university_id,o.university_id)
    where (${scope}::uuid is null or coalesce(r.university_id,b.university_id,o.university_id)=${scope}::uuid) and (${all} or e.state in ('REQUIRES_REVIEW','RECEIVED')) and ${matches(sql`concat_ws(' ',e.provider_reference,e.event_type,e.review_reason)`, c.req.query("q"))}`, sql`state='REQUIRES_REVIEW' desc,at desc,id`));
});
deskRoutes.get("/desk/subscribers", async (c) => {
  const scope = await scopeOf(c, "finance.view"), ended = c.req.query("state") === "ended";
  return c.json(await list(c, sql`select x.* from (select a.user_id id,p.display_name name,u.email,s.name school,a.tier plan,a.current_period_end until,a.cancel_at_expiry stopping,false gift,a.status='ACTIVE' and a.current_period_end>now() live from app_private.ai_subscriptions a join public.users u on u.id=a.user_id left join public.profiles p on p.user_id=u.id left join public.universities s on s.id=p.university_id where ${scope}::uuid is null or p.university_id=${scope}::uuid
      union all select g.user_id,p.display_name,u.email,s.name,g.tier,coalesce(g.ended_at,g.ends_at),true,true,g.ended_at is null and g.ends_at>now() from app_private.plan_gifts g join public.users u on u.id=g.user_id left join public.profiles p on p.user_id=u.id left join public.universities s on s.id=p.university_id where ${scope}::uuid is null or p.university_id=${scope}::uuid) x
    where x.live<>${ended} and ${matches(sql`concat_ws(' ',x.name,x.email)`, c.req.query("q"))}`, sql`until desc,id`));
});

deskRoutes.get("/desk/audit", async (c) => {
  const scope = await scopeOf(c, "audit.view"), views = c.req.query("views") === "yes";
  return c.json(await list(c, sql`select e.id::text id,e.occurred_at at,e.action,e.target_type "targetType",e.target_id target,e.outcome,e.metadata,coalesce(p.display_name,u.email,'System') person,e.actor_user_id "personId",s.name school
    from app_private.audit_events e left join public.users u on u.id=e.actor_user_id left join public.profiles p on p.user_id=u.id left join public.universities s on s.id=e.university_id
    where (${scope}::uuid is null or e.university_id=${scope}::uuid) and (${views} or e.action not like '%.viewed') and ${matches(sql`concat_ws(' ',replace(e.action,'.',' '),e.action,p.display_name,u.email,e.target_id,e.target_type)`, c.req.query("q"))}`, sql`at desc,id desc`));
});
deskRoutes.get("/desk/system", async (c) => {
  await scopeOf(c, "overview.view");
  const [jobs, counts, days] = await batch<[Record<string, unknown>[], Record<string, unknown>[], Record<string, unknown>[]]>(c.env, [
    sql`select job,job_group "group",last_run_at run,last_ok_at ok,last_failed_at failed,last_error error,duration_ms ms,failures from app_private.job_health order by failures desc,job_group,job`,
    sql`select (select count(*)::int from app_private.push_attempts where created_at>now()-interval '24 hours') pushes,(select count(*)::int from app_private.push_attempts where created_at>now()-interval '24 hours' and status='FAILED') "pushesFailed",
      (select count(*)::int from app_private.push_devices where active) devices,(select count(*)::int from app_private.notification_outbox where state in ('PENDING','PROCESSING')) waiting,(select count(*)::int from app_private.notification_outbox where state='FAILED' and created_at>now()-interval '7 days') "emailsFailed",
      (select count(*)::int from app_private.notification_outbox where channel='EMAIL' and completed_at>now()-interval '24 hours') emails,(select count(*)::int from app_private.ai_requests where created_at>now()-interval '24 hours') kira,(select count(*)::int from app_private.ai_requests where created_at>now()-interval '24 hours' and status='FAILED') "kiraFailed",
      pg_database_size(current_database())::float8 database`,
    sql`select to_char(created_at at time zone 'Africa/Lagos','YYYY-MM-DD') as "day",count(*)::int requests,count(*) filter(where status='FAILED')::int failed from app_private.ai_requests where created_at>now()-interval '14 days' group by 1 order by 1`,
  ]);
  return c.json({ jobs, counts: counts[0] ?? {}, kira: days });
});
/** How quickly Kira answers, what goes wrong, and how much of today's voice allowance is gone. Counts only: never what a student asked. */
deskRoutes.get("/desk/kira", async (c) => {
  await scopeOf(c, "ai.view");
  const [speed, used, saved] = await batch<[Record<string, unknown>[], { used: number }[], { people: number; facts: number }[]]>(c.env, [
    sql`select mode,count(*)::int requests,count(*) filter(where status='FAILED')::int failed,round((percentile_cont(0.5) within group(order by extract(epoch from completed_at-created_at)) filter(where status='COMPLETED' and completed_at is not null))::numeric,1)::float8 typical,
      round((percentile_cont(0.9) within group(order by extract(epoch from completed_at-created_at)) filter(where status='COMPLETED' and completed_at is not null))::numeric,1)::float8 slow from app_private.ai_requests where created_at>now()-interval '7 days' group by mode order by 2 desc`,
    sql`select used from app_private.ai_daily_usage where scope='GLOBAL' and scope_key='VOICE' and day=(now() at time zone 'Africa/Lagos')::date`,
    sql`select count(distinct user_id)::int people,count(*)::int facts from app_private.kira_memories`,
  ]);
  const { voiceCharacters } = await setting(c.env, "kira");
  return c.json({ speed, voice: { used: used[0]?.used ?? 0, limit: voiceCharacters, expressive: Boolean(c.env.GEMINI_API_KEY), paused: expressivePaused(), standard: voiceService(c.env) }, memory: saved[0] ?? { people: 0, facts: 0 } });
});
const samples = {
  alba: "Hi, I’m Kira. Let’s take supply and demand slowly. If fuel becomes scarce in Benin, what happens to the price of a bike ride to school? Think about it, then we’ll check it together.",
  marius: "Good morning o. Before the test, let’s go over one past question. Read it twice, write down what you know, and tell me the formula you would use. No rushing.",
} as const;
/** One short sample, so staff can hear a voice before every student does. */
deskRoutes.post("/desk/kira/sample", async (c) => {
  const user = currentUser(c);
  if (!user.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Only a platform administrator can test the voices.");
  const { voice, speaker } = await input(c, z.object({ voice: z.enum(["standard", "expressive"]), speaker: z.enum(["alba", "marius"]) }).strict());
  const allowed = firstRow(await database(c.env).execute<{ ok: boolean }>(sql`select app_private.consume_request_rate_limit('KIRA_SAMPLE',${user.id},12,3600,3600) ok`));
  if (!allowed?.ok) throw new AppError(429, "RATE_LIMITED", "You can hear twelve samples an hour.");
  const started = Date.now(), text = samples[speaker];
  try {
    if (voice === "expressive") {
      const spoken = await expressiveVoice(c.env, text, speaker, 60_000);
      return c.json({ ...spoken, seconds: (Date.now() - started) / 1000 });
    }
    if (!voiceService(c.env) || !await reserveVoice(c.env, text.length)) throw new Error("The standard voice is switched off or has used today’s allowance");
    return c.json({ audio: encoded((await cloudSpeech(c.env, text, speaker === "marius")).bytes), type: "audio/mpeg", seconds: (Date.now() - started) / 1000 });
  } catch (error) {
    // The provider's status helps staff see whether a key or a quota is the cause.
    throw new AppError(503, "PROVIDER_UNAVAILABLE", `${error instanceof Error ? error.message.slice(0, 120) : "This voice did not answer"}. Students hear the other voice until it works again.`);
  }
});
