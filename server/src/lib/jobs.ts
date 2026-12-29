import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "./database";

export type Jobs = Record<string, () => Promise<unknown>>;
export type JobOutcome = { job: string; ok: boolean; ms: number; error: string | null };

/** A database error can quote its statement and values. Only its first, short part is kept. */
export function jobError(error: unknown) {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  const text = cause instanceof Error ? cause.message : "Unknown failure";
  return (text.startsWith("Failed query") ? "Database statement failed" : text.split("\n")[0]!).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, "[address]").slice(0, 240);
}

/** Runs jobs side by side. One failure is recorded and never stops another job. */
export async function runJobs(env: Bindings, group: string, jobs: Jobs): Promise<JobOutcome[]> {
  const outcomes = await Promise.all(Object.entries(jobs).map(async ([job, work]): Promise<JobOutcome> => {
    const startedAt = Date.now();
    try {
      await work();
      return { job, ok: true, ms: Date.now() - startedAt, error: null };
    } catch (error) {
      const message = jobError(error);
      console.error(JSON.stringify({ level: "error", event: "job.failed", group, job, message }));
      return { job, ok: false, ms: Date.now() - startedAt, error: message };
    }
  }));
  await database(env).execute(sql`
    insert into app_private.job_health as h(job,job_group,last_run_at,last_ok_at,last_failed_at,last_error,duration_ms,failures)
    select v.job,${group},now(),case when v.ok then now() end,case when not v.ok then now() end,v.error,v.ms,case when v.ok then 0 else 1 end
    from jsonb_to_recordset(${JSON.stringify(outcomes)}::jsonb) v(job text,ok boolean,ms integer,error text)
    on conflict(job) do update set job_group=excluded.job_group,last_run_at=now(),duration_ms=excluded.duration_ms,
      last_ok_at=coalesce(excluded.last_ok_at,h.last_ok_at),last_failed_at=coalesce(excluded.last_failed_at,h.last_failed_at),
      last_error=case when excluded.failures=0 then h.last_error else excluded.last_error end,
      failures=case when excluded.failures=0 then 0 else h.failures+1 end
  `).catch(() => console.warn(JSON.stringify({ event: "job.health_unavailable", group })));
  return outcomes;
}
