import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "../lib/database";
import { batch } from "../lib/database-batch";
import { renderTransactionalEmail } from "../lib/email-template";
import { mailThread } from "../lib/support-mail";
import { runtimeFor, runtimeRows, type RuntimeRow } from "./notification-runtime";

type Row = { id: string; user_id: string; subject: string; body: string; dedupe_key: string; email: string | null; university_id: string | null };

/** Account emails that are waiting. Each keeps its own key at the provider, so a repeat is never a second copy. */
export async function deliverQueuedNotifications(env: Bindings) {
  if (env.UNIFIED_SCHEMA_READY !== "true" || !env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) return { sent: 0 };
  const [, claimed, runtime, inbox] = await batch<[unknown[], Row[], RuntimeRow[], { mail_address: string | null }[]]>(env, [
    // An elapsed suspension also restores access; its service email is durable and deduplicated.
    sql`insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)
      select r.user_id,'EMAIL','Your KampusOne account has been restored','Your suspension has ended and your KampusOne account has been restored. Open the app to continue. Contact support from account settings if you need help.','account-restored:'||r.id::text
      from public.account_restrictions r join public.users u on u.id=r.user_id and u.deleted_at is null
      where r.kind='SUSPENDED' and r.revoked_at is null and r.ends_at<=now() and r.ends_at>now()-interval '1 day'
        and not exists(select 1 from public.account_restrictions other where other.user_id=r.user_id and other.revoked_at is null and other.starts_at<=now() and (other.ends_at is null or other.ends_at>now()))
      on conflict(dedupe_key) do nothing`,
    sql`with ready as (select id from app_private.notification_outbox where channel='EMAIL' and state in ('PENDING','PROCESSING') and next_attempt_at<=now() and attempts<8 order by next_attempt_at limit ${env.WORKERS_PAID === "true" ? 100 : 15} for update skip locked),
      claimed as (update app_private.notification_outbox o set state='PROCESSING',attempts=attempts+1,next_attempt_at=now()+interval '5 minutes' from ready where o.id=ready.id returning o.id,o.user_id,o.subject,o.body,o.dedupe_key)
      select c.*,u.email,p.university_id from claimed c left join public.users u on u.id=c.user_id and u.deleted_at is null left join public.profiles p on p.user_id=c.user_id`,
    runtimeRows,
    sql`select mail_address from app_private.noah_settings where singleton`,
  ]);
  if (!claimed.length) return { sent: 0 };
  const answersTo = inbox[0]?.mail_address ?? env.RESEND_REPLY_TO;
  const results = await Promise.all(claimed.map(async (row): Promise<{ id: string; result: "SENT" | "PAUSED" | "LATER" }> => {
    if (!runtimeFor(runtime, row.university_id).email_enabled) return { id: row.id, result: "PAUSED" };
    if (!row.email) return { id: row.id, result: "LATER" };
    // An answer from support or a decision can be replied to, and the reply finds its way back.
    const thread = mailThread(row.dedupe_key), support = row.dedupe_key.startsWith("support-mail:");
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json", "Idempotency-Key": row.dedupe_key },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        from: env.RESEND_FROM_EMAIL, to: [row.email], subject: row.subject, ...(thread ? { headers: thread, ...(answersTo ? { reply_to: answersTo } : {}) } : {}),
        ...renderTransactionalEmail({ subject: row.subject, label: support ? "Campus One Support" : "Account update", heading: support ? row.subject.replace(/^Re: /, "") : row.subject, intro: row.body, note: !thread ? "For help with your account, open Support in KampusOne settings." : inbox[0]?.mail_address ? "Reply to this email to answer us." : "To answer us, open Help & support in the app." }),
      }),
    }).catch(() => null);
    await response?.body?.cancel().catch(() => undefined);
    return { id: row.id, result: response?.ok ? "SENT" : "LATER" };
  }));
  await database(env).execute(sql`update app_private.notification_outbox o set
      state=case x.result when 'SENT' then 'SENT' when 'PAUSED' then 'PENDING' else case when o.attempts>=8 then 'FAILED' else 'PENDING' end end,
      attempts=case x.result when 'PAUSED' then greatest(o.attempts-1,0) else o.attempts end,
      next_attempt_at=case x.result when 'SENT' then o.next_attempt_at when 'PAUSED' then now()+interval '5 minutes' else now()+make_interval(mins=>least(360,power(2,o.attempts)::int)) end
    from jsonb_to_recordset(${JSON.stringify(results)}::jsonb) x(id uuid,result text) where o.id=x.id`);
  return { sent: results.filter((item) => item.result === "SENT").length };
}
