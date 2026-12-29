import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "../lib/database";
import { AppError } from "../lib/errors";
import { jobError, runJobs } from "../lib/jobs";

/**
 * Repair kits: safe, tested fixes for the things that go wrong in daily running. They need no
 * outside AI, change no money and delete nothing, so the owner can run one from a phone.
 */
type Kit = { name: string; helps: string; run: (env: Bindings, detail: string | null) => Promise<string> };
const some = (count: number, one: string, many = one + "s") => count.toLocaleString("en-NG") + " " + (count === 1 ? one : many);

export const kits = {
  lesson_videos: {
    name: "Prepare lesson videos again", helps: "A tutorial does not play, cannot be moved forward or shows no length.",
    run: async (env) => {
      const rows = (await database(env).execute(sql`update app_private.lesson_files f set state='WAITING',scanned_to=0,attempts=0,lease_until=null,last_error=null,updated_at=now() from public.media_objects m where m.id=f.media_id and m.deleted_at is null and f.state='FAILED' returning f.media_id`)).rows.length;
      const waiting = (await database(env).execute<{ n: number }>(sql`select count(*)::int n from app_private.lesson_files where state='WAITING'`)).rows[0]?.n ?? 0;
      return waiting ? some(rows, "lesson") + " put back in line. " + some(waiting, "lesson") + " will be ready within a few minutes." : "Every lesson video is already prepared.";
    },
  },
  notifications: {
    name: "Send stuck notifications", helps: "People say notifications or emails from the last day did not arrive.",
    run: async (env) => {
      const rows = (await database(env).execute<{ channel: string }>(sql`update app_private.notification_outbox set state='PENDING',attempts=0,next_attempt_at=now() where created_at>now()-interval '1 day' and (state='FAILED' or state='PROCESSING' and next_attempt_at<now()-interval '10 minutes') returning channel`)).rows;
      return rows.length ? some(rows.length, "message") + " will go out again in the next few minutes." : "Nothing from the last day is stuck.";
    },
  },
  kira_requests: {
    name: "Free stuck Kira questions", helps: "Kira keeps saying a question is still being worked on.",
    run: async (env) => {
      const rows = (await database(env).execute(sql`update app_private.ai_requests set status='FAILED',failure_code='AI_TIMEOUT' where status='PROCESSING' and created_at<now()-interval '15 minutes' and created_at>now()-interval '3 days' returning 1`)).rows.length;
      return rows ? some(rows, "question") + " released. The students can ask again and nothing counts against them." : "No question is stuck.";
    },
  },
  fresh_content: {
    name: "Refresh what phones have stored", helps: "The app still shows an old map, course list, category, blog post or website setting.",
    run: async (env) => {
      const rows = (await database(env).execute(sql`update app_private.cache_resource_revisions set revision=revision+1 returning resource`)).rows.length;
      return "Every phone reads " + some(rows, "shared list") + " fresh the next time it opens them.";
    },
  },
  background_job: {
    name: "Run one background job now", helps: "A job in System health is failing or late. Say which one, for example reports.daily.",
    run: async (env, detail) => {
      const { deliveryJobs, upkeepJobs } = await import("../services/schedule"), jobs = { ...upkeepJobs(env, Date.now()), ...deliveryJobs(env) }, wanted = detail?.trim() ?? "";
      if (!jobs[wanted]) throw new AppError(400, "BAD_REQUEST", "Choose one of these jobs: " + Object.keys(jobs).join(", ") + ".");
      const [outcome] = await runJobs(env, deliveryJobs(env)[wanted] ? "delivery" : "upkeep", { [wanted]: jobs[wanted]! });
      return outcome!.ok ? wanted + " finished in " + (outcome!.ms / 1000).toFixed(1) + " seconds." : wanted + " failed: " + outcome!.error;
    },
  },
  full_check: {
    name: "Check everything", helps: "Something feels wrong and you do not know what.",
    run: async (env) => {
      const db = database(env), row = (await db.execute<{ failing: string[] | null; late: string[] | null; lessons: number; outbox: number; stuck: number; payments: number }>(sql`select
        (select array_agg(job||' ('||failures||' times: '||coalesce(left(last_error,80),'no detail')||')') from app_private.job_health where failures>0) failing,
        (select array_agg(job) from app_private.job_health where last_run_at<now()-interval '30 minutes') late,
        (select count(*)::int from app_private.lesson_files where state='FAILED') lessons,
        (select count(*)::int from app_private.notification_outbox where state='FAILED' and created_at>now()-interval '1 day') outbox,
        (select count(*)::int from app_private.ai_requests where status='PROCESSING' and created_at<now()-interval '15 minutes' and created_at>now()-interval '3 days') stuck,
        (select count(*)::int from app_private.ai_requests where status='FAILED' and created_at>now()-interval '6 hours') payments`)).rows[0]!;
      const found = [
        ...(row.failing?.length ? ["Failing jobs: " + row.failing.join("; ") + "."] : []), ...(row.late?.length ? ["Jobs that have not run for half an hour: " + row.late.join(", ") + "."] : []),
        ...(row.lessons ? [some(row.lessons, "lesson video") + " could not be prepared."] : []), ...(row.outbox ? [some(row.outbox, "notification") + " failed in the last day."] : []),
        ...(row.stuck ? [some(row.stuck, "Kira question") + " stuck."] : []), ...(row.payments > 5 ? [some(row.payments, "Kira question") + " failed in the last six hours."] : []),
      ];
      return found.length ? found.join(" ") : "The database answers, every background job is running, and nothing is stuck.";
    },
  },
} satisfies Record<string, Kit>;
export type KitName = keyof typeof kits;
export const kitNames = Object.keys(kits) as [KitName, ...KitName[]];
export const kitList = () => kitNames.map((id) => ({ id, name: kits[id].name, helps: kits[id].helps }));
export async function runKit(env: Bindings, id: KitName, detail: string | null) {
  try { return await (kits[id] as Kit).run(env, detail); }
  catch (error) { if (error instanceof AppError) throw error; throw new AppError(503, "PROVIDER_UNAVAILABLE", "The repair did not finish: " + jobError(error)); }
}
