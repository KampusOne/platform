import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "../lib/database";
import type { Act } from "./acts";
import { fixStatus } from "./code";
import { nextTime, type Repeat } from "./reminders";
import { handOver } from "./desk";
import { ownerChannel } from "./support";
import { noahSettings } from "./settings";
import { postSlack } from "./slack";
import { toSlack } from "./slack-answer";

/** Puts words of Noah into a chat he had, and tells the owner where he will see it. */
async function speak(env: Bindings, to: { threadId: string | null; channel: string | null; ts: string | null }, words: string) {
  const db = database(env);
  if (to.threadId) await db.execute(sql`with said as (insert into app_private.noah_messages(thread_id,role,content,data) values(${to.threadId}::uuid,'assistant',${words},'{"followUp":true}') returning thread_id) update app_private.noah_threads set updated_at=now() where id in (select thread_id from said)`);
  const settings = await noahSettings(env);
  if (!settings.enabled || !settings.token) return;
  const home = to.channel ?? (await ownerChannel(env, settings)) ?? settings.channel?.id;
  if (home) await postSlack(settings.token, { channel: home, thread: to.channel ? to.ts : null, text: toSlack(words) }).catch(() => null);
}

type Finished = Act & { thread_id: string | null; slack_channel: string | null; slack_ts: string | null; number: number | null };
/** "Tell me when it is done": an email that has gone out to everyone, or a code repair whose checks have finished. */
export async function reportFinished(env: Bindings) {
  const db = database(env);
  const rows = (await db.execute<Finished>(sql`select a.id,a.kind,a.title,a.status,false expired,a.created_at::text,a.decided_at::text,a.result->>'message' message,a.error,a.preview,a.thread_id,a.slack_channel,a.slack_ts,true here,c.id campaign_id,c.subject,null::text body,c.status campaign,r.people,r.accepted,r.delivered,r.failed,
      substring(a.result->>'message' from 'Repair (\\d+)')::int number
    from app_private.noah_actions a left join app_private.email_campaigns c on a.kind='email' and c.id=nullif(a.payload->>'campaignId','')::uuid
      left join lateral (select count(*)::int people,count(*) filter (where x.status in ('ACCEPTED','DELIVERED'))::int accepted,count(*) filter (where x.status='DELIVERED')::int delivered,count(*) filter (where x.status in ('BOUNCED','COMPLAINED','FAILED'))::int failed from app_private.email_recipients x where x.campaign_id=c.id and x.status<>'PREVIEW' and not x.is_test) r on c.id is not null
    where a.reported_at is null and a.status='DONE' and a.decided_at>now()-interval '2 days' and (a.kind='email' and c.status in ('COMPLETED','CANCELLED') or a.kind='code_fix' and a.decided_at<now()-interval '4 minutes') order by a.decided_at limit 3`)).rows;
  let told = 0;
  for (const act of rows) {
    let words = "";
    if (act.kind === "email") {
      const all = act.people ?? 0, went = act.accepted ?? 0;
      words = act.campaign === "CANCELLED" ? "The email “" + act.subject + "” was stopped. " + went + " of " + all + " had already gone out." : "Your email “" + act.subject + "” is finished: " + went + " of " + all + (all === 1 ? " person" : " people") + (act.failed ? ". " + act.failed + " did not go through." : ".") + " Tell me when you want a follow-up to the same people.";
    } else if (act.number) {
      const status = await fixStatus(env, act.number).catch(() => null);
      if (!status || status.running.length) continue;
      words = status.failed.length ? "The checks on repair " + act.number + " found a problem: " + status.failed.slice(0, 4).join(", ") + ". Say “look at repair " + act.number + "” and I will work on it." : status.ready ? "Repair " + act.number + " passed all its checks. Say “release repair " + act.number + "” when you want it live." : "";
    }
    const claimed = await db.execute(sql`update app_private.noah_actions set reported_at=now() where id=${act.id}::uuid and reported_at is null returning id`);
    if (!claimed.rows.length || !words) continue;
    await speak(env, { threadId: act.thread_id, channel: act.slack_channel, ts: act.slack_ts }, words);
    told++;
  }
  return told;
}

/** Starts the reminders that are due. Noah works on each one like on a question, with all his tools, and answers in the same chat. */
export async function startFollowUps(env: Bindings, now = new Date()) {
  const db = database(env);
  const due = (await db.execute<{ id: string; owner: string; thread_id: string | null; task: string; due_at: string; repeats: Repeat | null; slack_key: string | null }>(sql`select f.id,f.owner,f.thread_id,f.task,f.due_at::text,f.repeats,t.slack_key from app_private.noah_follow_ups f left join app_private.noah_threads t on t.id=f.thread_id where f.state='WAITING' and f.due_at<=${now.toISOString()}::timestamptz order by f.due_at limit 3`)).rows;
  let started = 0;
  for (const item of due) {
    const next = item.repeats ? nextTime(new Date(item.due_at), item.repeats, now) : null;
    const claimed = await db.execute(sql`update app_private.noah_follow_ups set state=${next ? "WAITING" : "DONE"},due_at=${(next ?? new Date(item.due_at)).toISOString()}::timestamptz,runs=runs+1,last_run_at=now() where id=${item.id}::uuid and state='WAITING' and due_at=${item.due_at}::timestamptz returning id`);
    if (!claimed.rows.length) continue;
    const threadId = item.thread_id ?? firstRow(await db.execute<{ id: string }>(sql`insert into app_private.noah_threads(owner,channel,title) values(${item.owner}::uuid,'ADMIN',${item.task.slice(0, 110)}) returning id`))!.id;
    // A Slack chat has a key made of team, channel and thread, so the answer can go back to the same place.
    const [, channel, thread] = (item.slack_key ?? "").split(":"), slack = channel ? { channel, thread: thread && thread !== "direct" ? thread : null } : undefined;
    const taken = await handOver(env, { threadId, staffId: item.owner, question: "Your reminder is due. Do this now and give me the result: " + item.task, about: null, ...(slack ? { slack } : {}), reminder: true });
    if (taken === "started") started++;
    // The desk is busy or away: try again in two minutes, without losing the reminder.
    else await db.execute(sql`update app_private.noah_follow_ups set state='WAITING',due_at=now()+interval '2 minutes',runs=greatest(0,runs-1) where id=${item.id}::uuid and ${next === null}`);
  }
  return started;
}
