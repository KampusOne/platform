import { aiLimit } from "./ai-provider";
import { sha256 } from "./security";
import type { AuthenticatedUser, Bindings } from "../types";
import { sql } from "drizzle-orm";
import { database, firstRow, sqlClient } from "./database";
import { AppError } from "./errors";

export type AIQuota = { user: number; global: number; unlimited: boolean };
export type AITier = "standard" | "pro";

/**
 * The plan in force now: the paid period that covers today (never a future renewal), a subscription
 * from before periods were kept, or a free plan given by staff. The higher one counts (min, because "pro" sorts before "standard").
 */
export async function activePaidAITier(env: Bindings, user: AuthenticatedUser): Promise<AITier | null> {
  if (env.UNIFIED_SCHEMA_READY !== "true") return null;
  return firstRow(await database(env).execute<{ tier: AITier | null }>(sql`
    with live as (select tier,current_period_end>now() running from app_private.ai_subscriptions where user_id=${user.id}::uuid and status='ACTIVE'),
      periods as (select tier,starts_at<=now() and ends_at>now() now from app_private.kira_billing_periods where user_id=${user.id}::uuid)
    select min(tier) tier from (
      select tier from periods where now and exists(select 1 from live where running)
      union all select tier from live where running and not exists(select 1 from periods)
      union all select tier from app_private.plan_gifts where user_id=${user.id}::uuid and ended_at is null and starts_at<=now() and ends_at>now()) found
  `))?.tier ?? null;
}

/**
 * The caller must pass currentUser(c), resolved by requireAuth from public.users.
 * Never accept an email, role or unlimited flag from a request or profile metadata.
 * Hashes keep raw account addresses out of deployment configuration; they are not
 * secrets and are not authentication credentials. Only the Worker can grant this.
 */
export async function resolveAIQuota(env: Bindings, user: AuthenticatedUser): Promise<AIQuota> {
  const allowed = new Set((env.AI_UNLIMITED_EMAIL_HASHES ?? "")
    .split(/[\s,]+/)
    .map(value => value.toLowerCase())
    .filter(value => /^[a-f0-9]{64}$/.test(value)));
  const email = user.email.trim().toLowerCase();
  const unlimited = Boolean(user.id && email && allowed.size && allowed.has(await sha256(email)));
  return {
    user: aiLimit(env.AI_DAILY_USER_LIMIT, 5, 100),
    global: aiLimit(env.AI_DAILY_GLOBAL_LIMIT, 100, 100000),
    unlimited,
  };
}

export function aiAllowance(quota: AIQuota, used: number, globalUsed: number, resetsAt: string) {
  return {
    unlimited: quota.unlimited,
    limit: quota.unlimited ? null : quota.user,
    used,
    remaining: quota.unlimited ? null : Math.max(0, quota.user - used),
    resetsAt,
    globalAvailable: globalUsed < quota.global,
    policy: quota.unlimited
      ? "No personal daily AI cap. Shared service and provider limits still apply. Attempts remain recorded; retrying an existing request does not call the provider again."
      : "One reservation per new attempt. Provider failures count; replaying the same request is free. Invalid files, missing configuration and rejected reservations do not count.",
  };
}

export type AcademicImportKind = "calendar" | "timetable" | "image" | "document";
/** A plan's weekly number, or the two starting values. Calendars are longer to read, so smaller plans get fewer. */
export function academicImportLimits(plan: boolean | number) {
  const limit = typeof plan === "number" ? plan : plan ? 30 : 5;
  return { limit, calendarLimit: limit >= 30 ? limit : Math.ceil(limit * 0.6) };
}
export async function academicImportUsage(env: Bindings, user: AuthenticatedUser, plan: boolean | number) {
  const limits = academicImportLimits(plan);
  const row = firstRow(await database(env).execute<{ ready: boolean }>(sql`select to_regclass('app_private.academic_import_usage') is not null as ready`));
  if (!row?.ready) return { ...limits, available: false, used: 0, remaining: limits.limit, calendar: { limit: limits.calendarLimit, used: 0, remaining: limits.calendarLimit }, resetsAt: null };
  const usage = firstRow(await database(env).execute<{ used: number; calendar_used: number; resets_at: string }>(sql`
    select count(*)::int as used,count(*) filter(where kind='calendar')::int as calendar_used,
    ((date_trunc('week',now() at time zone 'Africa/Lagos')+interval '7 days') at time zone 'Africa/Lagos') as resets_at
    from app_private.academic_import_usage usage where user_id=${user.id}::uuid
    and created_at>=(date_trunc('week',now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos')
    and not (exists(select 1 from app_private.ai_requests request where request.user_id=usage.user_id and (request.idempotency_key=usage.request_id or request.result->>'mediaId'=usage.request_id::text)
        and (request.status='FAILED' or (request.status='PROCESSING' and request.created_at<now()-interval '5 minutes')))
      and not exists(select 1 from app_private.ai_requests request where request.user_id=usage.user_id and (request.idempotency_key=usage.request_id or request.result->>'mediaId'=usage.request_id::text)
        and (request.status='COMPLETED' or (request.status='PROCESSING' and request.created_at>=now()-interval '5 minutes'))))
  `));
  const used = Number(usage?.used ?? 0), calendarUsed = Number(usage?.calendar_used ?? 0);
  return { ...limits, available: true, used, remaining: Math.max(0, limits.limit-used), calendar: { limit: limits.calendarLimit, used: calendarUsed, remaining: Math.max(0, limits.calendarLimit-calendarUsed) }, resetsAt: usage?.resets_at ?? null };
}
/** Call only after validation and an AI request idempotency claim, before provider I/O. */
export async function consumeAcademicImportQuota(env: Bindings, user: AuthenticatedUser, kind: AcademicImportKind, requestId: string, plan: boolean | number) {
  const limits = academicImportLimits(plan);
  const ready = firstRow(await database(env).execute<{ ready: boolean }>(sql`select to_regprocedure('app_private.reserve_academic_import(uuid,uuid,uuid,text,integer,integer)') is not null as ready`));
  if (!ready?.ready) throw new AppError(503,"PROVIDER_UNAVAILABLE","Imports are being updated. You can still add your data manually.",{reason:"IMPORT_QUOTA_NOT_READY"});
  const client = sqlClient(env);
  // Failed scans and dead jobs are refundable; completed results and live jobs
  // still hold one reservation. Serialise cleanup with the existing quota lock,
  // then let reserve_academic_import recheck the fresh counts in this transaction.
  // This also restores allowances spent on failures before this fix shipped.
  // A file holds its credit under the file's own id, so a second try with the
  // same file is free. The credit goes back when no try with it succeeded.
  const results = await client.transaction([
    client`select pg_advisory_xact_lock(hashtextextended(${user.id}::text||':academic-import',0))`,
    client`delete from app_private.academic_import_usage usage where usage.user_id=${user.id}::uuid and usage.request_id<>${requestId}::uuid
      and exists(select 1 from app_private.ai_requests request where request.user_id=usage.user_id and (request.idempotency_key=usage.request_id or request.result->>'mediaId'=usage.request_id::text)
        and (request.status='FAILED' or (request.status='PROCESSING' and request.created_at<now()-interval '5 minutes')))
      and not exists(select 1 from app_private.ai_requests request where request.user_id=usage.user_id and (request.idempotency_key=usage.request_id or request.result->>'mediaId'=usage.request_id::text)
        and (request.status='COMPLETED' or (request.status='PROCESSING' and request.created_at>=now()-interval '5 minutes')))`,
    client`select app_private.reserve_academic_import(${user.id}::uuid,${user.universityId}::uuid,${requestId}::uuid,${kind},${limits.limit},${limits.calendarLimit}) as status`,
  ], {isolationLevel:'ReadCommitted'});
  const result = results[2]?.[0] as {status:string} | undefined;
  if (result?.status === "RESERVED" || result?.status === "REPLAY") return;
  const usage = await academicImportUsage(env,user,plan);
  throw new AppError(429,"RATE_LIMITED",result?.status === "CALENDAR_LIMIT"
    ? `You've used your ${limits.calendarLimit} calendar imports this week. Manual entries are still available.`
    : `You've used your ${limits.limit} imports this week. Manual entries and grades are still available.`,
    {reason:result?.status === "CALENDAR_LIMIT"?"IMPORT_CALENDAR_LIMIT":"IMPORT_WEEK_LIMIT",resetsAt:usage.resetsAt,imports:usage,upgrade:limits.limit<30});
}
