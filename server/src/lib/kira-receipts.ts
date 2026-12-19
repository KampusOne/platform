import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "./database";
import { sendMail } from "./email";

type Receipt = {
  id: string; reference: string; email: string; tier: string; amount: number;
  paid_at: string; starts_at: string; ends_at: string; term_months: number;
};
const date = (value: string) => new Date(value).toLocaleDateString("en-NG", {
  timeZone:"Africa/Lagos", year:"numeric",month:"short",day:"numeric",
});

/** Only a sealed payment and an actual posted period can produce a receipt.
 * A short database lease and a stable Resend key protect concurrent retries.
 * Never make a mail failure change a paid order or block its entitlement.
 */
export async function flushKiraReceipts(env: Bindings, reference?: string) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL || env.PHASE_3_SCHEMA_READY !== "true") return;
  try {
    const db = database(env);
    if (!firstRow(await db.execute<{ready:boolean}>(sql`select to_regclass('app_private.kira_receipt_outbox') is not null as ready`))?.ready) return;
    const queue = await db.execute<Receipt>(sql`
      with due as (
        select o.checkout_id from app_private.kira_receipt_outbox o
          join app_private.kira_checkouts k on k.id=o.checkout_id
        where o.sent_at is null and o.next_attempt <= now() and o.attempts < 12 and k.status='PAID'
          and (${reference ?? null}::text is null or k.provider_reference=${reference ?? null})
        order by o.next_attempt limit 5 for update of o skip locked
      ), claimed as (
        update app_private.kira_receipt_outbox o set next_attempt=now()+interval '5 minutes',attempts=o.attempts+1
          from due where due.checkout_id=o.checkout_id returning o.checkout_id
      )
      select k.id,k.provider_reference as reference,u.email,k.tier,coalesce(br.amount_kobo,pr.amount_kobo) as amount,k.paid_at,b.starts_at,b.ends_at,
        coalesce(q.term_months,1) as term_months
      from claimed c join app_private.kira_checkouts k on k.id=c.checkout_id
      join public.users u on u.id=k.user_id
      join app_private.kira_billing_periods b on b.checkout_id=k.id and b.user_id=u.id and b.provider_reference=k.provider_reference
      join app_private.verified_collection_receipts r on r.provider_reference=b.provider_reference
      left join app_private.verified_bachs_receipts br on br.provider_reference=r.bachs_reference and br.university_id=k.university_id and br.resource_id=k.id
      left join app_private.verified_paystack_receipts pr on pr.provider_reference=r.paystack_reference and pr.university_id=k.university_id and pr.resource_id=k.id
      left join app_private.kira_subscription_quotes q on q.id=k.quote_id
      where coalesce(br.amount_kobo,pr.amount_kobo)>0
    `);
    await Promise.all(queue.rows.map(async item => {
      await sendMail(env, {
        to:item.email,kind:"kira-receipt",idempotencyKey:"kira-receipt/"+item.id,
        receipt:{
          reference:item.reference, paid:date(item.paid_at), starts:date(item.starts_at), ends:date(item.ends_at),
          plan:"Kira " + (item.tier==="pro"?"Pro":"Standard") + (Number(item.term_months)===12?" yearly":" monthly"),
          amount:new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN"}).format(Number(item.amount)/100),
        },
      });
      await db.execute(sql`update app_private.kira_receipt_outbox set sent_at=now() where checkout_id=${item.id}::uuid and sent_at is null`);
    }));
  } catch {
    console.warn(JSON.stringify({event:"kira.receipt.retry_pending"}));
  }
}
