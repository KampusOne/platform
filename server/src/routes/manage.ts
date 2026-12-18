import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { database, firstRow, sqlClient } from "../lib/database";
import { id, input } from "../lib/input";
import { AppError } from "../lib/errors";
import { adminAccess, assertPermission, resolveAdminScope, type AdminUser } from "../lib/admin-access";
import { recordAudit } from "../lib/audit";
import { identityFingerprint } from "../lib/identity-fingerprint";
import { agentIntakeReady, decryptAgentNin, type IdentityEnvelope } from "../lib/agent-intake";
import { currentUser, requireAuth } from "../middleware/auth";
import type { Bindings, Variables } from "../types";
export const manageRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();
manageRoutes.use("/*", requireAuth);
manageRoutes.use("/*",async(c,next)=>{c.header('Cache-Control','private, no-store');await next();});
manageRoutes.use("/*", async (c, next) => {
  const user=currentUser(c),path=c.req.path.replace('/v1/manage',''),read=c.req.method==='GET';
  const domain=path.split('/')[1],target=path.split('/')[2];
  const permission=domain==='users'?(read?'users.view':'users.manage'):domain==='applications'?'agents.verify':domain==='support'?(read?'support.view':'support.manage'):domain==='trials'?(read?'agents.view':'product.manage'):domain==='agents'?(read?'agents.view':'agents.review'):domain==='universities'?(read?'universities.view':'universities.manage'):domain==='communities'?(read?'academic.view':'academic.manage'):null;
  if(!permission)throw new AppError(403,'FORBIDDEN','Your staff permissions do not allow this action.');
  await assertPermission(c.env,user,permission);
  const scoped:AdminUser={...user,adminPermission:permission};c.set('user',scoped);
  if(target){
    const valid=id(target);
    const query=domain==='users'?sql`select university_id institution_id from public.profiles where user_id=${valid}::uuid`:
      domain==='applications'?sql`select university_id institution_id from public.agent_applications where id=${valid}::uuid`:
      domain==='support'?sql`select institution_id from public.support_requests where id=${valid}::uuid`:
      domain==='trials'?sql`select institution_id from public.agent_trials where id=${valid}::uuid`:
      domain==='agents'?sql`select university_id institution_id from public.agent_profiles where id=${valid}::uuid`:
      domain==='universities'?sql`select id institution_id from public.universities where id=${valid}::uuid`:
      domain==='communities'?sql`select institution_id from public.cohort_communities where id=${valid}::uuid`:null;
    if(!query)throw new AppError(403,'FORBIDDEN','This administrative action is unavailable.');
    const resource=firstRow(await database(c.env).execute<{institution_id:string|null}>(query));
    if(!resource)throw new AppError(404,'NOT_FOUND','Record not found.');
    const scope=await resolveAdminScope(c.env,scoped,resource.institution_id??undefined);
    if(scope!==null&&resource.institution_id!==scope)throw new AppError(403,'FORBIDDEN','This record is outside your university scope.');
  } else if(!read) {
    if(domain==='communities'){
      const request=await c.req.json().catch(()=>null);
      await resolveAdminScope(c.env,scoped,request?.institutionId);
    } else if(!user.operatorRoles.includes('PLATFORM_ADMIN'))throw new AppError(403,'FORBIDDEN','A platform administrator must create this record.');
  }
  await next();
});
manageRoutes.get("/communities", async (c) => {
  const scope = await resolveAdminScope(c.env,currentUser(c),c.req.query("universityId"));
  const r = await database(c.env).execute(
    sql`select cc.id,cc.name,cc.institution_id,cc.admission_year,cc.level_code current_level,cc.rep_user_id,cc.archived_at,(select count(*)::int from public.community_members where community_id=cc.id) members from public.cohort_communities cc where (${scope}::uuid is null or cc.institution_id=${scope}::uuid) order by cc.admission_year desc,cc.name limit 200`,
  );
  return c.json({ rows: r.rows });
});
manageRoutes.post("/communities", async (c) => {
  const d = await input(
    c,
    z.object({
      institutionId: z.string().uuid(),
      departmentId: z.string().uuid(),
      admissionYear: z.number().int().min(2000).max(2100),
      levelCode: z.string().trim().min(1).max(30),
      name: z.string().trim().min(3).max(160),
    }),
  );
  const r = await database(c.env).execute(
    sql`insert into public.cohort_communities(institution_id,department_id,admission_year,level_code,name) select ${d.institutionId}::uuid,dep.id,${d.admissionYear},${d.levelCode},${d.name} from public.departments dep join public.faculties f on f.id=dep.faculty_id where dep.id=${d.departmentId}::uuid and f.university_id=${d.institutionId}::uuid and dep.deleted_at is null on conflict(institution_id,department_id,admission_year) do nothing returning id`,
  );
  if (!firstRow(r))
    throw new AppError(
      409,
      "CONFLICT",
      "Choose a department in this university and a new admission year.",
    );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "community.created",
    targetType: "community",
    targetId: String(firstRow(r)?.id),
    requestId: c.get("requestId"),
  });
  return c.json(firstRow(r), 201);
});
manageRoutes.get("/communities/:id", async (c) => {
  const target = id(c.req.param("id")),
    db = database(c.env);
  const [community, members, elections, transfers] = await Promise.all([
    db.execute(
      sql`select * from public.cohort_communities where id=${target}::uuid`,
    ),
    db.execute(
      sql`select m.user_id,m.verified_at,p.display_name,p.username,p.matriculation_number,p.current_level from public.community_members m join public.profiles p on p.user_id=m.user_id where m.community_id=${target}::uuid order by m.joined_at limit 500`,
    ),
    db.execute(
      sql`select e.*,p.display_name winner_name from public.community_elections e left join public.profiles p on p.user_id=e.winner_user_id where e.community_id=${target}::uuid order by e.created_at desc limit 10`,
    ),
    db.execute(
      sql`select t.*,p.username from public.community_rep_transfers t join public.profiles p on p.user_id=t.to_user_id where t.community_id=${target}::uuid and t.status in ('PENDING','ACCEPTED')`,
    ),
  ]);
  if (!firstRow(community))
    throw new AppError(404, "NOT_FOUND", "Community not found.");
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "community.members.viewed",
    targetType: "community",
    targetId: target,
    requestId: c.get("requestId"),
  });
  return c.json({
    community: firstRow(community),
    members: members.rows,
    elections: elections.rows,
    transfers: transfers.rows,
  });
});
manageRoutes.patch("/communities/:id", async (c) => {
  const d = await input(
    c,
    z.object({
      levelCode: z.string().trim().min(1).max(30),
      archive: z.boolean(),
      reason: z.string().trim().min(3).max(1000),
    }),
  );
  await database(c.env).execute(
    sql`update public.cohort_communities set level_code=${d.levelCode},archived_at=case when ${d.archive} then coalesce(archived_at,now()) else null end where id=${id(c.req.param("id"))}::uuid`,
  );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "community.updated",
    targetType: "community",
    targetId: c.req.param("id"),
    requestId: c.get("requestId"),
    metadata: d,
  });
  return c.json({ status: "saved" });
});
manageRoutes.post("/communities/:id/members/:userId/verify", async (c) => {
  const d = await input(
    c,
    z.object({ evidence: z.string().trim().min(20).max(2000) }),
  );
  const r = await database(c.env).execute(
    sql`update public.community_members m set verified_at=now(),verified_by=${currentUser(c).id}::uuid from public.profiles p,public.cohort_communities cc where m.community_id=${id(c.req.param("id"))}::uuid and m.user_id=${id(c.req.param("userId"))}::uuid and p.user_id=m.user_id and cc.id=m.community_id and cc.archived_at is null and p.department_id=cc.department_id and p.university_id=cc.institution_id and nullif(trim(p.matriculation_number),'') is not null returning m.user_id`,
  );
  if (!firstRow(r))
    throw new AppError(
      409,
      "CONFLICT",
      "Check the student’s university, department and matriculation number.",
    );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "community.member.verified",
    targetType: "community",
    targetId: c.req.param("id"),
    requestId: c.get("requestId"),
    metadata: { memberId: c.req.param("userId"), evidence: d.evidence },
  });
  return c.json({ status: "verified" });
});
manageRoutes.post("/communities/:id/elections", async (c) => {
  const d = await input(
    c,
    z.object({
      startsAt: z.string().datetime(),
      endsAt: z.string().datetime(),
    }),
  );
  if (
    new Date(d.endsAt).getTime() <=
      Math.max(Date.now(), new Date(d.startsAt).getTime()) ||
    new Date(d.endsAt).getTime() - new Date(d.startsAt).getTime() >
      90 * 86400000
  )
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Choose a voting window of up to 90 days.",
    );
  const r = await database(c.env).execute(
    sql`insert into public.community_elections(community_id,starts_at,ends_at,created_by) select id,${d.startsAt}::timestamptz,${d.endsAt}::timestamptz,${currentUser(c).id}::uuid from public.cohort_communities where id=${id(c.req.param("id"))}::uuid and archived_at is null on conflict do nothing returning id`,
  );
  if (!firstRow(r))
    throw new AppError(
      409,
      "CONFLICT",
      "Resolve the existing election before starting another.",
    );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "community.election.scheduled",
    targetType: "community",
    targetId: c.req.param("id"),
    requestId: c.get("requestId"),
    metadata: d,
  });
  return c.json(firstRow(r), 201);
});
manageRoutes.patch("/communities/:id/elections/:electionId", async (c) => {
  const d = await input(
    c,
    z.object({
      action: z.enum(["CANCEL", "END"]),
      reason: z.string().trim().min(3).max(1000),
    }),
  );
  const target = id(c.req.param("electionId"));
  const r = await database(c.env).execute(
    sql`update public.community_elections set status=case when ${d.action}='CANCEL' then 'CANCELLED' else status end,ends_at=case when ${d.action}='END' then greatest(starts_at+interval '1 millisecond',now()) else ends_at end where id=${target}::uuid and community_id=${id(c.req.param("id"))}::uuid and status='SCHEDULED' and (${d.action}='CANCEL' or starts_at<now()) returning id`,
  );
  if (!firstRow(r))
    throw new AppError(409, "CONFLICT", "That election cannot be changed.");
  if (d.action === "END")
    await database(c.env).execute(
      sql`select app_private.finalize_community_election(${target}::uuid)`,
    );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "community.election." + d.action.toLowerCase(),
    targetType: "community_election",
    targetId: target,
    requestId: c.get("requestId"),
    metadata: d,
  });
  return c.json({ status: "saved" });
});
manageRoutes.post("/communities/:id/transfers/:transferId", async (c) => {
  const d = await input(
    c,
    z.object({
      approve: z.boolean(),
      reason: z.string().trim().min(3).max(1000),
    }),
  );
  const r = await database(c.env).execute(
    sql`with changed as(update public.community_rep_transfers t set status=case when ${d.approve} then 'APPROVED' else 'CANCELLED' end,approved_by=${currentUser(c).id}::uuid from public.cohort_communities cc,public.community_members m,public.profiles p where t.id=${id(c.req.param("transferId"))}::uuid and cc.id=t.community_id and cc.id=${id(c.req.param("id"))}::uuid and t.status in ('PENDING','ACCEPTED') and (not ${d.approve} or(t.status='ACCEPTED' and cc.rep_user_id=t.from_user_id and cc.archived_at is null)) and m.community_id=cc.id and m.user_id=t.to_user_id and m.verified_at is not null and p.user_id=m.user_id and p.university_id=cc.institution_id and p.department_id=cc.department_id returning t.community_id,t.to_user_id) update public.cohort_communities cc set rep_user_id=case when ${d.approve} then changed.to_user_id else cc.rep_user_id end from changed where cc.id=changed.community_id returning cc.id`,
  );
  if (!firstRow(r))
    throw new AppError(
      409,
      "CONFLICT",
      "The recipient must accept a valid transfer before approval.",
    );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "community.rep.transfer.reviewed",
    targetType: "community",
    targetId: c.req.param("id"),
    requestId: c.get("requestId"),
    metadata: d,
  });
  return c.json({ status: "saved" });
});
manageRoutes.get("/universities", async (c) => {
  const scope=await resolveAdminScope(c.env,currentUser(c),c.req.query("universityId"));
  const r = await database(c.env).execute(
    sql`select u.id,u.name,u.slug,coalesce(cfg.status,'CATALOGUED') status,(select count(*)::int from public.profiles p where p.university_id=u.id and p.deleted_at is null) users,(select count(*)::int from public.agent_profiles a where a.university_id=u.id and a.status='ACTIVE') agents from public.universities u left join public.institution_config cfg on cfg.institution_id=u.id where u.deleted_at is null and (${scope}::uuid is null or u.id=${scope}::uuid) order by u.name limit 500`,
  );
  return c.json({ rows: r.rows });
});
manageRoutes.post("/universities", async (c) => {
  const d = await input(
    c,
    z.object({
      name: z.string().trim().min(3).max(160),
      slug: z
        .string()
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
        .max(180),
      status: z.enum(["CATALOGUED", "PREPARING", "LIVE", "PAUSED"]),
    }),
  );
  const r = await database(c.env).execute(
    sql`with school as(insert into public.universities(id,name,slug,updated_at) values(gen_random_uuid(),${d.name},${d.slug},now()) returning id) insert into public.institution_config(institution_id,status) select id,${d.status} from school returning institution_id`,
  );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "university.created",
    targetType: "university",
    targetId: String(firstRow(r)?.institution_id),
    requestId: c.get("requestId"),
  });
  return c.json(firstRow(r), 201);
});
manageRoutes.patch("/universities/:id", async (c) => {
  const d = await input(
    c,
    z.object({ status: z.enum(["CATALOGUED", "PREPARING", "LIVE", "PAUSED"]) }),
  );
  await database(c.env).execute(
    sql`insert into public.institution_config(institution_id,status) values(${id(c.req.param("id"))}::uuid,${d.status}) on conflict(institution_id) do update set status=excluded.status,updated_at=now()`,
  );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "university.status.updated",
    targetType: "university",
    targetId: c.req.param("id"),
    requestId: c.get("requestId"),
    metadata: d,
  });
  return c.json({ status: "saved" });
});
manageRoutes.get("/trials", async (c) => {
  const scope = await resolveAdminScope(c.env,currentUser(c),c.req.query("universityId"));
  const filter = c.req.query("status") ?? "ALL";
  const r = await database(c.env).execute(
    sql`with trials as(select t.id,t.user_id,t.institution_id,p.display_name,u.email,t.claimed_at,t.expires_at,t.revoked_at,case when t.revoked_at is not null then 'REVOKED' when t.expires_at<=now() then 'EXPIRED' when t.expires_at<now()+interval '30 days' then 'EXPIRING' else 'ACTIVE' end status from public.agent_trials t join public.users u on u.id=t.user_id left join public.profiles p on p.user_id=u.id) select * from trials where (${scope}::uuid is null or institution_id=${scope}::uuid) and (${filter}='ALL' or status=${filter}) order by claimed_at desc limit 100`,
  );
  return c.json({ rows: r.rows });
});
manageRoutes.post("/trials/:id/revoke", async (c) => {
  const d = await input(
    c,
    z.object({ reason: z.string().trim().min(3).max(1000) }),
  );
  await database(c.env).execute(
    sql`update public.agent_trials set revoked_at=now(),revoked_by=${currentUser(c).id}::uuid,reason=${d.reason} where id=${id(c.req.param("id"))}::uuid and revoked_at is null`,
  );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "agent.trial.revoked",
    targetType: "agent_trial",
    targetId: c.req.param("id"),
    requestId: c.get("requestId"),
    metadata: d,
  });
  return c.json({ status: "revoked" });
});
async function supportThreadsReady(env: Bindings) {
  return firstRow(await database(env).execute<{ ready: boolean }>(sql`select to_regclass('public.support_request_messages') is not null as ready`))?.ready ?? false;
}
const SUPPORT_QUEUES = ["waiting", "mine", "unassigned", "overdue", "resolved", "all"] as const;
manageRoutes.get("/support", async (c) => {
  const user = currentUser(c);
  const scope = await resolveAdminScope(c.env, user, c.req.query("universityId"));
  if (!(await supportThreadsReady(c.env))) {
    // Before the threaded-support migration: the original single-reply list.
    const r = await database(c.env).execute(
      sql`select s.id,s.user_id,u.email,s.category,s.subject,s.body,s.status,s.reply,s.created_at from public.support_requests s join public.users u on u.id=s.user_id where (${scope}::uuid is null or s.institution_id=${scope}::uuid) order by s.created_at desc limit 100`,
    );
    return c.json({ threaded: false, rows: r.rows });
  }
  const parsed = z.object({
    queue: z.enum(SUPPORT_QUEUES).default("waiting"),
    category: z.enum(["ALL", "ACCOUNT", "ORDER", "TUTORIAL", "DELIVERY", "PAYMENT", "SAFETY", "CONTENT", "APPEAL", "PRIVACY"]).default("ALL"),
    q: z.string().trim().max(120).default(""),
    page: z.coerce.number().int().min(1).max(500).default(1),
  }).safeParse({ queue: c.req.query("queue") || undefined, category: c.req.query("category") || undefined, q: c.req.query("q") ?? "", page: c.req.query("page") || undefined });
  if (!parsed.success) throw new AppError(400, "BAD_REQUEST", "Choose a valid support queue or filter.");
  const { queue, category, q, page } = parsed.data;
  const search = q ? `%${q.replace(/[\\%_]/g, (ch) => "\\" + ch)}%` : null;
  const scoped = sql`(${scope}::uuid is null or s.institution_id = ${scope}::uuid)`;
  const filtered = sql`${scoped}
    and (${category}::text = 'ALL' or s.category = ${category})
    and (${search}::text is null or s.subject ilike ${search} or u.email ilike ${search} or coalesce(p.display_name, '') ilike ${search} or s.id::text = ${q})
    and case ${queue}::text
      when 'waiting' then s.awaiting = 'STAFF' and s.status <> 'RESOLVED'
      when 'mine' then s.assigned_to = ${user.id}::uuid and s.status <> 'RESOLVED'
      when 'unassigned' then s.assigned_to is null and s.status <> 'RESOLVED'
      when 'overdue' then s.awaiting = 'STAFF' and s.status <> 'RESOLVED' and coalesce(s.last_message_at, s.created_at) < now() - interval '24 hours'
      when 'resolved' then s.status = 'RESOLVED'
      else true end`;
  const [rows, counts] = await Promise.all([
    database(c.env).execute(sql`
      select s.id, s.user_id, u.email, p.display_name, s.category, s.subject, s.status, s.awaiting, s.handler, s.assigned_to, au.email assignee_email,
        s.created_at, coalesce(s.last_message_at, s.created_at) last_message_at, s.first_staff_reply_at,
        (s.awaiting = 'STAFF' and s.status <> 'RESOLVED' and coalesce(s.last_message_at, s.created_at) < now() - interval '24 hours') overdue,
        (select count(*)::int from public.support_request_messages m where m.request_id = s.id) message_count,
        (select left(m.body, 160) from public.support_request_messages m where m.request_id = s.id order by m.position desc limit 1) preview,
        (select m.author_role from public.support_request_messages m where m.request_id = s.id order by m.position desc limit 1) last_author
      from public.support_requests s join public.users u on u.id = s.user_id left join public.profiles p on p.user_id = s.user_id left join public.users au on au.id = s.assigned_to
      where ${filtered}
      order by case when ${queue}::text = 'resolved' then 0 else 1 end, (s.awaiting = 'STAFF') desc, coalesce(s.last_message_at, s.created_at) ${queue === "resolved" ? sql`desc` : sql`asc`}
      limit 51 offset ${(page - 1) * 50}`),
    database(c.env).execute<{ waiting: number; mine: number; unassigned: number; overdue: number; resolved: number; all: number }>(sql`
      select count(*) filter (where s.awaiting = 'STAFF' and s.status <> 'RESOLVED')::int waiting,
        count(*) filter (where s.assigned_to = ${user.id}::uuid and s.status <> 'RESOLVED')::int mine,
        count(*) filter (where s.assigned_to is null and s.status <> 'RESOLVED')::int unassigned,
        count(*) filter (where s.awaiting = 'STAFF' and s.status <> 'RESOLVED' and coalesce(s.last_message_at, s.created_at) < now() - interval '24 hours')::int overdue,
        count(*) filter (where s.status = 'RESOLVED')::int resolved, count(*)::int "all"
      from public.support_requests s where ${scoped}`),
  ]);
  return c.json({ threaded: true, rows: rows.rows.slice(0, 50), hasMore: rows.rows.length > 50, page, counts: firstRow(counts) });
});
manageRoutes.get("/support/:id", async (c) => {
  const requestId = id(c.req.param("id"));
  if (!(await supportThreadsReady(c.env))) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Threaded support awaits its database update.");
  const [ticket, messages, assignees] = await Promise.all([
    database(c.env).execute(sql`
      select s.id, s.user_id, u.email, p.display_name, s.institution_id, un.name university, s.category, s.subject, s.status, s.awaiting, s.handler,
        s.assigned_to, au.email assignee_email, s.created_at, s.last_message_at, s.first_staff_reply_at, s.resolved_at
      from public.support_requests s join public.users u on u.id = s.user_id left join public.profiles p on p.user_id = s.user_id
        left join public.universities un on un.id = s.institution_id left join public.users au on au.id = s.assigned_to
      where s.id = ${requestId}::uuid`),
    database(c.env).execute(sql`
      select m.id, m.author_role, m.body, m.created_at, case when m.author_role = 'STAFF' then au.email end staff_email
      from public.support_request_messages m left join public.users au on au.id = m.author_user_id
      where m.request_id = ${requestId}::uuid order by m.position`),
    database(c.env).execute(sql`
      select distinct on (u.id) u.id, u.email from public.users u
      where u.deleted_at is null and (
        exists (select 1 from app_private.staff_access a where a.user_id = u.id and a.status = 'ACTIVE' and 'support.manage' = any(a.permissions))
        or (not exists (select 1 from app_private.staff_access a where a.user_id = u.id)
            and exists (select 1 from public.operator_roles r where r.user_id = u.id and r.role in ('PLATFORM_ADMIN', 'SUPPORT') and (r.expires_at is null or r.expires_at > now()))))
      order by u.id limit 50`),
  ]);
  const row = firstRow(ticket);
  if (!row) throw new AppError(404, "NOT_FOUND", "Request not found.");
  return c.json({ ticket: row, messages: messages.rows, assignees: assignees.rows });
});
manageRoutes.post("/support/:id/messages", async (c) => {
  const requestId = id(c.req.param("id")), actor = currentUser(c);
  if (!(await supportThreadsReady(c.env))) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Threaded support awaits its database update.");
  const d = await input(c, z.object({ body: z.string().trim().min(2).max(4000), clientRequestId: z.string().uuid(), status: z.enum(["WAITING_ON_STUDENT", "IN_REVIEW", "RESOLVED"]).optional() }).strict());
  const result = firstRow(await database(c.env).execute<{ message_id: string; created: boolean; status: string }>(sql`
    select message_id, created, status from app_private.support_post_message(${requestId}::uuid, ${actor.id}::uuid, 'STAFF', ${d.body}, ${d.clientRequestId}::uuid, ${d.status ?? null})`));
  if (result?.created) await recordAudit(c.env, { actorUserId: actor.id, action: "support.replied", targetType: "support_request", targetId: requestId, requestId: c.get("requestId"), metadata: { messageId: result.message_id, status: result.status } });
  return c.json({ messageId: result?.message_id, created: result?.created ?? false, status: result?.status }, result?.created ? 201 : 200);
});
manageRoutes.post("/support/:id/assign", async (c) => {
  const requestId = id(c.req.param("id")), actor = currentUser(c);
  if (!(await supportThreadsReady(c.env))) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Threaded support awaits its database update.");
  const d = await input(c, z.object({ assignee: z.union([z.literal("me"), z.string().uuid(), z.null()]), takeover: z.boolean().default(false) }).strict());
  const assignee = d.assignee === "me" ? actor.id : d.assignee;
  if (assignee && assignee !== actor.id) {
    const eligible = firstRow(await database(c.env).execute(sql`
      select 1 from public.users u where u.id = ${assignee}::uuid and u.deleted_at is null and (
        exists (select 1 from app_private.staff_access a where a.user_id = u.id and a.status = 'ACTIVE' and 'support.manage' = any(a.permissions))
        or (not exists (select 1 from app_private.staff_access a where a.user_id = u.id)
            and exists (select 1 from public.operator_roles r where r.user_id = u.id and r.role in ('PLATFORM_ADMIN', 'SUPPORT') and (r.expires_at is null or r.expires_at > now()))))`));
    if (!eligible) throw new AppError(400, "BAD_REQUEST", "Assign the ticket to a staff member with support access.");
  }
  const result = firstRow(await database(c.env).execute<{ changed: boolean; assigned_to: string | null; handler: string }>(sql`
    select changed, assigned_to, handler from app_private.support_assign(${requestId}::uuid, ${actor.id}::uuid, ${assignee}::uuid, ${d.takeover})`));
  if (result?.changed) await recordAudit(c.env, { actorUserId: actor.id, action: d.takeover ? "support.taken_over" : "support.assigned", targetType: "support_request", targetId: requestId, requestId: c.get("requestId"), metadata: { assignee } });
  return c.json(result);
});
manageRoutes.patch("/support/:id", async (c) => {
  const requestId = id(c.req.param("id")), actor = currentUser(c);
  const d = await input(
    c,
    z.object({
      reply: z.string().trim().min(3).max(4000).optional(),
      status: z.enum(["OPEN", "IN_REVIEW", "WAITING_ON_STUDENT", "RESOLVED"]),
    }),
  );
  if (await supportThreadsReady(c.env)) {
    if (d.reply) {
      // Older portal builds send a reply without a request ID; give it one so the thread keeps it.
      const result = firstRow(await database(c.env).execute<{ message_id: string; created: boolean }>(sql`
        select message_id, created from app_private.support_post_message(${requestId}::uuid, ${actor.id}::uuid, 'STAFF', ${d.reply}, gen_random_uuid(), ${d.status === "OPEN" ? "IN_REVIEW" : d.status})`));
      await recordAudit(c.env, { actorUserId: actor.id, action: "support.replied", targetType: "support_request", targetId: requestId, requestId: c.get("requestId"), metadata: { messageId: result?.message_id, status: d.status } });
      return c.json({ status: "saved" });
    }
    const result = firstRow(await database(c.env).execute<{ changed: boolean; status: string }>(sql`select changed, status from app_private.support_set_status(${requestId}::uuid, ${d.status})`));
    if (result?.changed) await recordAudit(c.env, { actorUserId: actor.id, action: "support.status_changed", targetType: "support_request", targetId: requestId, requestId: c.get("requestId"), metadata: { status: d.status } });
    return c.json({ status: "saved", changed: result?.changed ?? false });
  }
  if (!d.reply || d.status === "WAITING_ON_STUDENT") throw new AppError(400, "BAD_REQUEST", "Write a reply before saving.");
  const r = await database(c.env).execute(
    sql`with updated as(update public.support_requests set reply=${d.reply},status=${d.status},updated_at=now() where id=${requestId}::uuid returning user_id,institution_id) insert into public.in_app_notifications(user_id,institution_id,title,body,path) select user_id,institution_id,'Support reply',${d.reply},'/support' from updated returning id`,
  );
  if (!firstRow(r)) throw new AppError(404, "NOT_FOUND", "Request not found.");
  await recordAudit(c.env, {
    actorUserId: actor.id,
    action: "support.replied",
    targetType: "support_request",
    targetId: requestId,
    requestId: c.get("requestId"),
  });
  return c.json({ status: "saved" });
});
manageRoutes.get("/agents", async (c) => {
  const scope = await resolveAdminScope(c.env,currentUser(c),c.req.query("universityId"));
  const type = c.req.query("type") ?? null;
  const r = await database(c.env).execute(
    sql`select a.id,a.user_id,a.agent_type,a.display_name,a.status,u.email,a.university_id,a.verified_at,a.suspension_ends_at,a.suspension_reason from public.agent_profiles a join public.users u on u.id=a.user_id where (${scope}::uuid is null or a.university_id=${scope}::uuid) and (${type}::text is null or a.agent_type=${type}) order by a.verified_at desc limit 100`,
  );
  return c.json({ rows: r.rows });
});
manageRoutes.get("/users/:id", async (c) => {
  const target = id(c.req.param("id"));
  const [profile, restrictions, posts, orders, applications, streak] =
    await Promise.all([
      database(c.env).execute(
        sql`select u.id,u.email,u.status,u.roles,u.created_at,p.display_name,p.username,p.university_id,p.current_level,p.matriculation_number,to_jsonb(p)->'settings'->>'birthDate' as birth_date,p.profile_image_url,p.cover_image_url,p.verification_status,coalesce((to_jsonb(p)->>'public_badge_verified')::boolean,p.verification_status::text='VERIFIED',false) public_badge_verified,coalesce(to_jsonb(p)->>'public_badge_kind','STANDARD') public_badge_kind from public.users u left join public.profiles p on p.user_id=u.id where u.id=${target}::uuid`,
      ),
      database(c.env).execute(
        sql`select id,kind,reason,ends_at,revoked_at from public.account_restrictions where user_id=${target}::uuid order by starts_at desc limit 20`,
      ),
      database(c.env).execute(
        sql`select id,title,status,created_at from public.feed_posts where author_user_id=${target}::uuid order by created_at desc limit 30`,
      ),
      database(c.env).execute(
        sql`select id,status,total_kobo,created_at from public.orders where buyer_user_id=${target}::uuid order by created_at desc limit 30`,
      ),
      database(c.env).execute(
        sql`select id,agent_type,status,kyc_status from public.agent_applications where user_id=${target}::uuid order by submitted_at desc`,
      ),
      database(c.env).execute(
        sql`select current_days,longest_days,goal_days,last_day from public.user_streaks where user_id=${target}::uuid`,
      ),
    ]);
  if (!firstRow(profile))
    throw new AppError(404, "NOT_FOUND", "User not found.");
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "user.activity.viewed",
    targetType: "user",
    targetId: target,
    requestId: c.get("requestId"),
  });
  return c.json({
    profile: firstRow(profile),
    restrictions: restrictions.rows,
    posts: posts.rows,
    orders: (await adminAccess(c.env,currentUser(c))).permissions.includes("finance.view") ? orders.rows : [],
    applications: applications.rows,
    streak: firstRow(streak),
  });
});
manageRoutes.post("/users/:id/restrictions", async (c) => {
  const actor = currentUser(c);
  const target = id(c.req.param("id"));
  if (actor.id === target)
    throw new AppError(
      409,
      "CONFLICT",
      "Use another administrator to review your account.",
    );
  const d = await input(
    c,
    z.object({
      kind: z.enum(["SUSPENDED", "BANNED"]),
      reason: z.string().trim().min(3).max(1000),
      endsAt: z.string().datetime().nullable(),
    }),
  );
  if (
    d.kind === "SUSPENDED" &&
    (!d.endsAt || new Date(d.endsAt).getTime() <= Date.now())
  )
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Choose a future suspension end time.",
    );
  const eventId = crypto.randomUUID();
  const client = sqlClient(c.env);
  await client.transaction([
    client`insert into public.account_restrictions(id,user_id,institution_id,kind,reason,ends_at,created_by) values(${eventId}::uuid,${target}::uuid,(select university_id from public.profiles where user_id=${target}::uuid),${d.kind},${d.reason},${d.kind === "BANNED" ? null : d.endsAt}::timestamptz,${actor.id}::uuid)`,
    client`insert into public.in_app_notifications(user_id,title,body,path,dedupe_key) values(${target}::uuid,${d.kind === "BANNED" ? "Your account is banned" : "Your account is suspended"},${d.reason},'/restricted',${eventId})`,
    client`insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key) values(${target}::uuid,'EMAIL',${d.kind === "BANNED" ? "KampusOne account banned" : "KampusOne account suspended"},${d.reason + " You can appeal through Help & support in the app."},${eventId})`,
  ]);
  await recordAudit(c.env, {
    actorUserId: actor.id,
    action: "account.restricted",
    targetType: "user",
    targetId: target,
    requestId: c.get("requestId"),
    metadata: { kind: d.kind, restrictionId: eventId },
  });
  return c.json({ id: eventId }, 201);
});
manageRoutes.delete("/users/:id/restrictions/:restrictionId", async (c) => {
  const target=id(c.req.param('id')),restrictionId=id(c.req.param('restrictionId'));
  const result=await database(c.env).execute(
    sql`with restored as(update public.account_restrictions set revoked_at=now(),revoked_by=${currentUser(c).id}::uuid where id=${restrictionId}::uuid and user_id=${target}::uuid and revoked_at is null returning id,user_id,institution_id),eligible as(select r.* from restored r where not exists(select 1 from public.account_restrictions other where other.user_id=r.user_id and other.id<>r.id and other.revoked_at is null and other.starts_at<=now() and(other.ends_at is null or other.ends_at>now()))),email as(insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)select user_id,'EMAIL','Your KampusOne account has been restored','Your KampusOne account has been restored. You can open the app and continue using your account. If you need help, contact support from your account settings.','account-restored:'||id::text from eligible on conflict(dedupe_key)do nothing),notice as(insert into public.in_app_notifications(user_id,institution_id,title,body,path,dedupe_key)select user_id,institution_id,'Your account has been restored','You can continue using KampusOne.','/account','account-restored:'||id::text from eligible on conflict(dedupe_key)do nothing)select id from restored`,
  );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "account.restriction.revoked",
    targetType: "user",
    targetId: c.req.param("id"),
    requestId: c.get("requestId"),
  });
  return c.json({ status: "revoked", changed:result.rows.length>0 });
});
manageRoutes.get("/applications/:id/documents", async (c) => {
  const result = await database(c.env).execute(
    sql`select d.*,a.legal_name,a.phone_e164,a.address_text,a.bank_status,a.bank_account_name,a.bank_account_last4,exists(select 1 from app_private.verified_people v where v.user_id=a.user_id) identity_recorded from public.agent_application_details d join public.agent_applications a on a.id=d.application_id where d.application_id=${id(c.req.param("id"))}::uuid`,
  );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "verification.documents.viewed",
    targetType: "agent_application",
    targetId: c.req.param("id"),
    requestId: c.get("requestId"),
  });
  const details=firstRow(result)??null;
  if(details&&await agentIntakeReady(c.env)){const submission=firstRow(await database(c.env).execute<{nin_last4:string;created_at:string;identity_matches:boolean}>(sql`select s.nin_last4,s.created_at,exists(select 1 from app_private.verified_people v where v.user_id=s.user_id and v.identity_fingerprint=s.nin_fingerprint) identity_matches from app_private.agent_identity_submissions s join public.agent_application_details d on d.application_id=s.application_id where s.application_id=${id(c.req.param('id'))}::uuid and s.client_request_id::text=d.role_details->>'clientRequestId' limit 1`));details.identity_submission=submission?{last4:submission.nin_last4,submittedAt:submission.created_at,verified:submission.identity_matches}:null;if(submission)details.identity_recorded=submission.identity_matches;}
  if(details&&!(await adminAccess(c.env,currentUser(c))).permissions.includes('finance.view')){
    delete details.bank_account_name;delete details.bank_account_last4;
  }
  return c.json({details});
});
manageRoutes.post('/applications/:id/nin',async c=>{
 const d=await input(c,z.object({reason:z.string().trim().min(10).max(200)}).strict()),actor=currentUser(c),target=id(c.req.param('id'));
 if(!await agentIntakeReady(c.env))throw new AppError(409,'CONFLICT','This application has no private NIN submission.');
 const rate=firstRow(await database(c.env).execute<{allowed:boolean}>(sql`select app_private.consume_request_rate_limit('NIN_REVEAL',${actor.id},20,3600,3600) allowed`));if(!rate?.allowed)throw new AppError(429,'RATE_LIMITED','Private identity viewing limit reached. Try again later.');
 const submission=firstRow(await database(c.env).execute<{user_id:string;institution_id:string;identity_envelope:IdentityEnvelope}>(sql`select s.user_id,s.institution_id,s.identity_envelope from app_private.agent_identity_submissions s join public.agent_application_details d on d.application_id=s.application_id where s.application_id=${target}::uuid and s.client_request_id::text=d.role_details->>'clientRequestId' limit 1`));
 if(!submission)throw new AppError(404,'NOT_FOUND','This application has no current NIN submission.');
 const nin=await decryptAgentNin(c.env,submission.identity_envelope,submission.user_id);
 await recordAudit(c.env,{actorUserId:actor.id,universityId:submission.institution_id,action:'identity.submission.viewed',targetType:'agent_application',targetId:target,requestId:c.get('requestId'),metadata:{reason:d.reason.replace(/\d{11}/g,'[identity redacted]')}});
 return c.json({nin,verified:false});
});
manageRoutes.post("/applications/:id/identity", async (c) => {
  const applicationId = id(c.req.param("id"));
  const d = await input(
    c,
    z
      .object({
        nin: z.string().regex(/^\d{11}$/),
        evidence: z.string().trim().min(20).max(1000),
      })
      .strict(),
  );
  const fingerprint = await identityFingerprint(c.env, d.nin);
  const applicant=firstRow(await database(c.env).execute<{user_id:string}>(sql`select user_id from public.agent_applications where id=${applicationId}::uuid`));
  if(applicant?.user_id===currentUser(c).id)throw new AppError(403,'FORBIDDEN','Another authorized reviewer must verify your identity.');
  if(await agentIntakeReady(c.env)){const submitted=firstRow(await database(c.env).execute<{fingerprint:string}>(sql`select s.nin_fingerprint as fingerprint from app_private.agent_identity_submissions s join public.agent_application_details details on details.application_id=s.application_id where s.application_id=${applicationId}::uuid and s.client_request_id::text=details.role_details->>'clientRequestId' limit 1`));if(submitted&&submitted.fingerprint!==fingerprint)throw new AppError(409,'CONFLICT','The reviewed NIN does not match the current applicant submission. Request a correction before recording identity approval.');}
  const result = await database(c.env).execute(sql`with recorded as (
    insert into app_private.verified_people(user_id,identity_fingerprint,verified_by)
    select a.user_id,${fingerprint},${currentUser(c).id}::uuid from public.agent_applications a
    join public.agent_application_details d on d.application_id=a.id
    join public.media_objects m on m.id=d.identity_document_id and m.owner_user_id=a.user_id and m.kind='kyc' and m.deleted_at is null
    where a.id=${applicationId}::uuid
    on conflict do nothing returning user_id
  ) select user_id from recorded union all select a.user_id from public.agent_applications a join app_private.verified_people v on v.user_id=a.user_id where a.id=${applicationId}::uuid and v.identity_fingerprint=${fingerprint} limit 1`);
  if (!firstRow(result))
    throw new AppError(
      409,
      "CONFLICT",
      "This identity is already linked to an account, or the uploaded evidence is unavailable.",
    );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "identity.review.recorded",
    targetType: "agent_application",
    targetId: applicationId,
    requestId: c.get("requestId"),
    metadata: { evidence: d.evidence.replace(/\d{11}/g,'[identity redacted]') },
  });
  return c.json({ status: "recorded" });
});
manageRoutes.post("/applications/:id/guardian", async (c) => {
  const d = await input(
    c,
    z.object({ evidence: z.string().trim().min(20).max(2000) }),
  );
  const r = await database(c.env).execute(
    sql`update public.agent_application_details set guardian_consent_at=now(),guardian_reviewed_by=${currentUser(c).id}::uuid,guardian_evidence=${d.evidence} where application_id=${id(c.req.param("id"))}::uuid and guardian_name is not null and guardian_phone is not null returning application_id`,
  );
  if (!firstRow(r))
    throw new AppError(404, "NOT_FOUND", "Guardian details not found.");
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "guardian.consent.verified",
    targetType: "agent_application",
    targetId: c.req.param("id"),
    requestId: c.get("requestId"),
  });
  return c.json({ status: "verified" });
});
manageRoutes.patch("/users/:id/streak", async (c) => {
  const d = await input(
    c,
    z.object({
      days: z.number().int().min(0).max(10000),
      reason: z.string().trim().min(3).max(1000),
    }),
  );
  await database(c.env).execute(
    sql`insert into public.user_streaks(user_id,current_days,longest_days,last_day) values(${id(c.req.param("id"))}::uuid,${d.days},${d.days},(now() at time zone 'Africa/Lagos')::date) on conflict(user_id) do update set current_days=excluded.current_days,longest_days=greatest(user_streaks.longest_days,excluded.current_days),last_day=excluded.last_day`,
  );
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id,
    action: "streak.adjusted",
    targetType: "user",
    targetId: c.req.param("id"),
    requestId: c.get("requestId"),
    metadata: d,
  });
  return c.json({ status: "saved" });
});

manageRoutes.post('/agents/:id/suspension',async c=>{
 const actor=currentUser(c),profileId=id(c.req.param('id'));
 const d=await input(c,z.object({kind:z.enum(['TEMPORARY','SUSPENDED','RESTORE']),reason:z.string().trim().min(3).max(1000),endsAt:z.string().datetime().nullable().optional()}).strict());
 if(d.kind==='TEMPORARY'&&(!d.endsAt||Date.parse(d.endsAt)<=Date.now()))throw new AppError(400,'BAD_REQUEST','Choose a future end date.');
 const profile=firstRow(await database(c.env).execute<{user_id:string;university_id:string;agent_type:string}>(sql`select user_id,university_id,agent_type from public.agent_profiles where id=${profileId}::uuid`));
 if(!profile)throw new AppError(404,'NOT_FOUND','Agent profile not found.');
 if(profile.user_id===actor.id)throw new AppError(409,'CONFLICT','Another administrator must review your agent role.');
 await database(c.env).execute(sql`update public.agent_profiles set status=${d.kind==='RESTORE'?'ACTIVE':d.kind==='TEMPORARY'?'PAUSED':'SUSPENDED'},suspension_ends_at=${d.kind==='TEMPORARY'?d.endsAt:null}::timestamptz,suspension_reason=${d.kind==='RESTORE'?null:d.reason} where id=${profileId}::uuid`);
 await recordAudit(c.env,{actorUserId:actor.id,universityId:profile.university_id,action:'agent.role.'+d.kind.toLowerCase(),targetType:'agent_profile',targetId:profileId,requestId:c.get('requestId'),metadata:{reason:d.reason,endsAt:d.endsAt??null,role:profile.agent_type}});
 return c.json({saved:true});
});
