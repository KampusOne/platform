import { sql } from "drizzle-orm";
import { database, firstRow } from "../lib/database";
import { adminReportingReady, lagosDay, saveDailyReport } from "../lib/admin-reporting";
import type { Bindings } from "../types";

const DAYS = [0, 1, 2];

/**
 * One school and day per upkeep run. The whole platform comes first in each
 * six-hour window, then the school whose copy is oldest. The last two days are
 * revisited because offline samples arrive late. Saving every school in a
 * single run would pass the Worker's request allowance.
 */
export async function captureDailyAppReports(env: Bindings, scheduledTime = Date.now()) {
  if (!(await adminReportingReady(env))) return;
  const now = new Date(scheduledTime), db = database(env);
  const window = `${lagosDay(now)}:${Math.floor(now.getUTCHours() / 6)}`;
  const step = Math.floor(((now.getUTCHours() % 6) * 60 + now.getUTCMinutes()) / 5);
  const day = lagosDay(new Date(now.getTime() - DAYS[step % DAYS.length]! * 86400000));
  const target = step < DAYS.length ? { id: null } : firstRow(await db.execute<{ id: string }>(sql`
    select u.id from public.universities u
    left join app_private.daily_app_reports r on r.scope_key=u.id::text and r.day=${day}::date
    where u.deleted_at is null and (r.generated_at is null or r.generated_at<now()-interval '5 hours')
      and (exists(select 1 from public.profiles p where p.university_id=u.id)
        or exists(select 1 from app_private.admin_record_events e where e.institution_id=u.id))
    order by r.generated_at nulls first,u.id limit 1`));
  if (!target) return;
  const runKey = `${window}:${step}`;
  if (!firstRow(await db.execute(sql`insert into app_private.daily_report_runs(run_key) values(${runKey}) on conflict do nothing returning run_key`))) return;
  try {
    await saveDailyReport(env, target.id, day);
  } catch (error) {
    await db.execute(sql`delete from app_private.daily_report_runs where run_key=${runKey}`);
    throw error;
  }
}
