import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";

/** Things Noah promised to do later. */
export const repeatNames = ["DAILY", "WEEKDAYS", "WEEKLY", "MONTHLY"] as const;
export type Repeat = (typeof repeatNames)[number];
export type FollowUp = { id: string; task: string; due_at: string; repeats: Repeat | null; runs: number; last_run_at: string | null };
const LIMIT = 40;
/** Begins the task when he promised to answer a message as soon as he can think again. */
export const LATER = "Answer his earlier message, which you could not think about at the time: ";
/** Begins the question that the clock asks when something is due. */
export const REMINDER = "Your reminder is due. Do this now and give me the result: ";
/** What is due, or null for a message he wrote himself. `later` is a promise to answer something he asked before. */
export function dueTask(question: string): { task: string; plain: string; later: boolean } | null {
  if (!question.startsWith(REMINDER)) return null;
  const task = question.slice(REMINDER.length), later = task.startsWith(LATER);
  return { task, plain: later ? task.slice(LATER.length) : task, later };
}

export async function planFollowUp(env: Bindings, owner: string, threadId: string | null, task: string, due: Date, repeats: Repeat | null) {
  const row = firstRow(await database(env).execute<{ id: string; open: number }>(sql`with open as (select count(*)::int n from app_private.noah_follow_ups where owner=${owner}::uuid and state='WAITING'), saved as (insert into app_private.noah_follow_ups(owner,thread_id,task,due_at,repeats) select ${owner}::uuid,${threadId}::uuid,${task},${due.toISOString()}::timestamptz,${repeats} from open where n<${LIMIT} returning id) select saved.id,(select n from open) open from (select 1) x left join saved on true`));
  if (!row?.id) throw new AppError(409, "CONFLICT", "There are already " + LIMIT + " reminders waiting. Cancel one first.");
  return row.id;
}
export const waitingFollowUps = (env: Bindings, owner: string) => database(env).execute<FollowUp>(sql`select id,task,due_at::text,repeats,runs,last_run_at::text from app_private.noah_follow_ups where owner=${owner}::uuid and state='WAITING' order by due_at limit ${LIMIT}`).then((rows) => rows.rows);
export const cancelFollowUp = (env: Bindings, owner: string, id: string) => database(env).execute(sql`update app_private.noah_follow_ups set state='CANCELLED' where owner=${owner}::uuid and state='WAITING' and id::text like ${id.toLowerCase() + "%"} returning id`).then((rows) => rows.rows.length > 0);

/** Moves a promise that could not be kept yet. After two days, or forty tries, he stops and says so. */
export const postpone = (env: Bindings, owner: string, task: string, due: Date) => database(env).execute(sql`update app_private.noah_follow_ups set state='WAITING',due_at=${due.toISOString()}::timestamptz where id=(select id from app_private.noah_follow_ups where owner=${owner}::uuid and task=${task} and state='DONE' and repeats is null and runs<40 and created_at>now()-interval '2 days' order by last_run_at desc nulls last limit 1) returning id`).then((rows) => rows.rows.length > 0);

/** The next time of something that repeats, always later than now, at the same Nigerian clock time. */
export function nextTime(due: Date, repeats: Repeat, now = new Date()) {
  const next = new Date(due);
  do {
    if (repeats === "MONTHLY") { const day = next.getUTCDate(); next.setUTCMonth(next.getUTCMonth() + 1, 1); next.setUTCDate(Math.min(day, new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate())); }
    else next.setUTCDate(next.getUTCDate() + (repeats === "WEEKLY" ? 7 : 1));
  } while (next <= now || (repeats === "WEEKDAYS" && [0, 6].includes(new Date(next.getTime() + 3_600_000).getUTCDay())));
  return next;
}
