import type { Bindings } from "../types";
import { database } from "../lib/database";
import { AppError } from "../lib/errors";
import { runtimeFlags } from "../lib/runtime-flags";
import { sql } from "drizzle-orm";
import { advance, beginJob, staffMember, stopWorking, type Answer, type Job } from "./agent";
import { finishNews, gatherNews, newsFailed } from "./newsroom";
import { noahSettings, type NoahSettings } from "./settings";
import { postSlack, slack } from "./slack";
import { answerBlocks } from "./slack-answer";
import { ownerChannel } from "./support";

type Order = { threadId: string; staffId: string; question: string; about: string | null; slack?: Job["slack"]; /** Started by a reminder, so nobody is looking at the chat. */ reminder?: boolean };
const sorry = (error: unknown) => (error instanceof AppError ? error.message : "Something went wrong and nothing was changed. Try again in a minute.");

/** Sends a finished answer to the Slack chat it belongs to. The dashboard reads it from the thread instead. */
export async function deliver(env: Bindings, settings: NoahSettings, to: NonNullable<Job["slack"]>, answer: Answer | string) {
  const token = settings.token;
  if (!token) return;
  const text = typeof answer === "string" ? answer : answer.text;
  const posted = await postSlack(token, { channel: to.channel, thread: to.thread, text, ...(typeof answer === "string" ? {} : { blocks: answerBlocks(answer) }) });
  if (typeof answer !== "string" && posted.ok && answer.actions.length) await database(env).execute(sql`update app_private.noah_actions set slack_channel=${to.channel},slack_ts=${String(posted.ts)} where id=any(${sql.param(answer.actions.map((action) => action.id))}::uuid[])`);
  if (to.ts) await slack(token, "reactions.remove", { channel: to.channel, timestamp: to.ts, name: "eyes" }).catch(() => null);
}

/** The result of a reminder that was set on the dashboard: an alert there, and a direct message when Slack is linked. */
async function tellOwner(env: Bindings, settings: NoahSettings, answer: Answer) {
  await database(env).execute(sql`insert into app_private.noah_alerts(kind,title,body,path,dedupe_key,slack_state) values('DIGEST','Noah finished a reminder',${answer.text.slice(0, 600)},'/admin/noah',${"reminder:" + crypto.randomUUID()},'SKIPPED') on conflict(dedupe_key) do nothing`);
  const home = await ownerChannel(env, settings);
  if (home) await deliver(env, settings, { channel: home, thread: null }, answer);
}

/**
 * One desk for each chat with Noah. A Worker stops thinking half a minute after it has answered, so
 * the work happens here: a few steps, a short save, then the next steps, until the answer is ready.
 * Closing the phone or the dashboard never loses it.
 */
export class NoahDesk {
  private env: Bindings;
  constructor(private state: DurableObjectState, env: Bindings) { this.env = runtimeFlags(env); }
  async fetch(request: Request) {
    if (new URL(request.url).pathname === "/news" && request.method === "POST") {
      await this.state.storage.put("news", { ...(await request.json<{ by: string | null; query?: string | null }>()), saved: null });
      await this.state.storage.setAlarm(Date.now());
      return new Response(null, { status: 202 });
    }
    if (new URL(request.url).pathname !== "/start" || request.method !== "POST") return new Response(null, { status: 404 });
    const running = await this.state.storage.get<number>("since");
    if (running && running > Date.now() - 12 * 60_000) return Response.json({ busy: true }, { status: 409 });
    await this.state.storage.put({ since: Date.now(), order: await request.json<Order>() });
    await this.state.storage.delete("job");
    await this.state.storage.setAlarm(Date.now());
    return new Response(null, { status: 202 });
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
    try {
      const staff = await staffMember(this.env, order.staffId);
      if (!staff?.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Noah answers only to the owner of Campus One.");
      const job = (await this.state.storage.get<Job>("job")) ?? await beginJob(this.env, settings, staff, order.threadId, order.question, { about: order.about, slack: order.slack });
      const tired = Date.now() - job.startedAt > 9 * 60_000;
      const answer = await advance(this.env, settings, staff, job, { steps: 3, timeout: tired ? 8_000 : 90_000 });
      if (!answer) { await this.state.storage.put("job", job); await this.state.storage.setAlarm(Date.now() + 5); return; }
      if (order.slack) await deliver(this.env, settings, order.slack, answer);
      else if (order.reminder) await tellOwner(this.env, settings, answer).catch(() => undefined);
    } catch (error) {
      console.error(JSON.stringify({ level: "error", event: "noah.job_failed", name: error instanceof Error ? error.name : "unknown", message: error instanceof Error ? error.message.slice(0, 160) : "" }));
      const words = sorry(error);
      if (order.slack) await deliver(this.env, settings, order.slack, words).catch(() => undefined);
      else await database(this.env).execute(sql`insert into app_private.noah_messages(thread_id,role,content,data) values(${order.threadId}::uuid,'user',${order.question.slice(0, 11_000)},'{}'),(${order.threadId}::uuid,'assistant',${words},'{"failed":true}')`).catch(() => undefined);
      await stopWorking(this.env, order.threadId);
    }
    await this.state.storage.deleteAll();
  }
}

/** Hands a question to the desk. False means there is no desk here, so the caller answers directly. */
export async function handOver(env: Bindings, order: Order): Promise<"started" | "busy" | false> {
  if (!env.NOAH_DESK) return false;
  try {
    const answer = await env.NOAH_DESK.get(env.NOAH_DESK.idFromName(order.threadId)).fetch("https://desk.internal/start", { method: "POST", body: JSON.stringify(order), signal: AbortSignal.timeout(6_000) });
    if (answer.status === 409) return "busy";
    if (answer.status !== 202) throw new Error("DESK_" + answer.status);
    await database(env).execute(sql`update app_private.noah_threads set working=${JSON.stringify({ step: "Thinking", at: new Date().toISOString() })}::jsonb where id=${order.threadId}::uuid`);
    return "started";
  } catch (error) {
    console.warn(JSON.stringify({ level: "warn", event: "noah.desk_unavailable", message: error instanceof Error ? error.message.slice(0, 120) : "unknown" }));
    return false;
  }
}
