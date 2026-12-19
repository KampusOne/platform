import {clearVoiceSessions} from "./services/voice-provider";
import {flushKiraReceipts} from "./lib/kira-receipts";
export { LiveUser } from "./lib/live-updates";
import {deliverCommunityPush,checkCommunityPushReceipts} from "./services/community-push";
import { sql } from "drizzle-orm";

import { app } from "./app";
import { database } from "./lib/database";
import type { Bindings } from "./types";
import { deliverQueuedNotifications } from "./services/notification-outbox";
import { deliverQueuedBroadcasts } from "./services/broadcast-delivery";
import { closeDueElections } from "./services/community-elections";
import { queueDuePurchaseReviews } from "./services/purchase-reviews";
import { materialCommerceReady } from './lib/material-commerce';
import { reconcileDuePayouts } from './lib/payouts';
import { reconcileDueCollections } from './lib/collection-reconciliation';
import { captureDailyAppReports } from './services/admin-report-snapshots';

export default {
  fetch: app.fetch,
  scheduled(_controller, env, executionContext) {
    executionContext.waitUntil(database(env).execute(sql`delete from app_private.chat_presence where expires_at < now()`).then(()=>undefined).catch(()=>console.error("presence.cleanup_failed")));
    executionContext.waitUntil(clearVoiceSessions(env, true).catch(()=>console.error("voice.cleanup_failed")));
    executionContext.waitUntil(flushKiraReceipts(env));
    executionContext.waitUntil(captureDailyAppReports(env));
    executionContext.waitUntil(reconcileDuePayouts(env));
    executionContext.waitUntil((async()=>{if(await materialCommerceReady(env))await database(env).execute(sql`select app_private.release_due_material_earnings(null::uuid)`);})().catch(()=>console.error(JSON.stringify({level:'error',event:'learning_materials.earnings_release_failed'}))));
    executionContext.waitUntil(queueDuePurchaseReviews(env).catch(() => {
      console.error(JSON.stringify({level:"error",event:"purchase_reviews.notification_queue_failed"}));
    }));
    executionContext.waitUntil(deliverQueuedNotifications(env));
    executionContext.waitUntil(deliverCommunityPush(env));
    executionContext.waitUntil(checkCommunityPushReceipts(env));
    executionContext.waitUntil(closeDueElections(env));
    executionContext.waitUntil(deliverQueuedBroadcasts(env));
    executionContext.waitUntil(
      Promise.all([
        database(env).execute(sql`update public.student_alarms set enabled=false,updated_at=now() where enabled and cardinality(days)=0 and fires_at<=now()`),
        reconcileDueCollections(env).then(()=>database(env).execute(
          sql`select * from app_private.expire_stale_commerce()`,
        )),
        database(env).execute(
          sql`select app_private.cleanup_request_rate_limits() as deleted`,
        ),
        env.UNIFIED_SCHEMA_READY === "true"
          ? database(env).execute(sql`with scrubbed as (
              update app_private.ai_requests set result='{"deleted":true,"version":3}'::jsonb
              where mode in ('summary','notes','quiz') and created_at<now()-interval '90 days' and result->>'deleted' is distinct from 'true'
              returning 1
            ), removed as (
              delete from app_private.ai_requests
              where mode not in ('summary','notes','quiz')
                and (created_at < now()-interval '90 days'
                  or (result->>'deleted'='true' and created_at < now()-interval '2 days'))
              returning 1
            ) select count(*)::int as deleted from removed`)
          : Promise.resolve({ rows: [] }),
      ])
        .then(([_alarms,commerce, rateLimits, aiRetention]) => {
          console.log(
            JSON.stringify({
              level: "info",
              event: "scheduled.maintenance.completed",
              commerce: commerce.rows[0] ?? null,
              rateLimits: rateLimits.rows[0] ?? null,
              aiRetention: aiRetention.rows[0] ?? null,
            }),
          );
        })
        .catch((error: unknown) => {
          console.error(
            JSON.stringify({
              level: "error",
              event: "scheduled.maintenance.failed",
              message:
                error instanceof Error
                  ? error.message
                  : "Unknown expiry failure",
            }),
          );
          throw error;
        }),
    );
  },
} satisfies ExportedHandler<Bindings>;
