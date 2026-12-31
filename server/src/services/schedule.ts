import { sql } from "drizzle-orm";
import { database } from "../lib/database";
import { batch } from "../lib/database-batch";
import { checkArrivals } from "./mail-arrivals";
import { flushKiraReceipts } from "../lib/kira-receipts";
import { reconcileDueCollections } from "../lib/collection-reconciliation";
import { prepareLessons, queueLessons } from "../lib/lesson-files";
import { materialCommerceReady } from "../lib/material-commerce";
import { reconcileDuePayouts } from "../lib/payouts";
import { runJobs, type Jobs } from "../lib/jobs";
import type { Bindings } from "../types";
import { captureDailyAppReports } from "./admin-report-snapshots";
import { deliverQueuedBroadcasts } from "./broadcast-delivery";
import { closeDueElections } from "./community-elections";
import { checkCommunityPushReceipts, deliverCommunityPush } from "./community-push";
import { expireLessons } from "./kira-studio";
import { deliverQueuedNotifications } from "./notification-outbox";
import { queueDuePurchaseReviews } from "./purchase-reviews";
import { queueDigest, sendAlerts } from "../noah/alerts";
import { sweepContent } from "../noah/moderation";
import { reportFinished, startFollowUps } from "../noah/follow-ups";
import { countReaders, countTopics } from "../lib/year";
import { newsHour } from "../noah/newsroom";
import { watchSlack } from "../noah/slack-check";
import { clearVoiceSessions } from "./voice-provider";

/** Delivery runs every minute. Upkeep has its own invocation, so it can never use up the delivery allowance. */
export const UPKEEP_CRON = "*/5 * * * *";

/** Removes the stored bytes of pictures and videos a month after they were deleted. A thousand keys are one request. */
async function purgeFiles(env: Bindings) {
  const rows = (await database(env).execute<{ id: string; object_key: string }>(sql`select id,object_key from public.media_objects where deleted_at<now()-interval '30 days' and purged_at is null and kind in ('avatar','cover','post','product') and object_key not like 'bunny:%' order by deleted_at limit 300`)).rows;
  if (!rows.length || !env.MEDIA_BUCKET) return;
  await env.MEDIA_BUCKET.delete(rows.map((row) => row.object_key));
  await database(env).execute(sql`update public.media_objects set purged_at=now() where id=any(${sql.param(rows.map((row) => row.id))}::uuid[])`);
}

async function expireCommerce(env: Bindings) {
  await reconcileDueCollections(env);
  await database(env).execute(sql`select * from app_private.expire_stale_commerce()`);
}

/** Small, safe statements that share one round trip. */
async function tidy(env: Bindings) {
  await batch(env, [
    sql`delete from app_private.chat_presence where expires_at < now()`,
    // The rider read enforces expiry immediately. Sweep even without new orders.
    sql`do $$ begin
      if to_regclass('app_private.delivery_pins') is not null then
        delete from app_private.delivery_pins where job_id in (
          select job_id from app_private.delivery_pins where expires_at<=now()
          order by expires_at limit 1000 for update skip locked
        );
      end if;
    end $$`,
    sql`update public.student_alarms set enabled=false,updated_at=now() where enabled and cardinality(days)=0 and fires_at<=now()`,
    sql`select app_private.cleanup_request_rate_limits() as deleted`,
    sql`delete from app_private.noah_slack_events where received_at < now() - interval '2 days'`,
    sql`delete from app_private.noah_link_codes where expires_at < now()`,
    sql`delete from app_private.website_visits where created_at < now() - interval '400 days'`,
    sql`delete from app_private.news_stories where state<>'POSTED' and found_at < now() - interval '60 days'`,
    // One counter for each minute of sending. Only the current minute and day are ever read again.
    sql`delete from app_private.email_rate_windows where ctid in (select ctid from app_private.email_rate_windows where (kind='minute' and window_start < now() - interval '2 days') or window_start < now() - interval '60 days' limit 20000)`,
    // Every renewal of a sign-in leaves a row. A month after the end only the first one stays: when, where and on which device.
    sql`delete from public.refresh_tokens where id in (select t.id from public.refresh_tokens t where t.expires_at < now() - interval '30 days' and exists(select 1 from public.refresh_tokens first where first.family_id=t.family_id and first.created_at<t.created_at) limit 5000)`,
    // The words of an email live on in the support request it joined. The mail itself is kept for a year, or until the account goes.
    sql`delete from app_private.support_emails e where e.received_at < now() - interval '365 days' or (e.state='IGNORED' and e.received_at < now() - interval '30 days') or exists(select 1 from public.users u where u.id=e.user_id and u.deleted_at is not null)`,
    // The locked record of a deleted account ends on the day the person was told it would.
    sql`delete from app_private.deleted_accounts where keep_until < now()`,
    queueLessons,
  ]);
}

/**
 * Private Kira content is kept for 90 days. A request that a study record or a
 * lifetime allowance still counts keeps an empty marker, never its content.
 */
export const retentionStatement = sql`
  with expired as (
    select r.user_id,r.idempotency_key,r.mode,
      exists(select 1 from app_private.ai_study_sessions s where s.user_id=r.user_id and s.request_key=r.idempotency_key) as counted
    from app_private.ai_requests r
    where r.created_at<now()-interval '2 days'
      and (r.created_at<now()-interval '90 days' or (r.result->>'deleted'='true' and r.mode not in ('summary','notes','quiz')))
      and not (r.result->>'deleted' is not distinct from 'true' and (r.mode in ('summary','notes','quiz')
        or exists(select 1 from app_private.ai_study_sessions s where s.user_id=r.user_id and s.request_key=r.idempotency_key and s.prompt='')))
    order by r.created_at limit 400
  ), blanked as (
    update app_private.ai_study_sessions s set prompt='',result='{"deleted":true,"version":3}'::jsonb
    from expired e where s.user_id=e.user_id and s.request_key=e.idempotency_key returning 1
  ), scrubbed as (
    update app_private.ai_requests r set result='{"deleted":true,"version":3}'::jsonb
    from expired e where r.user_id=e.user_id and r.idempotency_key=e.idempotency_key
      and (e.counted or e.mode in ('summary','notes','quiz')) returning 1
  ), removed as (
    delete from app_private.ai_requests r using expired e
    where r.user_id=e.user_id and r.idempotency_key=e.idempotency_key
      and not e.counted and e.mode not in ('summary','notes','quiz') returning 1
  )
  select (select count(*)::int from removed) as removed,(select count(*)::int from scrubbed) as scrubbed,(select count(*)::int from blanked) as blanked`;

export function deliveryJobs(env: Bindings): Jobs {
  return {
    "mail.notifications": () => deliverQueuedNotifications(env),
    // A hundred people are one request. A big mailing sends several of them in a run, inside the limits set on the Email page.
    "mail.broadcasts": async () => { for (let round = 0; round < (env.WORKERS_PAID === "true" ? 10 : 3); round++) { const sent = await deliverQueuedBroadcasts(env); if (sent.accepted + sent.skipped < 100) break; } },
    "mail.kira_receipts": () => flushKiraReceipts(env),
    "push.delivery": () => deliverCommunityPush(env),
    "commerce.expiry": () => expireCommerce(env),
    "mail.arrivals": () => checkArrivals(env),
    "noah.alerts": () => sendAlerts(env),
    "noah.follow_ups": async () => { await startFollowUps(env); await reportFinished(env); },
    "lessons.prepare": () => prepareLessons(env),
  };
}

export function upkeepJobs(env: Bindings, scheduledTime: number): Jobs {
  const minute = new Date(scheduledTime).getUTCMinutes();
  return {
    "upkeep.tidy": () => tidy(env),
    "push.receipts": () => checkCommunityPushReceipts(env),
    "elections.close": () => closeDueElections(env),
    "payouts.reconcile": () => reconcileDuePayouts(env),
    "reviews.queue": () => queueDuePurchaseReviews(env),
    "voice.cleanup": () => clearVoiceSessions(env, true),
    ...(minute === 20 ? { "files.purge": () => purgeFiles(env) } : {}),
    ...(minute === 25 ? { "year.topics": async () => { await countReaders(env); return countTopics(env); } } : {}),
    "materials.release": async () => {
      if (await materialCommerceReady(env))
        await database(env).execute(sql`select app_private.release_due_material_earnings(null::uuid)`);
    },
    "reports.daily": () => captureDailyAppReports(env, scheduledTime),
    // Counts for the feed: the last day every five minutes, two weeks each hour. The levels of creators change once a night.
    "feed.heat": () => database(env).execute(sql`select app_private.refresh_post_heat(${minute === 5 ? "14 days" : "1 day"}::interval)`),
    ...(minute === 35 && new Date(scheduledTime).getUTCHours() === 2 ? { "feed.reach": async () => { await database(env).execute(sql`select app_private.refresh_post_heat(interval '90 days')`); await database(env).execute(sql`select app_private.refresh_creator_reach()`); } } : {}),
    "noah.content": () => sweepContent(env),
    "noah.digest": () => queueDigest(env, scheduledTime),
    "noah.slack": () => watchSlack(env),
    "noah.news": () => newsHour(env, scheduledTime),
    ...(minute === 10 && env.UNIFIED_SCHEMA_READY === "true" ? { "kira.retention": () => database(env).execute(retentionStatement) } : {}),
    ...(minute === 15 && env.KIRA_LESSON_JOBS === "true" ? { "kira.lessons_expiry": () => expireLessons(env) } : {}),
  };
}

export function runSchedule(cron: string, scheduledTime: number, env: Bindings) {
  return cron === UPKEEP_CRON
    ? runJobs(env, "upkeep", upkeepJobs(env, scheduledTime))
    : runJobs(env, "delivery", deliveryJobs(env));
}
