import { Hono } from "hono";
import { sql, type SQL } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { adminAccess, isOwner, resolveAdminScope } from "../lib/admin-access";
import { apiOrigin, reviewFiles } from "../lib/content-files";
import { recordAudit } from "../lib/audit";
import { database, firstRow } from "../lib/database";
import { batch } from "../lib/database-batch";
import { AppError } from "../lib/errors";
import { id, input } from "../lib/input";
import { insightPeriod } from "../lib/insights";
import { setting } from "../lib/platform-settings";
import { allowance } from "../lib/ai-allowance";
import { currentUser } from "../middleware/auth";
import { allTags, tagName, tagPeople, tagsOf } from "../noah/notes";
import { cloudSpeech, encoded, voiceService } from "../services/kira-studio";
import { expressivePaused, expressiveVoice, noteFault, reserveVoice, voiceFault } from "../services/kira-voice";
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

const kinds = ["all", "today", "students", "sellers", "staff", "paying", "badge", "restricted", "unverified", "deleted"] as const;
/** The owner alone sees money totals and the records of deleted accounts. */
const ownerOnly = (c: AppContext) => isOwner(currentUser(c));
deskRoutes.get("/desk/people", async (c) => {
  const scope = await scopeOf(c, "users.view"), kind = z.enum(kinds).catch("all").parse(c.req.query("kind")), sort = z.enum(["new", "seen", "name"]).catch("new").parse(c.req.query("sort")), tag = tagName(c.req.query("tag") ?? "");
  const deleted = sql`select d.user_id id,d.email,d.name,d.username,null::text photo,d.school_id "schoolId",s.name school,d.record->'profile'->>'level' level,'DELETED' status,null::text restriction,'UNVERIFIED' verification,false badge,null::text plan,true confirmed,d.joined_at joined,d.deleted_at seen,null::text[] sells
      from app_private.deleted_accounts d left join public.universities s on s.id=d.school_id where (${scope}::uuid is null or d.school_id=${scope}::uuid) and ${matches(sql`concat_ws(' ',d.email,d.name,d.username,d.record->'profile'->>'matric')`, c.req.query("q"))}`;
  if (kind === "deleted") { if (!ownerOnly(c)) throw new AppError(403, "FORBIDDEN", "Only the owner can open deleted accounts."); return c.json(await list(c, deleted, sql`seen desc,id`)); }
  const withDeleted = ownerOnly(c) && kind === "all" && !tag && words(c.req.query("q")).length > 0;
  // Use the same success criterion and Lagos day as the Insights panel.
  const signIns = kind === "today" ? sql`join (
    select actor_user_id, max(occurred_at) latest from app_private.audit_events
    where action='auth.signin' and outcome='succeeded'
      and occurred_at >= (date_trunc('day',now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos')
      and occurred_at <= now() and (${scope}::uuid is null or university_id=${scope}::uuid)
    group by actor_user_id
  ) logins on logins.actor_user_id=u.id` : sql``;
  const only = { all: sql`true`, today: sql`true`, deleted: sql`false`, students: sql`not exists(select 1 from public.agent_profiles a where a.user_id=u.id) and not exists(select 1 from app_private.staff_access s where s.user_id=u.id)`, sellers: sql`exists(select 1 from public.agent_profiles a where a.user_id=u.id)`,
    staff: sql`(exists(select 1 from app_private.staff_access s where s.user_id=u.id and s.status='ACTIVE') or exists(select 1 from public.operator_roles r where r.user_id=u.id))`, paying: sql`plan.tier is not null`, badge: sql`coalesce(p.public_badge_verified,false)`,
    restricted: sql`(u.status<>'ACTIVE' or ban.kind is not null)`, unverified: sql`u.email_verified_at is null` }[kind];
  const order = { new: sql`joined desc,id`, seen: sql`seen desc nulls last,id`, name: sql`name nulls last,id` }[sort];
  return c.json(await list(c, sql`select u.id,u.email,p.display_name name,p.username,p.profile_image_url photo,p.university_id "schoolId",s.name school,p.current_level level,u.status::text status,ban.kind restriction,
      p.verification_status::text verification,coalesce(p.public_badge_verified,false) badge,plan.tier plan,u.email_verified_at is not null confirmed,u.created_at at time zone 'UTC' joined,${kind==="today"?sql`logins.latest`:sql`u.last_login_at at time zone 'UTC'`} seen,
      (select array_agg(distinct a.agent_type) from public.agent_profiles a where a.user_id=u.id and a.status='ACTIVE') sells
    from public.users u ${signIns} left join public.profiles p on p.user_id=u.id and p.deleted_at is null left join public.universities s on s.id=p.university_id
      left join lateral (select kind from public.account_restrictions r where r.user_id=u.id and r.revoked_at is null and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()) order by r.starts_at desc limit 1) ban on true
      left join lateral (select tier from (select a.tier from app_private.ai_subscriptions a where a.user_id=u.id and a.status='ACTIVE' and a.current_period_end>now() union all select g.tier from app_private.plan_gifts g where g.user_id=u.id and g.ended_at is null and g.ends_at>now()) t order by tier='pro' desc limit 1) plan on true
    where u.deleted_at is null and (${scope}::uuid is null or p.university_id=${scope}::uuid) and ${only}${tag ? sql` and exists(select 1 from app_private.person_tags t where t.user_id=u.id and lower(t.tag)=lower(${tag}))` : sql``} and ${matches(sql`concat_ws(' ',u.email,p.display_name,p.username,p.matriculation_number)`, c.req.query("q"))}${withDeleted ? sql` union all ${deleted}` : sql``}`, order));
});

/** Everything about one person that is not on their public profile. The view itself is recorded. */
deskRoutes.get("/desk/people/:id", async (c) => {
  const target = id(c.req.param("id")), user = currentUser(c), access = await adminAccess(c.env, user), money = access.permissions.includes("finance.view");
  if (ownerOnly(c)) {
    const gone = firstRow(await database(c.env).execute(sql`with opened as (update app_private.deleted_accounts set opened_at=now(),opened_by=${user.id}::uuid where user_id=${target}::uuid returning user_id)
      select d.user_id id,d.email,d.name,d.username,d.school_id "schoolId",s.name school,d.joined_at joined,d.deleted_at "deletedAt",d.deleted_by "by",d.reason,d.keep_until "keepUntil",d.record from app_private.deleted_accounts d left join public.universities s on s.id=d.school_id where d.user_id=${target}::uuid and (select count(*) from opened)>=0`));
    if (gone) { await recordAudit(c.env, { actorUserId: user.id, action: "user.deleted_record.viewed", targetType: "user", targetId: target, requestId: c.get("requestId") }); return c.json({ deleted: gone }); }
  }
  const [basic, more] = await batch<[{ id: string; school: string | null }[], Record<string, unknown>[]]>(c.env, [
    sql`select u.id,p.university_id school from public.users u left join public.profiles p on p.user_id=u.id where u.id=${target}::uuid and u.deleted_at is null`,
    sql`select jsonb_build_object('id',u.id,'email',u.email,'status',u.status,'joined',u.created_at at time zone 'UTC','seen',u.last_login_at at time zone 'UTC','confirmed',u.email_verified_at is not null,'name',p.display_name,'username',p.username,'photo',p.profile_image_url,
          'schoolId',p.university_id,'school',s.name,'faculty',f.name,'department',d.name,'level',p.current_level,'matric',p.matriculation_number,'biography',p.biography,'verification',p.verification_status,'badge',coalesce(p.public_badge_verified,false),'badgeKind',coalesce(to_jsonb(p)->>'public_badge_kind','STANDARD'),
          'birthDate',to_jsonb(p)->'settings'->>'birthDate') person,
      (select jsonb_agg(jsonb_build_object('id',r.id,'kind',r.kind,'reason',r.reason,'from',r.starts_at,'until',r.ends_at,'ended',r.revoked_at) order by r.starts_at desc) from (select * from public.account_restrictions where user_id=u.id order by starts_at desc limit 20) r) restrictions,
      (select jsonb_agg(jsonb_build_object('id',a.id,'type',a.agent_type,'name',a.display_name,'status',a.status) order by a.created_at) from public.agent_profiles a where a.user_id=u.id) sells,
      (select jsonb_agg(jsonb_build_object('id',a.id,'type',a.agent_type,'status',a.status,'at',a.submitted_at) order by a.submitted_at desc) from public.agent_applications a where a.user_id=u.id) applications,
      (select jsonb_agg(jsonb_build_object('id',o.id,'title',o.title,'status',o.status,'at',o.created_at,'views',(select count(*)::int from public.feed_post_views w where w.post_id=o.id),'likes',(select count(*)::int from public.feed_likes w where w.post_id=o.id)) order by o.created_at desc) from (select * from public.feed_posts where author_user_id=u.id order by created_at desc limit 12) o) posts,
      (select jsonb_build_object('posts',(select count(*)::int from public.feed_posts where author_user_id=u.id),'comments',(select count(*)::int from public.feed_comments where author_user_id=u.id and deleted_at is null),'followers',(select count(*)::int from public.profile_follows where followed_id=u.id),'following',(select count(*)::int from public.profile_follows where follower_id=u.id),'stories',(select count(*)::int from app_private.stories where author_id=u.id),'events',(select count(*)::int from app_private.campus_events where owner=u.id))) totals,
      (select jsonb_agg(jsonb_build_object('at',k.created_at,'kind',k.kind,'text',k.excerpt,'cleared',k.cleared_at is not null) order by k.created_at desc) from (select * from app_private.kira_strikes where user_id=u.id order by created_at desc limit 12) k) strikes,
      case when ${money} then (select jsonb_agg(jsonb_build_object('wallet',w.account_code,'kobo',w.kobo)) from (select a.account_code,sum(case when l.direction::text='CREDIT' then l.amount_kobo else -l.amount_kobo end)::bigint kobo from public.ledger_accounts a join public.ledger_lines l on l.account_id=a.id where a.owner_user_id=u.id and a.account_type::text='LIABILITY' group by 1) w) end wallets,
      (select jsonb_build_object('tier',a.tier,'until',a.current_period_end,'paid',true) from app_private.ai_subscriptions a where a.user_id=u.id and a.status='ACTIVE' and a.current_period_end>now()) plan,
      (select jsonb_build_object('id',g.id,'tier',g.tier,'until',g.ends_at,'reason',g.reason) from app_private.plan_gifts g where g.user_id=u.id and g.ended_at is null and g.ends_at>now() order by g.ends_at desc limit 1) gift,
      (select jsonb_build_object('requests',count(*)::int,'likes',count(*) filter(where result->'feedback'->>'rating'='like')::int,'dislikes',count(*) filter(where result->'feedback'->>'rating'='dislike')::int,'last',max(created_at)) from app_private.ai_requests where user_id=u.id and created_at>now()-interval '30 days') kira,
      (select jsonb_build_object('minutes',coalesce(sum(seconds),0)::int/60,'last',max(ended_at)) from app_private.foreground_usage_samples where user_id=u.id and ended_at>now()-interval '30 days') time,
      (select jsonb_agg(capability) from app_private.publishing_capabilities where user_id=u.id and revoked_at is null) capabilities,
      (select jsonb_build_object('current',current_days,'longest',longest_days) from public.user_streaks where user_id=u.id) streak,
      (select count(*)::int from public.feed_reports r join public.feed_posts o on o.id=r.post_id where o.author_user_id=u.id) reports,
      (select jsonb_agg(t.tag order by t.added_at) from app_private.person_tags t where t.user_id=u.id) tags,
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
/** Everything people posted, from one person or from everyone, with what is needed to take it down. */
const postedKinds = ["POST", "EVENT", "STORY", "COMMENT", "PRODUCT", "STORE", "MATERIAL", "TUTORIAL", "PRODUCT_REVIEW"] as const;
deskRoutes.get("/desk/posted", async (c) => {
  const scope = await scopeOf(c, "content.view"), kind = z.enum(postedKinds).nullable().catch(null).parse(c.req.query("kind") || null), person = z.string().uuid().nullable().catch(null).parse(c.req.query("person") || null), shown = z.enum(["live", "down"]).nullable().catch(null).parse(c.req.query("shown") || null);
  const found = await list(c, sql`select v.kind,v.id,v.author_id "authorId",coalesce(p.display_name,p.username) author,s.name school,v.title,left(v.content,400) text,v.status,v.visible,v.changed_at at,r.state review,r.note,
      case v.kind when 'POST' then (select count(*)::int from public.feed_post_views w where w.post_id=v.id) when 'STORY' then (select count(*)::int from app_private.story_views w where w.story_id=v.id) end views,case when v.kind='POST' then (select count(*)::int from public.feed_likes w where w.post_id=v.id) end likes
    from app_private.public_content v left join public.profiles p on p.user_id=v.author_id left join public.universities s on s.id=v.institution_id left join app_private.content_reviews r on r.kind=v.kind and r.content_id=v.id
    where v.kind<>'PROFILE' and (${kind}::text is null or v.kind=${kind}) and (${scope}::uuid is null or v.institution_id=${scope}::uuid) and (${person}::uuid is null or v.author_id=${person}::uuid) and (${shown}::text is null or v.visible=(${shown}='live')) and ${matches(sql`concat_ws(' ',v.title,v.content,p.display_name,p.username)`, c.req.query("q"))}`, sql`at desc,id`);
  const rows = found.rows as { kind: string; id: string }[], files = await reviewFiles(c.env, apiOrigin(c), rows.map(({ kind: name, id: item }) => ({ kind: name, id: item }))).catch(() => new Map<string, never>());
  return c.json({ ...found, rows: rows.map((row) => ({ ...row, files: files.get(row.id) ?? [] })) });
});
/** Tags that staff put on people. Noah uses the same ones, so an email can go to everyone with a tag. */
deskRoutes.get("/desk/tags", async (c) => { await scopeOf(c, "users.view"); return c.json({ tags: await allTags(c.env) }); });
deskRoutes.put("/desk/people/:id/tags", async (c) => {
  const target = id(c.req.param("id")), user = currentUser(c), change = await input(c, z.object({ tag: z.string().trim().min(1).max(60), on: z.boolean() }).strict());
  const person = firstRow(await database(c.env).execute<{ school: string | null }>(sql`select p.university_id school from public.users u left join public.profiles p on p.user_id=u.id where u.id=${target}::uuid and u.deleted_at is null`));
  if (!person) throw new AppError(404, "NOT_FOUND", "This account does not exist any more.");
  await resolveAdminScope(c.env, user, person.school ?? undefined, "users.manage");
  if (change.on && (await tagsOf(c.env, target)).length >= 20) throw new AppError(409, "CONFLICT", "A person can have up to 20 tags. Take one off first.");
  const changed = await tagPeople(c.env, user.id, [target], change.tag, !change.on);
  if (changed) await recordAudit(c.env, { actorUserId: user.id, universityId: person.school, action: change.on ? "user.tag.added" : "user.tag.removed", targetType: "user", targetId: target, requestId: c.get("requestId"), metadata: { tag: tagName(change.tag) } });
  return c.json({ tags: await tagsOf(c.env, target) });
});
/** A warning that was wrong, or a person who has done better since. */
deskRoutes.post("/desk/people/:id/warnings/clear", async (c) => {
  const target = id(c.req.param("id")), user = currentUser(c), change = await input(c, z.object({ reason: z.string().trim().min(5).max(500) }).strict());
  const person = firstRow(await database(c.env).execute<{ school: string | null }>(sql`select p.university_id school from public.users u left join public.profiles p on p.user_id=u.id where u.id=${target}::uuid and u.deleted_at is null`));
  if (!person) throw new AppError(404, "NOT_FOUND", "This account does not exist any more.");
  await resolveAdminScope(c.env, user, person.school ?? undefined, "users.manage");
  const cleared = firstRow(await database(c.env).execute<{ total: number }>(sql`with done as (update app_private.kira_strikes set cleared_at=now(),cleared_by=${user.id}::uuid where user_id=${target}::uuid and cleared_at is null returning id) select count(*)::int total from done`))?.total ?? 0;
  if (!cleared) throw new AppError(409, "CONFLICT", "There is no open warning.");
  await recordAudit(c.env, { actorUserId: user.id, universityId: person.school, action: "user.warnings.cleared", targetType: "user", targetId: target, requestId: c.get("requestId"), metadata: { cleared, reason: change.reason } });
  return c.json({ cleared });
});
const activityKinds = { sign_in: "Signed in", post: "Posted", comment: "Commented", like: "Liked a post", story: "Added a story", event: "Added an event", follow: "Followed someone", bought: "Paid", sold: "Sold", payout: "Asked for a payout", kira: "Asked Kira", tutorial: "Opened a lesson", support: "Wrote to support", restriction: "Was restricted", warning: "Was warned", app: "Used the app" } as const;
/** What a person did, newest first, for a page or a file. It never includes private messages or what they wrote to Kira. */
deskRoutes.get("/desk/people/:id/activity", async (c) => {
  const target = id(c.req.param("id")), user = currentUser(c), file = c.req.query("file") === "1", access = await adminAccess(c.env, user), money = access.permissions.includes("finance.view");
  const person = firstRow(await database(c.env).execute<{ school: string | null }>(sql`select p.university_id school from public.users u left join public.profiles p on p.user_id=u.id where u.id=${target}::uuid and u.deleted_at is null`));
  if (!person) throw new AppError(404, "NOT_FOUND", "This account does not exist any more.");
  await resolveAdminScope(c.env, user, person.school ?? undefined, "users.view");
  const days = Math.max(1, Math.min(730, Math.trunc(Number(c.req.query("days"))) || 90)), kind = z.enum(Object.keys(activityKinds) as [keyof typeof activityKinds, ...(keyof typeof activityKinds)[]]).nullable().catch(null).parse(c.req.query("kind") || null), before = z.string().datetime({ offset: true }).nullable().catch(null).parse(c.req.query("before") || null);
  const rows = await database(c.env).execute(sql`with span as (select now()-make_interval(days=>${days}) since), found(at,kind,detail,number) as (
      select t.created_at at time zone 'UTC','sign_in',t.device_label,null::numeric from (select distinct on (family_id) created_at,device_label from public.refresh_tokens where user_id=${target}::uuid order by family_id,created_at) t
      union all select f.created_at,'post',f.title,(select count(*) from public.feed_post_views w where w.post_id=f.id) from public.feed_posts f where f.author_user_id=${target}::uuid
      union all select m.created_at,'comment',left(m.body,200),null from public.feed_comments m where m.author_user_id=${target}::uuid
      union all select l.created_at,'like',(select title from public.feed_posts f where f.id=l.post_id),null from public.feed_likes l where l.user_id=${target}::uuid
      union all select s.created_at,'story',s.kind::text,(select count(*) from app_private.story_views w where w.story_id=s.id) from app_private.stories s where s.author_id=${target}::uuid
      union all select e.created_at,'event',e.title,null from app_private.campus_events e where e.owner=${target}::uuid
      union all select w.created_at,'follow',(select display_name from public.profiles p where p.user_id=w.followed_id),null from public.profile_follows w where w.follower_id=${target}::uuid
      union all select x.paid_at,case when x.buyer_id=${target}::uuid then 'bought' else 'sold' end,x.item,round(x.gross_kobo/100.0,2) from app_private.paid_sales x where ${money} and (x.buyer_id=${target}::uuid or x.seller_id=${target}::uuid)
      union all select r.requested_at,'payout',r.status::text,round(r.amount_kobo/100.0,2) from public.payout_requests r where ${money} and r.requested_by_user_id=${target}::uuid
      union all select a.created_at,'kira',a.mode::text,null from app_private.ai_requests a where a.user_id=${target}::uuid
      union all select v.created_at,'tutorial',(select title from public.tutorial_resources t where t.id=v.resource_id),null from app_private.tutorial_resource_views v where v.user_id=${target}::uuid
      union all select s.created_at,'support',s.subject,null from public.support_requests s where s.user_id=${target}::uuid
      union all select r.starts_at,'restriction',r.kind||': '||r.reason,null from public.account_restrictions r where r.user_id=${target}::uuid
      union all select k.created_at,'warning',k.excerpt,null from app_private.kira_strikes k where k.user_id=${target}::uuid
      union all select max(g.ended_at),'app',g.screen||' on '||g.platform,round(sum(g.seconds)/60.0,1) from app_private.foreground_usage_samples g where g.user_id=${target}::uuid group by (g.started_at at time zone 'Africa/Lagos')::date,g.screen,g.platform
    ) select at,kind,left(coalesce(detail,''),300) detail,number::float8 number from found,span where at>=span.since and (${kind}::text is null or kind=${kind}) and (${before}::timestamptz is null or at<${before}::timestamptz) order by at desc limit ${file ? 20_000 : 80}`);
  await recordAudit(c.env, { actorUserId: user.id, universityId: person.school, action: file ? "user.activity.exported" : "user.activity.viewed", targetType: "user", targetId: target, requestId: c.get("requestId"), metadata: { days, ...(kind ? { kind } : {}) } });
  return c.json({ rows: rows.rows, kinds: activityKinds });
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
      told as (insert into public.in_app_notifications(user_id,title,body,path,dedupe_key) select user_id,${`You have Kira ${gift.tier === "pro" ? "Pro" : "Standard"} for ${gift.days} days`},'KampusOne added it to your account at no cost.','/ai','plan-gift:'||gen_random_uuid() from given returning id)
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
  const [{ voiceCharacters }, fault, room] = await Promise.all([setting(c.env, "kira"), voiceFault(c.env), c.env.WORKERS_PAID === "true" ? null : allowance(c.env).catch(() => null)]);
  return c.json({ allowance: room, speed, voice: { fault, used: used[0]?.used ?? 0, limit: voiceCharacters, expressive: Boolean(c.env.GEMINI_API_KEY), paused: expressivePaused(), standard: voiceService(c.env) }, memory: saved[0] ?? { people: 0, facts: 0 } });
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
      await noteFault(c.env, null);
      return c.json({ ...spoken, seconds: (Date.now() - started) / 1000 });
    }
    if (!voiceService(c.env) || !await reserveVoice(c.env, text.length)) throw new Error("The standard voice is switched off or has used today’s allowance");
    return c.json({ audio: encoded((await cloudSpeech(c.env, text, speaker === "marius")).bytes), type: "audio/mpeg", seconds: (Date.now() - started) / 1000 });
  } catch (error) {
    // The provider's own reason helps the owner see whether a key or an allowance is the cause.
    const reason = error instanceof Error ? error.message.slice(0, 300) : "This voice did not answer";
    if (voice === "expressive") await noteFault(c.env, reason);
    throw new AppError(503, "PROVIDER_UNAVAILABLE", `${reason.replace(/[.]?$/, ".")} Students hear the other voice until it works again.`);
  }
});
