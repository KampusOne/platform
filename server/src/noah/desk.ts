import type { Bindings } from "../types";
import { database } from "../lib/database";
import { AppError } from "../lib/errors";
import { countedAI } from "../lib/ai-allowance";
import { runtimeFlags } from "../lib/runtime-flags";
import { sql } from "drizzle-orm";
import { actionCards } from "./actions";
import { advance, rescue, sayWorking, staffMember, startJob, stopWorking, type Answer, type Job } from "./agent";
import { NoThought } from "./model";
import { finishNews, gatherNews, newsFailed } from "./newsroom";
import { sayJob } from "./say";
import { noahSettings, type NoahSettings } from "./settings";
import { postSlack, slack, type Chart } from "./slack";
import { answerBlocks } from "./slack-answer";
import { ownerChannel } from "./support";
import type { Source } from "./tools";
import { adminOrigin } from "./words";

type Order = { threadId: string; staffId: string; question: string; about: string | null; slack?: Job["slack"]; /** Started by a reminder, so nobody is looking at the chat. */ reminder?: boolean };
const sorry = (error: unknown) => (error instanceof AppError ? error.message : "Something went wrong on my side, and nothing was changed. Try it once more. If it happens again, write “run the repair”.");

/** Sends a finished answer to the Slack chat it belongs to. The dashboard reads it from the thread instead. */
export async function deliver(env: Bindings, settings: NoahSettings, to: NonNullable<Job["slack"]>, answer: Answer | string) {
  const token = settings.token;
  if (!token) return;
  const text = typeof answer === "string" ? answer : answer.text;
  const posted = await postSlack(token, { channel: to.channel, thread: to.thread, text, ...(typeof answer === "string" ? {} : { blocks: answerBlocks(answer, adminOrigin(env)) }) });
  if (typeof answer !== "string" && posted.ok && answer.actions.length) await database(env).execute(sql`update app_private.noah_actions set slack_channel=${to.channel},slack_ts=${String(posted.ts)} where id=any(${sql.param(answer.actions.map((action) => action.id))}::uuid[])`);
  if (typeof answer !== "string" && answer.settled?.length) await refreshCards(env, settings, answer.settled).catch(() => undefined);
  await Promise.all([to.ts, ...(to.also ?? [])].flatMap((ts) => (ts ? [slack(token, "reactions.remove", { channel: to.channel, timestamp: ts, name: "eyes" }).catch(() => null)] : [])));
}

/** A change that was confirmed in words, or on the dashboard, also loses its buttons in Slack. */
export async function refreshCards(env: Bindings, settings: NoahSettings, ids: string[]) {
  if (!settings.token || !ids.length) return;
  const rows = (await database(env).execute<{ slack_channel: string; slack_ts: string; content: string | null; data: { charts?: Chart[]; sources?: Source[]; links?: Answer["links"]; actions?: { id: string }[] } | null }>(sql`select distinct on (a.slack_ts) a.slack_channel,a.slack_ts,m.content,m.data from app_private.noah_actions a
    left join lateral (select x.content,x.data from app_private.noah_messages x where x.thread_id=a.thread_id and x.data->'actions' @> jsonb_build_array(jsonb_build_object('id',a.id::text)) order by x.id desc limit 1) m on true
    where a.id=any(${sql.param(ids)}::uuid[]) and a.slack_ts is not null and a.slack_channel is not null limit 5`)).rows;
  for (const row of rows) {
    if (!row.content || !row.data?.actions?.length) continue;
    const answer: Answer = { text: row.content, charts: row.data.charts ?? [], sources: row.data.sources ?? [], actions: await actionCards(env, row.data.actions.map((action) => action.id)) };
    await slack(settings.token, "chat.update", { channel: row.slack_channel, ts: row.slack_ts, text: row.content.slice(0, 3000), blocks: answerBlocks(answer, adminOrigin(env)).slice(0, 48) }).catch(() => null);
  }
}

/** The result of a reminder that was set on the dashboard: an alert there, and a direct message when Slack is linked. */
async function tellOwner(env: Bindings, settings: NoahSettings, answer: Answer) {
  await database(env).execute(sql`insert into app_private.noah_alerts(kind,title,body,path,dedupe_key,slack_state) values('DIGEST','Noah finished a reminder',${answer.text.slice(0, 600)},'/admin/noah',${"reminder:" + crypto.randomUUID()},'SKIPPED') on conflict(dedupe_key) do nothing`);
  const home = await ownerChannel(env, settings);
  if (home) await deliver(env, settings, { channel: home, thread: null }, answer);
}

/** The longest he waits for a free moment to think, for one moment and for one question. */
const MOMENT = 50_000, PATIENCE = 130_000;
/**
 * One desk for each chat with Noah. A Worker stops thinking half a minute after it has answered, so
 * the work happens here: a few steps, a short save, then the next steps, until the answer is ready.
 * Closing the phone or the dashboard never loses it.
 */
export class NoahDesk {
  private env: Bindings;
  constructor(private state: DurableObjectState, env: Bindings) { this.env = countedAI(runtimeFlags(env), (work) => state.waitUntil(work)); }
  async fetch(request: Request) {
    if (new URL(request.url).pathname === "/news" && request.method === "POST") {
      await this.state.storage.put("news", { ...(await request.json<{ by: string | null; query?: string | null }>()), saved: null });
      await this.state.storage.setAlarm(Date.now());
      return new Response(null, { status: 202 });
    }
    if (new URL(request.url).pathname !== "/start" || request.method !== "POST") return new Response(null, { status: 404 });
    const order = await request.json<Order>(), running = await this.state.storage.get<number>("since");
    if (running && running > Date.now() - 12 * 60_000) {
      // He writes faster than Noah works. What comes in meanwhile waits its turn instead of being turned away.
      const queue = (await this.state.storage.get<Order[]>("queue")) ?? [];
      if (queue.length >= 10) return Response.json({ busy: true }, { status: 409 });
      await this.state.storage.put("queue", [...queue, order]);
      return Response.json({ queued: true }, { status: 202 });
    }
    await this.state.storage.put({ since: Date.now(), order });
    await this.state.storage.delete("job");
    await this.state.storage.setAlarm(Date.now());
    return Response.json({ queued: false }, { status: 202 });
  }
  /** Takes what he wrote in the meantime. Several short messages in a row belong together: a link, then "take it down". */
  private async next() {
    const queue = (await this.state.storage.get<Order[]>("queue")) ?? [];
    await this.state.storage.deleteAll();
    const first = queue[0];
    if (!first) return;
    const same = first.reminder ? [first] : queue.filter((order) => !order.reminder && order.about === first.about), rest = queue.filter((order) => !same.includes(order)), last = same.at(-1)!;
    const order: Order = same.length === 1 ? first : { ...last, question: same.map((entry) => entry.question).join("\n").slice(0, 4000), ...(last.slack ? { slack: { ...last.slack, also: same.slice(0, -1).flatMap((entry) => (entry.slack?.ts ? [entry.slack.ts] : [])) } } : {}) };
    await this.state.storage.put({ since: Date.now(), order, ...(rest.length ? { queue: rest } : {}) });
    await this.state.storage.setAlarm(Date.now());
    await sayWorking(this.env, order.threadId, "Thinking");
  }
  /** Two turns, because one turn may ask only so many other services: first the stories, then their pictures. */
  private async news(round: { by: string | null; query?: string | null; saved: number | null }) {
    try {
      if (round.saved === null) { await this.state.storage.put("news", { ...round, saved: await gatherNews(this.env, round) }); await this.state.storage.setAlarm(Date.now() + 5); return; }
      await finishNews(this.env, round, round.saved);
    } catch (error) { await newsFailed(this.env, error).catch(() => undefined); }
    await this.state.storage.deleteAll();
  }
  async alarm() {
    const round = await this.state.storage.get<{ by: string | null; query?: string | null; saved: number | null }>("news");
    if (round) return this.news(round);
    const order = await this.state.storage.get<Order>("order");
    if (!order) return;
    const settings = await noahSettings(this.env);
    let job = await this.state.storage.get<Job>("job");
    try {
      const staff = await staffMember(this.env, order.staffId);
      if (!staff?.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Noah answers only to the owner of KampusOne.");
      let answer: Answer | null = null;
      if (!job) { const started = await startJob(this.env, settings, staff, order.threadId, order.question, { about: order.about, slack: order.slack }); job = started.job; answer = started.answer; }
      if (!answer) {
        const tired = Date.now() - job.startedAt > 9 * 60_000;
        try { answer = await advance(this.env, settings, staff, job, { steps: 3, timeout: tired ? 8_000 : 90_000 }); }
        catch (error) {
          if (!(error instanceof NoThought)) throw error;
          // The free places to think have limits for each minute. A short wait gives the real answer.
          if (error.wait <= MOMENT && job.waited + error.wait <= PATIENCE) {
            job.waited += Math.max(error.wait, 12_000);
            await sayWorking(this.env, order.threadId, job.used.length ? "Nearly there" : "Waiting for a free moment to think");
            await this.state.storage.put("job", job);
            await this.state.storage.setAlarm(Date.now() + error.wait + 250);
            return;
          }
          answer = await rescue(this.env, staff, job, error);
        }
        if (!answer) { await this.state.storage.put("job", job); await this.state.storage.setAlarm(Date.now() + 5); return; }
      }
      if (answer.silent) console.info(JSON.stringify({ level: "info", event: "noah.postponed" }));
      else if (order.slack) await deliver(this.env, settings, order.slack, answer);
      else if (order.reminder) await tellOwner(this.env, settings, answer).catch(() => undefined);
    } catch (error) {
      console.error(JSON.stringify({ level: "error", event: "noah.job_failed", name: error instanceof Error ? error.name : "unknown", message: error instanceof Error ? error.message.slice(0, 160) : "" }));
      // What was already done is still told, so a late fault never hides it.
      const did = job ? sayJob(job.messages) : null, words = did ?? sorry(error);
      if (order.slack) await deliver(this.env, settings, order.slack, words).catch(() => undefined);
      await database(this.env).execute(sql`insert into app_private.noah_messages(thread_id,role,content,data) values(${order.threadId}::uuid,'user',${order.question.slice(0, 11_000)},'{}'),(${order.threadId}::uuid,'assistant',${words},${did ? "{}" : '{"failed":true}'}::jsonb)`).catch(() => undefined);
      await stopWorking(this.env, order.threadId);
    }
    await this.next();
  }
}

/** Hands a question to the desk. False means there is no desk here, so the caller answers directly. */
export async function handOver(env: Bindings, order: Order): Promise<"started" | "queued" | "busy" | false> {
  if (!env.NOAH_DESK) return false;
  try {
    const answer = await env.NOAH_DESK.get(env.NOAH_DESK.idFromName(order.threadId)).fetch("https://desk.internal/start", { method: "POST", body: JSON.stringify(order), signal: AbortSignal.timeout(6_000) });
    if (answer.status === 409) return "busy";
    if (answer.status !== 202) throw new Error("DESK_" + answer.status);
    // He is still on the message before this one. It comes next, together with whatever else arrives.
    if ((await answer.json<{ queued?: boolean }>().catch(() => null))?.queued) return "queued";
    await database(env).execute(sql`update app_private.noah_threads set working=${JSON.stringify({ step: "Thinking", at: new Date().toISOString() })}::jsonb where id=${order.threadId}::uuid`);
    return "started";
  } catch (error) {
    console.warn(JSON.stringify({ level: "warn", event: "noah.desk_unavailable", message: error instanceof Error ? error.message.slice(0, 120) : "unknown" }));
    return false;
  }
}
