import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "../lib/database";
import { insightPeriod, insights } from "../lib/insights";
import { noahSettings } from "./settings";
import { ownerChannel, ownerInSlack, relaySupport } from "./support";
import { postSlack, type Block, type SlackReply } from "./slack";
import { keepDelivery } from "./slack-check";
import { adminOrigin, naira } from "./words";

type Waiting = { id: string; kind: string; title: string; body: string; path: string | null; school: string | null };
const marks: Record<string, string> = { PAYMENT: ":moneybag:", SUBSCRIPTION: ":star:", SIGNUP: ":wave:", REPORT: ":triangular_flag_on_post:", CONTENT: ":warning:", APPLICATION: ":briefcase:", SUPPORT: ":speech_balloon:", PAYOUT: ":bank:", SYSTEM: ":rotating_light:", DIGEST: ":bar_chart:", STAFF: ":busts_in_silhouette:", SECURITY: ":shield:", NEWS: ":newspaper:" };
const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The existing support relay covers group/account appeals. Feed appeals use
 * a separate review table. Only counts, IDs and links enter the shared queue.
 * A report spike is a review request, never an automatic takedown. */
export async function queueModerationAlerts(env: Bindings) {
  const rows=await database(env).execute(sql`
    with limits as (
      select alerts_since, greatest(alerts_since, now()-interval '24 hours') since
      from app_private.noah_settings where singleton
    ), reported as (
      select 'post' kind, r.post_id target, r.institution_id campus, r.reporter_user_id reporter
      from public.feed_reports r join public.feed_posts p on p.id=r.post_id and p.university_id=r.institution_id
      cross join limits l where p.status in ('PUBLISHED','CORRECTED')
        and r.status='OPEN' and r.created_at>=l.since
      union all
      select 'profile',p.user_id,p.university_id,e.actor_user_id
      from app_private.audit_events e join public.profiles p on e.target_id=p.user_id::text and p.deleted_at is null
      cross join limits l
      where e.action='profile.reported' and e.outcome='succeeded' and e.target_type='profile'
        and e.occurred_at>=l.since and p.university_id is not distinct from e.university_id
    ), spikes as (
      select kind,target,campus,count(distinct reporter) people from reported
      group by kind,target,campus having count(distinct reporter)>=3
    ), found as (
      select r.institution_id campus,'A student appealed a post removal' title,
        'Open the post to read the appeal and review the original decision.' body,
        '/admin/content/feed?post='||r.post_id as path,jsonb_build_object('postId',r.post_id,'revision',r.revision) data,
        'feed-appeal:'||r.post_id||':'||r.revision as key
      from app_private.feed_cases r join public.feed_posts p on p.id=r.post_id and p.university_id=r.institution_id
      cross join limits l where r.state='APPEALED' and r.updated_at>=l.alerts_since and p.status='ARCHIVED' and p.updated_at=r.held_at
      union all
      select campus,people||' people reported the same '||kind,
        'These reports arrived in the last 24 hours. Check for coordinated reporting before taking action.',
        case kind when 'post' then '/admin/content/feed?post=' else '/admin/people?person=' end||target,
        jsonb_build_object('kind',kind,'target',target,'reporters',people),
        'report-spike:'||kind||':'||target||':'||(now() at time zone 'Africa/Lagos')::date::text
      from spikes s where not exists (
        select 1 from app_private.noah_alerts a where a.dedupe_key like 'report-spike:'||s.kind||':'||s.target||':%'
          and a.created_at>now()-interval '24 hours'
      )
    )
    insert into app_private.noah_alerts(kind,institution_id,title,body,path,data,dedupe_key)
    select 'REPORT',campus,title,body,path,data,key from found
    on conflict(dedupe_key) do nothing returning id`);
  return rows.rows.length;
}

/** Runs every minute: finds new events, then sends what is waiting as one Slack message. */
export async function sendAlerts(env: Bindings) {
  const db = database(env);
  await db.execute(sql`select app_private.collect_noah_alerts()`);
  // An older deployment without review tables must still deliver its queue.
  await queueModerationAlerts(env).catch(()=>console.warn(JSON.stringify({level:"warn",event:"noah.moderation_collection_failed"})));
  // A person asking for help gets a full report and a thread of their own, not a line in the list.
  const relayed = await noahSettings(env).then((settings) => relaySupport(env, settings)).catch((error) => { console.warn(JSON.stringify({ level: "warn", event: "noah.support_relay_failed", message: error instanceof Error ? error.message.slice(0, 120) : "unknown" })); return 0; });
  const waiting = await db.execute<Waiting>(sql`select a.id::text,a.kind,a.title,a.body,a.path,u.name school from app_private.noah_alerts a left join public.universities u on u.id=a.institution_id where a.slack_state='WAITING' order by a.id limit 12`);
  if (!waiting.rows.length) return { sent: relayed };
  const settings = await noahSettings(env), wanted = new Set<string>(settings.alerts);
  // Without a chosen channel they go to his own chat with Noah. An alert that nobody can see is no alert.
  let channel = settings.enabled && settings.token ? settings.channel?.id ?? null : null;
  if (!channel && settings.enabled && (await ownerInSlack(env, settings))) {
    channel = await ownerChannel(env, settings).catch(() => null);
    // Slack is away for a moment. The alerts wait for the next minute instead of being dropped.
    if (!channel) return { sent: relayed };
  }
  const chosen = settings.enabled && settings.token && channel ? waiting.rows.filter((alert) => wanted.has(alert.kind) && (alert.kind !== "SUPPORT" || alert.path?.includes("mail="))) : [];
  const skipped = waiting.rows.filter((alert) => !chosen.includes(alert)).map((alert) => alert.id);
  let state = "SENT";
  if (chosen.length) {
    const portal = adminOrigin(env);
    const blocks: Block[] = chosen.map((alert) => ({
      type: "section", text: { type: "mrkdwn", text: (marks[alert.kind] ?? "") + " *" + escape(alert.title) + "*" + (alert.school ? "  _" + escape(alert.school) + "_" : "") + (alert.body ? "\n" + escape(alert.body).slice(0, 900) : "") },
      ...(alert.path ? { accessory: { type: "button", action_id: "noah_open", url: portal + alert.path, text: { type: "plain_text", text: "Open", emoji: false } } } : {}),
    }));
    const posted = await postSlack(settings.token!, { channel: channel!, text: chosen.length === 1 ? chosen[0]!.title : chosen.length + " new updates from KampusOne", blocks }).catch((): SlackReply => ({ ok: false, error: "unreachable" }));
    // The page shows the last refusal, so a silent Slack is never a mystery.
    if (!posted.ok || settings.slackState.delivery?.ok !== true) await keepDelivery(env, posted);
    if (!posted.ok) console.warn(JSON.stringify({ level: "warn", event: "noah.slack_problem", method: "chat.postMessage", error: posted.error ?? "unknown_error" }));
    // Slack being briefly away keeps the alerts waiting. A real refusal is not repeated every minute.
    if (!posted.ok) state = /ratelimited|unreachable|internal_error/.test(posted.error ?? "") ? "WAITING" : "FAILED";
  }
  await db.execute(sql`update app_private.noah_alerts set slack_state=case when id=any(${sql.param(skipped)}::bigint[]) then 'SKIPPED' else ${state} end where id=any(${sql.param(waiting.rows.map((alert) => alert.id))}::bigint[])`);
  return { sent: state === "SENT" ? chosen.length : 0 };
}

/** One summary each evening, at 8 PM in Nigeria. */
export async function queueDigest(env: Bindings, now = Date.now()) {
  const clock = new Date(now + 3_600_000);
  if (clock.getUTCHours() !== 20) return;
  const day = clock.toISOString().slice(0, 10), report = await insights(env, null, insightPeriod("today", now), { money: true, activity: true });
  const money = report.money!, activity = report.activity!, website = report.website!;
  const lines = [
    "Sales: " + naira(money.gross) + " from " + money.sales + (money.sales === 1 ? " payment" : " payments") + ". You keep " + naira(money.service) + ".",
    "People: " + report.people.joined + " joined, " + activity.active + " used the app, " + activity.sessions + " sessions, " + activity.views + " page views.",
    "Website: " + website.visitors + " visitors, " + website.views + " page views.",
    "Kira: " + report.kira.requests + " requests" + (report.kira.likes + report.kira.dislikes ? ", " + report.kira.likes + " liked and " + report.kira.dislikes + " disliked." : "."),
    "Waiting for you: " + (report.queues.reviews + report.queues.reports) + " content checks, " + report.queues.support + " support messages, " + report.queues.applications + " seller applications, " + report.queues.payouts + " payouts.",
  ];
  await database(env).execute(sql`insert into app_private.noah_alerts(kind,title,body,path,dedupe_key) values('DIGEST',${"Today on KampusOne"},${lines.join("\n")},'/admin',${"digest:" + day}) on conflict(dedupe_key) do nothing`);
}
