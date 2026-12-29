import { sql } from "drizzle-orm";
import { database, firstRow } from "./database";
import { aiLimit } from "./ai-provider";
import { resolveAIQuota, activePaidAITier } from "./ai-quota";
import { setting } from "./platform-settings";
import type { AuthenticatedUser, Bindings } from "../types";
export const CHAT_WINDOW_SECONDS = 15 * 60;
export const STUDY_MODES = ["summary", "explanation", "notes", "quiz"] as const;
export const isStudyGeneration = (mode: string) => (STUDY_MODES as readonly string[]).includes(mode);
export async function studentExperienceReady(env: Bindings) {
  if (env.UNIFIED_SCHEMA_READY !== "true") return false;
  return firstRow(await database(env).execute<{ ready: boolean }>(sql`select to_regclass('public.profile_follows') is not null and to_regclass('app_private.ai_subscriptions') is not null and exists(select 1 from information_schema.columns where table_schema='public' and table_name='timetable_entries' and column_name='occurs_on') as ready`))?.ready === true;
}
/** What this account may use now. Staff change the numbers under Plans; the first values match the old fixed ones. */
export async function studentAIPolicy(env: Bindings, user: AuthenticatedUser) {
  const [base, ready, plans] = await Promise.all([resolveAIQuota(env, user), studentExperienceReady(env), setting(env, "plans")]);
  const paidTier = ready ? await activePaidAITier(env,user) : null;
  const pro = paidTier === "pro" || base.unlimited, plan = pro ? "pro" as const : paidTier === "standard" ? "standard" as const : "free" as const, limits = plans[plan];
  const free = plan === "free";
  return { ...base, pro, paidTier, complimentary: base.unlimited, plan, planName: limits.name,
    chat: free && limits.messages === 15 ? aiLimit(env.AI_CHAT_WINDOW_LIMIT, 15, 60) : limits.messages,
    study: free && limits.studySessions === 5 ? aiLimit(env.AI_STUDY_TRIAL_LIMIT, 5, 50) : limits.studySessions,
    studyMonthly: limits.studyMonthly, imports: limits.imports, voiceSeconds: limits.voiceSeconds };
}
export async function studentAIUsage(env: Bindings, userId: string) {
  const row = firstRow(await database(env).execute<{ chat_used: number; study_used: number; day_used: number; total: number; chat_resets_at: string | null; burst_resets_at:string|null; month_used:number; timetable_used:number }>(sql`
    select count(*) filter(where user_id=${userId}::uuid and mode='study' and created_at>now()-interval '15 minutes')::int as chat_used,
      count(*) filter(where user_id=${userId}::uuid and mode in ('summary','explanation','notes','quiz') and status in ('COMPLETED','PROCESSING'))::int as study_used,
      count(*) filter(where user_id=${userId}::uuid and created_at>=(date_trunc('day',now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'))::int as day_used,
      count(*) filter(where created_at>=(date_trunc('day',now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'))::int as total,
      count(*) filter(where user_id=${userId}::uuid and mode in ('summary','explanation','notes','quiz') and status in ('COMPLETED','PROCESSING') and created_at>=date_trunc('month',now()))::int as month_used,
      count(*) filter(where user_id=${userId}::uuid and mode='timetable' and created_at>=(date_trunc('day',now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'))::int as timetable_used,
      min(created_at+interval '15 minutes') filter(where user_id=${userId}::uuid and created_at>now()-interval '15 minutes') as burst_resets_at,
      min(created_at+interval '15 minutes') filter(where user_id=${userId}::uuid and mode='study' and created_at>now()-interval '15 minutes') as chat_resets_at
    from app_private.ai_requests
    where user_id=${userId}::uuid or created_at>=(date_trunc('day',now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos')
  `));
  return row ?? { chat_used: 0, study_used: 0, day_used: 0, total: 0, chat_resets_at: null,burst_resets_at:null,month_used:0,timetable_used:0 };
}
