import { personalAnalyticsQuery } from "../lib/personal-analytics";
import { supportAliasLookup } from "../lib/support-alias";
import { requestProfileCode, verifyProfileCode } from "../lib/profile-change-code";
import { Hono } from "hono";
import {currentAgentProfiles} from '../lib/agent-access';
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { database, firstRow, sqlClient } from "../lib/database";
import { input, id } from "../lib/input";
import { AppError } from "../lib/errors";
import { recordAudit } from "../lib/audit";
import { forgetAccountFiles } from "../lib/content-files";
import { requireProfileSafety } from "../lib/profile-safety";
import { chooseYear, openedYear, titleOfYear, yearCard, yearNow, yearOf } from "../lib/year";
import { currentUser, requireAuth } from "../middleware/auth";
import type { Bindings, Variables } from "../types";

export const accountRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();
accountRoutes.use("/*", requireAuth);
accountRoutes.get("/my-analytics", async (c) => {
  const user = currentUser(c);
  if (!user.universityId) throw new AppError(409, "CONFLICT", "Choose your campus to see analytics.");
  const days = z.enum(["7", "28", "90", "365"]).safeParse(c.req.query("days") ?? "7");
  if (!days.success) throw new AppError(400, "BAD_REQUEST", "Choose a supported date range.");
  const result = await database(c.env).execute(personalAnalyticsQuery(user.id, user.universityId, Number(days.data)));
  c.header("Cache-Control", "private, no-store");
  return c.json({ days: result.rows, timeZone: "Africa/Lagos" });
});
/** The summary of the year. Nobody but its owner can ask for it, and it can be switched off. */
accountRoutes.get("/year", async (c) => {
  const user = currentUser(c), now = yearNow(), wanted = Number(c.req.query("year")) || now.year, year = Math.min(now.year, Math.max(2026, Math.trunc(wanted)));
  c.header("Cache-Control", "private, no-store");
  // Settings only needs to know whether it is on.
  if (c.req.query("only") === "choice") return c.json({ year, open: now.open, off: Boolean(firstRow(await database(c.env).execute(sql`select 1 from app_private.year_choices where user_id=${user.id}::uuid and off`))) });
  const { off, opened, summary } = await yearOf(c.env, user.id, year);
  return c.json({ year, open: now.open, off, opened, summary, ...(summary ? titleOfYear(summary) : {}) });
});
accountRoutes.put("/year", async (c) => { const { off } = await input(c, z.object({ off: z.boolean() }).strict()); await chooseYear(c.env, currentUser(c).id, off); return c.json({ off }); });
accountRoutes.post("/year/opened", async (c) => { await openedYear(c.env, currentUser(c).id); return c.json({ saved: true }); });
accountRoutes.post("/year/card", async (c) => {
  const user = currentUser(c), allowed = firstRow(await database(c.env).execute<{ ok: boolean }>(sql`select app_private.consume_request_rate_limit('YEAR_CARD',${user.id},12,3600,3600) as ok`));
  if (!allowed?.ok) throw new AppError(429, "RATE_LIMITED", "Please wait before you make another picture.");
  const [{ off, summary }, person] = await Promise.all([yearOf(c.env, user.id, yearNow().year), database(c.env).execute<{ name: string | null }>(sql`select coalesce(nullif(first_name,''),split_part(display_name,' ',1)) name from public.profiles where user_id=${user.id}::uuid`)]);
  if (off || !summary) throw new AppError(409, "CONFLICT", "Your yearly summary is switched off.");
  try { return c.json({ mediaId: await yearCard(c.env, user, firstRow(person)?.name ?? "", summary) }); }
  catch (error) { console.warn(JSON.stringify({ level: "warn", event: "year.card_failed", reason: error instanceof Error ? error.message.slice(0, 60) : "unknown" })); throw new AppError(503, "PROVIDER_UNAVAILABLE", "The picture could not be made. Try again in a minute."); }
});
accountRoutes.get("/capabilities", async (c) => {
  const u = currentUser(c);
  const result = firstRow(await database(c.env).execute<{profiles: unknown[]; communities: unknown[]}>(sql`
    ${currentAgentProfiles(u.id, u.universityId)}
    select (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id',id,'agent_type',agent_type,'display_name',display_name,'status',status,
        'suspension_ends_at',suspension_ends_at,'suspension_reason',suspension_reason
      ) order by id),'[]'::jsonb)
      from current_profiles where status='ACTIVE' or status='PAUSED' and suspension_ends_at>now()
    ) as profiles, (
      select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by id),'[]'::jsonb)
      from public.cohort_communities
      where rep_user_id=${u.id}::uuid and institution_id=${u.universityId}::uuid and archived_at is null
    ) as communities
  `));
  return c.json({ profiles: result?.profiles ?? [], communities: result?.communities ?? [] });
});
const settingsSchema = z
  .object({
    appearance: z.enum(["system", "light", "dark"]),
    notifications: z.boolean(),
    marketing: z.boolean(),
    haptics: z.boolean(),
    hideCgpa: z.boolean(),
    hideReposts: z.boolean().optional(),
    voiceCalls: z.boolean().optional(),
  })
  .strict();
accountRoutes.get("/settings", async (c) => {
  const result = await database(c.env).execute(
    sql`select settings from public.profiles where user_id=${currentUser(c).id}::uuid`,
  );
  return c.json({ settings: firstRow(result)?.settings ?? {} });
});
accountRoutes.get("/blocked", async (c) => {
  await requireProfileSafety(c.env);
  const result = await database(c.env).execute(sql`
    select
      p.user_id,
      p.display_name,
      p.username,
      p.profile_image_url,
      blocks.reason,
      blocks.details,
      blocks.created_at
    from public.user_blocks blocks
    join public.profiles p on p.user_id=blocks.blocked_id and p.deleted_at is null
    where blocks.blocker_id=${currentUser(c).id}::uuid
    order by blocks.created_at desc
    limit 250
  `);
  return c.json({ profiles: result.rows });
});
accountRoutes.put("/settings", async (c) => {
  const settings = await input(c, settingsSchema);
  await database(c.env).execute(
    sql`update public.profiles set settings=coalesce(settings,'{}'::jsonb) || ${JSON.stringify(settings)}::jsonb, updated_at=now() where user_id=${currentUser(c).id}::uuid`,
  );
  return c.json({ settings });
});
accountRoutes.patch("/profile/roles",async c=>{
  const publicRoles=await input(c,z.object({vendor:z.boolean(),tutor:z.boolean(),rider:z.boolean()}).strict());
  await database(c.env).execute(sql`update public.profiles set settings=coalesce(settings,'{}'::jsonb) || jsonb_build_object('publicRoles',${JSON.stringify(publicRoles)}::jsonb),updated_at=now() where user_id=${currentUser(c).id}::uuid`);
  return c.json({publicRoles});
});
accountRoutes.post("/profile-code", async (c) => {
  const { purpose } = await input(c, z.object({purpose: z.enum(["IDENTITY","ACADEMIC"])}).strict());
  await requestProfileCode(c.env, currentUser(c), purpose);
  return c.json({ status: "sent" });
});
accountRoutes.put("/avatar", async (c) => {
  const { avatarId } = await input(c, z.object({ avatarId: z.number().int().min(1).max(31) }).strict());
  const profileImage = "k1:avatar:" + avatarId;
  await database(c.env).execute(sql`
    update public.profiles set profile_image_url=${profileImage}, updated_at=now()
    where user_id=${currentUser(c).id}::uuid and deleted_at is null
  `);
  return c.json({ profileImage });
});
const academicChanges = z.object({
  school: z.object({
    universityId: z.string().uuid(), facultyId: z.string().uuid(),
    departmentId: z.string().uuid(), courseId: z.string().uuid().nullable(),
  }).strict().optional(),
  matriculationNumber: z.string().trim().min(3).max(40).nullable().optional(),
  study: z.object({
    admissionYear: z.number().int().min(1950).max(new Date().getFullYear()+1),
    graduationYear: z.number().int().min(2020).max(2200),
    currentLevel: z.string().regex(/^[1-9]00$/),
  }).strict().refine(value=>value.graduationYear>=value.admissionYear,"Check your graduation year.").optional(),
  verificationCode: z.string().regex(/^\d{6}$/),
}).strict().refine(value=>value.school || value.study || value.matriculationNumber !== undefined);

accountRoutes.patch("/academic-profile", async (c) => {
  const user = currentUser(c);
  const { school, study, matriculationNumber, verificationCode } = await input(c, academicChanges);
  await verifyProfileCode(c.env, user, "ACADEMIC", verificationCode);
  const db = database(c.env);
  if (school) {
    const matching = firstRow(await db.execute(sql`
      select u.id from public.universities u
      join public.faculties f on f.university_id=u.id and f.deleted_at is null
      join public.departments d on d.faculty_id=f.id and d.deleted_at is null
      where u.id=${school.universityId}::uuid and u.deleted_at is null
        and f.id=${school.facultyId}::uuid and d.id=${school.departmentId}::uuid
        and (${school.courseId}::uuid is null or exists (
          select 1 from public.courses where id=${school.courseId}::uuid and department_id=d.id and deleted_at is null
        ))
    `));
    if (!matching) throw new AppError(400, "BAD_REQUEST", "Choose a department and programme at your selected school.");
  }
  if (matriculationNumber && firstRow(await db.execute(sql`
    select 1 from public.profiles where university_id=${school?.universityId ?? user.universityId}::uuid
      and matriculation_number=${matriculationNumber} and user_id<>${user.id}::uuid and deleted_at is null
  `))) throw new AppError(409, "CONFLICT", "That matric number is already in use at this university.");

  // A change to the student directory must never move business roles, grades or operator access.
  const changedUniversity = school && school.universityId !== user.universityId;
  const saved = firstRow(await db.execute(sql`
    update public.profiles set
      ${school ? sql`university_id=${school.universityId}::uuid, faculty_id=${school.facultyId}::uuid,
        department_id=${school.departmentId}::uuid, course_id=${school.courseId}::uuid,
        provisional_academic_submission_id=null,` : sql``}
      ${study ? sql`current_level=${study.currentLevel}, admission_year=${study.admissionYear},
        graduation_year=${study.graduationYear},` : sql``}
      ${matriculationNumber !== undefined || changedUniversity ? sql`matriculation_number=${matriculationNumber ?? null},` : sql``}
      updated_at=now()
    where user_id=${user.id}::uuid and university_id is not distinct from ${user.universityId}::uuid
      and onboarding_completed_at is not null and deleted_at is null returning user_id
  `));
  if (!saved) throw new AppError(409, "CONFLICT", "Your profile has changed. Reopen Account information and try again.");
  await recordAudit(c.env, { actorUserId:user.id, action:"profile.academics_updated",
    targetType:"user", targetId:user.id, requestId:c.get("requestId") });
  return c.json({status:"saved"});
});
accountRoutes.patch("/profile", async (c) => {
  const user = currentUser(c);
  const data = await input(
    c,
    z
      .object({
        firstName: z.string().trim().min(1).max(60),
        lastName: z.string().trim().min(1).max(60),
        username: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9_]{3,30}$/),
        biography: z.string().trim().max(300),
        verificationCode: z.string().regex(/^\d{6}$/).optional(),
        publicRoles: z.object({ vendor:z.boolean(), tutor:z.boolean(), rider:z.boolean() }).strict().optional(),
      })
      .strict(),
  );
  const conflict = await database(c.env).execute(
    sql`select id from public.profiles where lower(username)=${data.username} and user_id<>${user.id}::uuid and deleted_at is null limit 1`,
  );
  if (firstRow(conflict))
    throw new AppError(409, "CONFLICT", "That username is already in use.");
  const current = firstRow(await database(c.env).execute<{ first_name:string | null; last_name:string | null; username:string | null }>(sql`
    select first_name,last_name,username from public.profiles where user_id=${user.id}::uuid and deleted_at is null
  `));
  if (!current) throw new AppError(404, "NOT_FOUND", "Profile unavailable.");
  const identityChanged = current.first_name !== data.firstName || current.last_name !== data.lastName || current.username !== data.username;
  if (identityChanged) await verifyProfileCode(c.env, user, "IDENTITY", data.verificationCode);
  const saved = await database(c.env).execute(
    sql`update public.profiles set first_name=${data.firstName},last_name=${data.lastName},display_name=${data.firstName + " " + data.lastName},username=${data.username},biography=${data.biography},settings=case when ${data.publicRoles !== undefined} then coalesce(settings,'{}'::jsonb) || jsonb_build_object('publicRoles',${JSON.stringify(data.publicRoles ?? {})}::jsonb) else settings end,updated_at=now() where user_id=${user.id}::uuid and deleted_at is null
      and first_name is not distinct from ${current.first_name}
      and last_name is not distinct from ${current.last_name}
      and username is not distinct from ${current.username} returning user_id`,
  );
  if (!firstRow(saved)) throw new AppError(409, "CONFLICT", "Your profile changed. Reopen it and try again.");
  await recordAudit(c.env, {
    actorUserId: user.id,
    action: "profile.updated",
    targetType: "user",
    targetId: user.id,
    requestId: c.get("requestId"),
  });
  return c.json({ status: "saved" });
});
accountRoutes.get("/sessions", async (c) => {
  const result = await database(c.env).execute(
    sql`select id,device_label,last_used_at,created_at,expires_at from public.refresh_tokens where user_id=${currentUser(c).id}::uuid and revoked_at is null and expires_at>now() order by last_used_at desc limit 30`,
  );
  return c.json({ sessions: result.rows });
});
accountRoutes.delete("/sessions/:id", async (c) => {
  await database(c.env).execute(
    sql`update public.refresh_tokens set revoked_at=coalesce(revoked_at,now()) where user_id=${currentUser(c).id}::uuid and family_id in(select family_id from public.refresh_tokens where id=${id(c.req.param("id"))}::uuid and user_id=${currentUser(c).id}::uuid)`,
  );
  return c.json({ status: "revoked" });
});
async function supportThreadsReady(env: Bindings) {
  return firstRow(await database(env).execute<{ ready: boolean }>(sql`select to_regclass('public.support_request_messages') is not null as ready`))?.ready ?? false;
}
type StudentThreadMessage = { id: string; request_id: string; author_user_id: string | null; author_role: string; body: string; created_at: string };
/** Student view of their own tickets. Show only the team label or an approved public alias. */
async function studentSupport(env: Bindings, userId: string, requestId?: string) {
  const requests = await database(env).execute<{ id: string; category: string; subject: string; body: string; status: string; reply: string | null; created_at: string; last_message_at: string | null; awaiting: string }>(sql`
    select id, category, subject, body, status, reply, created_at, last_message_at, awaiting from public.support_requests
    where user_id = ${userId}::uuid and (${requestId ?? null}::uuid is null or id = ${requestId ?? null}::uuid)
    order by coalesce(last_message_at, created_at) desc limit 50`);
  const ids = requests.rows.map((r) => r.id);
  const messages = ids.length ? await database(env).execute<StudentThreadMessage>(sql`
    select m.id, m.request_id, m.author_user_id, m.author_role, m.body, m.created_at from public.support_request_messages m
    where m.request_id = any(${sql.param(ids)}::uuid[]) order by m.position`) : { rows: [] as StudentThreadMessage[] };
  const lookup = supportAliasLookup(env.SUPPORT_PUBLIC_NAMES);
  return requests.rows.map((r) => ({
    ...r,
    messages: messages.rows.filter((m) => m.request_id === r.id).map((m) => {
      const author = m.author_role === "STUDENT" ? "you" : m.author_role === "SYSTEM" ? "system" : m.author_role === "AUTOMATED" ? "guide" : "support";
      const alias = m.author_role === "STAFF" || m.author_role === "SYSTEM" ? lookup(m.author_user_id) : null;
      return {
        id: m.id, author, createdAt: m.created_at,
        authorName: author === "you" ? "You" : author === "guide" ? "KampusOne guide" : alias ?? "KampusOne Support",
        body: author === "system" && alias && m.body === "A KampusOne support team member has joined this conversation."
          ? alias + " joined the conversation" : m.body,
      };
    }),
  }));
}
accountRoutes.get("/support", async (c) => {
  if (!(await supportThreadsReady(c.env))) {
    const result = await database(c.env).execute(
      sql`select id,category,subject,body,status,reply,created_at from public.support_requests where user_id=${currentUser(c).id}::uuid order by created_at desc limit 50`,
    );
    return c.json({ requests: result.rows });
  }
  return c.json({ threaded: true, requests: await studentSupport(c.env, currentUser(c).id) });
});
accountRoutes.get("/support/:id", async (c) => {
  if (!(await supportThreadsReady(c.env))) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Support conversations are being updated. Try again shortly.");
  const [request] = await studentSupport(c.env, currentUser(c).id, id(c.req.param("id")));
  if (!request) throw new AppError(404, "NOT_FOUND", "This support request is not available.");
  return c.json({ request });
});
accountRoutes.post("/support", async (c) => {
  const user = currentUser(c);
  const data = await input(
    c,
    z
      .object({
        category: z.enum([
          "ACCOUNT",
          "ORDER",
          "TUTORIAL",
          "DELIVERY",
          "PAYMENT",
          "SAFETY",
          "CONTENT",
          "APPEAL",
          "PRIVACY",
        ]),
        subject: z.string().trim().min(3).max(160),
        body: z.string().trim().min(5).max(4000),
        // Optional so the current APK keeps working; newer clients send one so a retry never opens a second ticket.
        clientRequestId: z.string().uuid().optional(),
      })
      .strict(),
  );
  const threaded = await supportThreadsReady(c.env);
  if (threaded && data.clientRequestId) {
    const existing = firstRow(await database(c.env).execute<{ id: string; status: string }>(sql`select id, status from public.support_requests where user_id=${user.id}::uuid and client_request_id=${data.clientRequestId}::uuid`));
    if (existing) return c.json(existing, 200);
  }
  const count = await database(c.env).execute<{ total: number }>(
    sql`select count(*)::int total from public.support_requests where user_id=${user.id}::uuid and created_at>now()-interval '1 hour'`,
  );
  if (Number(firstRow(count)?.total) >= 5)
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Please wait before opening another request.",
    );
  if (threaded) {
    const opened = firstRow(await database(c.env).execute<{ id: string; status: string; created: boolean }>(sql`
      select id, status, created from app_private.support_open_request(${user.id}::uuid, ${user.universityId ?? null}::uuid, ${data.category}, ${data.subject}, ${data.body}, ${data.clientRequestId ?? crypto.randomUUID()}::uuid)`));
    return c.json({ id: opened?.id, status: opened?.status }, opened?.created ? 201 : 200);
  }
  const result = await database(c.env).execute(
    sql`insert into public.support_requests(user_id,institution_id,category,subject,body) values(${user.id}::uuid,${user.universityId}::uuid,${data.category},${data.subject},${data.body}) returning id,status`,
  );
  return c.json(firstRow(result), 201);
});
accountRoutes.post("/support/:id/messages", async (c) => {
  const user = currentUser(c), requestId = id(c.req.param("id"));
  if (!(await supportThreadsReady(c.env))) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Support conversations are being updated. Try again shortly.");
  const data = await input(c, z.object({ body: z.string().trim().min(1).max(4000), clientRequestId: z.string().uuid() }).strict());
  const recent = firstRow(await database(c.env).execute<{ total: number }>(sql`select count(*)::int total from public.support_request_messages where author_user_id=${user.id}::uuid and author_role='STUDENT' and created_at>now()-interval '1 hour'`));
  if (Number(recent?.total) >= 30) throw new AppError(429, "RATE_LIMITED", "Please wait a little before sending another message.");
  try {
    const result = firstRow(await database(c.env).execute<{ message_id: string; created: boolean; status: string }>(sql`
      select message_id, created, status from app_private.support_post_message(${requestId}::uuid, ${user.id}::uuid, 'STUDENT', ${data.body}, ${data.clientRequestId}::uuid, null)`));
    return c.json({ messageId: result?.message_id, status: result?.status }, result?.created ? 201 : 200);
  } catch (error) {
    if (error instanceof Error && error.message.includes("SUPPORT_REQUEST_NOT_FOUND")) throw new AppError(404, "NOT_FOUND", "This support request is not available.");
    throw error;
  }
});
/** The phone keeps the challenge while the code is on its way. The code itself belongs to this account alone. */
accountRoutes.post("/deletion/code", async (c) => {
  const user = currentUser(c);
  if (user.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(409, "CONFLICT", "This account runs KampusOne. Give the platform to another administrator before you delete it.");
  await requestProfileCode(c.env, { id: user.id, email: user.email }, "DELETION");
  return c.json({ challengeId: crypto.randomUUID() });
});
const deletionStops: Record<string, string> = {
  OWNER: "This account runs KampusOne. Give the platform to another administrator before you delete it.",
  BALANCE: "There is still money in your wallet. Withdraw it first, then delete your account.",
  PAYOUT: "A withdrawal is still on its way to your bank. Delete your account when it has arrived.",
  ORDER: "You still have an open order. Delete your account when it is delivered, refunded or cancelled.",
};
accountRoutes.post("/deletion/confirm", async (c) => {
  const user = currentUser(c), request = await input(c, z.object({ challengeId: z.string().uuid(), code: z.string().regex(/^\d{6}$/), confirmation: z.literal("DELETE"), reason: z.string().trim().max(1000).optional() }).strict(), { code: "Enter the 6-digit code", confirmation: "Type DELETE" });
  await verifyProfileCode(c.env, { id: user.id, email: user.email }, "DELETION", request.code);
  const result = firstRow(await database(c.env).execute<{ result: string }>(sql`select app_private.delete_account(${user.id}::uuid,'SELF',${request.reason ?? ""},24) result`))?.result ?? "GONE";
  if (deletionStops[result]) throw new AppError(409, "CONFLICT", deletionStops[result]);
  if (result === "DELETED") forgetAccountFiles(c, user.id);
  if (result === "DELETED") await recordAudit(c.env, { actorUserId: user.id, universityId: user.universityId, action: "account.deleted", targetType: "user", targetId: user.id, requestId: c.get("requestId"), metadata: { by: "SELF" } });
  return c.json({ status: "deleted" });
});
accountRoutes.get("/notifications", async (c) => {
  const result = await database(c.env).execute(
    sql`select id,title,body,path,read_at,created_at from public.in_app_notifications where user_id=${currentUser(c).id}::uuid and coalesce(dedupe_key,'') not like 'message:%' and coalesce(path,'') not like '/conversation%' order by created_at desc limit 50`,
  );
  return c.json({ notifications: result.rows });
});
accountRoutes.patch("/notifications/:id", async (c) => {
  await database(c.env).execute(
    sql`update public.in_app_notifications set read_at=coalesce(read_at,now()) where id=${id(c.req.param("id"))}::uuid and user_id=${currentUser(c).id}::uuid`,
  );
  return c.json({ status: "read" });
});
accountRoutes.get("/restrictions", async (c) => {
  const result = await database(c.env).execute(
    sql`select kind,reason,ends_at from public.account_restrictions where user_id=${currentUser(c).id}::uuid and revoked_at is null and starts_at<=now() and (ends_at is null or ends_at>now()) order by starts_at desc limit 1`,
  );
  return c.json({ restriction: firstRow(result) ?? null });
});
type StreakRow = {
  current_days: number;
  longest_days: number;
  goal_days: number;
  last_day: string | null;
};

function databaseErrorCode(error: unknown) {
  let current: unknown = error;
  for (let depth = 0; depth < 4; depth += 1) {
    if (!current || typeof current !== "object") return undefined;
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

function isStreakSchemaDrift(error: unknown) {
  const code = databaseErrorCode(error);
  // 42P01 = missing relation, 42883 = missing function. Older production
  // schemas can still have user_streaks while the activity ledger rolls out.
  return code === "42P01" || code === "42883";
}

async function streakSnapshot(env: Bindings, userId: string) {
  const db = database(env);
  const days = db.execute<{ day: string }>(
    sql`select day::text from public.streak_activity_days where user_id=${userId}::uuid and day >= (now() at time zone 'Africa/Lagos')::date-365 order by day`,
  ).then((activity) => ({ days: activity.rows.map((row) => row.day) }), (error: unknown) => ({ error }));
  const [result, today] = await Promise.all([
    db.execute<StreakRow>(sql`select
    case when last_day >= (now() at time zone 'Africa/Lagos')::date-1 then current_days else 0 end current_days,
    longest_days,goal_days,last_day::text
    from public.user_streaks where user_id=${userId}::uuid`),
    db.execute<{ today: string }>(sql`select (now() at time zone 'Africa/Lagos')::date::text as today`),
  ]);
  const streak =
    firstRow(result) ?? {
      current_days: 0,
      longest_days: 0,
      goal_days: 7,
      last_day: null,
    };

  let activityDays: string[];
  const activity = await days;
  if ("days" in activity) activityDays = activity.days;
  else {
    if (!isStreakSchemaDrift(activity.error)) throw activity.error;
    // The legacy streak row still records the genuine last check-in. Preserve
    // that day instead of failing the entire page while the activity table is
    // unavailable.
    const activityDaysFromCurrentRun: string[] = [];
    if (streak.last_day && streak.current_days > 0) {
      const end = new Date(streak.last_day + "T12:00:00Z");
      for (let index = streak.current_days - 1; index >= 0; index -= 1) {
        const day = new Date(end);
        day.setUTCDate(end.getUTCDate() - index);
        activityDaysFromCurrentRun.push(day.toISOString().slice(0, 10));
      }
    }
    activityDays = activityDaysFromCurrentRun;
  }

  const clock = firstRow(today);
  return {
    streak,
    activityDays,
    timezone: "Africa/Lagos",
    today: clock?.today,
  };
}

async function checkInStreak(env: Bindings, userId: string) {
  const db = database(env);
  try {
    await db.execute(
      sql`select * from app_private.check_in_streak(${userId}::uuid)`,
    );
    return;
  } catch (error) {
    if (!isStreakSchemaDrift(error)) throw error;
  }

  // Compatibility path for a database that has the original user_streaks
  // table but has not completed the activity-ledger/function rollout yet.
  await db.execute(sql`
    insert into public.user_streaks(user_id,current_days,longest_days,last_day)
    values(${userId}::uuid,1,1,(now() at time zone 'Africa/Lagos')::date)
    on conflict(user_id) do update set
      current_days=case
        when user_streaks.last_day=excluded.last_day then user_streaks.current_days
        when user_streaks.last_day=excluded.last_day-1 then user_streaks.current_days+1
        else 1
      end,
      longest_days=greatest(
        user_streaks.longest_days,
        case
          when user_streaks.last_day=excluded.last_day then user_streaks.current_days
          when user_streaks.last_day=excluded.last_day-1 then user_streaks.current_days+1
          else 1
        end
      ),
      last_day=excluded.last_day,
      updated_at=now()
  `);
}

accountRoutes.get("/streak", async (c) =>
  c.json(await streakSnapshot(c.env, currentUser(c).id)),
);
accountRoutes.post("/streak", async (c) => {
  await checkInStreak(c.env, currentUser(c).id);
  return c.json(await streakSnapshot(c.env, currentUser(c).id));
});
accountRoutes.post("/streak/check-in", async (c) => {
  await checkInStreak(c.env, currentUser(c).id);
  return c.json(await streakSnapshot(c.env, currentUser(c).id));
});
accountRoutes.patch("/streak", async (c) => {
  const data = await input(
    c,
    z.object({ goalDays: z.number().int().min(1).max(365) }),
  );
  await database(c.env).execute(
    sql`insert into public.user_streaks(user_id,goal_days) values(${currentUser(c).id}::uuid,${data.goalDays}) on conflict(user_id) do update set goal_days=excluded.goal_days,updated_at=now()`,
  );
  return c.json({ status: "saved" });
});
accountRoutes.get("/guidelines", async (c) => {
  const user = currentUser(c);
  try {
    const result = await database(c.env).execute(
      sql`select
        g.id,
        g.title,
        g.body,
        g.source_url,
        g.published_at,
        nullif(to_jsonb(g)->>'source_page','')::integer as source_page,
        to_jsonb(g)->>'issuing_institution' as issuing_institution,
        nullif(to_jsonb(g)->>'document_date','')::date as document_date,
        nullif(to_jsonb(g)->>'effective_from','')::date as effective_from,
        to_jsonb(g)->>'session_label' as session_label,
        to_jsonb(g)->>'programme_name' as programme_name,
        coalesce(nullif(to_jsonb(g)->>'version','')::integer,1) as version
      from public.institution_guidelines g
      join public.profiles p on p.user_id=${user.id}::uuid
      left join public.courses course on course.id=p.course_id
      where g.institution_id=p.university_id
        and (g.department_id is null or g.department_id=p.department_id)
        and (
          nullif(to_jsonb(g)->>'faculty_id','') is null
          or nullif(to_jsonb(g)->>'faculty_id','')::uuid=p.faculty_id
        )
        and (
          nullif(to_jsonb(g)->>'programme_name','') is null
          or to_jsonb(g)->>'programme_name'=course.name
        )
        and (
          nullif(to_jsonb(g)->>'session_label','') is null
          or to_jsonb(g)->>'session_label'=p.settings->>'academicSession'
        )
        and (
          nullif(to_jsonb(g)->>'effective_from','') is null
          or nullif(to_jsonb(g)->>'effective_from','')::date<=(now() at time zone 'Africa/Lagos')::date
        )
        and g.status='PUBLISHED'
      order by g.updated_at desc
      limit 50`,
    );
    return c.json({ guidelines: result.rows });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "42P01") {
      return c.json({ guidelines: [] });
    }
    throw error;
  }
});
