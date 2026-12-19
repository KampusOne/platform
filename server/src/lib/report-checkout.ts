import { sql } from 'drizzle-orm';
import type { AuthenticatedUser, Bindings } from '../types';
import { database, firstRow } from './database';
import { activePaidAITier, resolveAIQuota } from './ai-quota';
import { AppError } from './errors';
import { bachsCollectionsEnabled, collectionConfigured, paymentReturnUrl } from './collection-provider';
import { bachsNgnToKobo, createBachsCheckout, getBachsCheckout, getBachsCheckoutSettings, getBachsPayment } from './bachs';
import { bachsPaymentMethodMatches } from './bachs-pricing';

const price = 500;
const amount = price * 100;
const mode = (env:Bindings) => env.ENVIRONMENT === 'production' ? 'live' : 'test';
const enabled = (env:Bindings) => env.PAYMENTS_ENABLED === 'true' && env.REPORT_CHECKOUT_ENABLED === 'true'
  && bachsCollectionsEnabled(env) && collectionConfigured(env)
  && env.BACHS_API_KEY?.startsWith(mode(env)==='live'?'sk_live_':'sk_sandbox_') === true;
type Order = {reference:string;checkout_id:string|null;checkout_url:string|null;paid:boolean;expired_at:string|null};
const invalid = () => new AppError(503,'PROVIDER_UNAVAILABLE','Your report payment could not be confirmed. Check again before paying.');

export async function reconcileReport(env:Bindings,ref?:string,checkoutId?:string) {
  if (!ref && !checkoutId) return 'ignored';
  const db=database(env);
  const order=firstRow(await db.execute<Order>(sql`
    select o.reference,o.checkout_id,o.expired_at,r.reference is not null paid from app_private.report_orders o
    left join app_private.report_receipts r using(reference)
    where o.provider_mode=${mode(env)} and o.amount_kobo=${amount} and
      ${ref?sql`o.reference=${ref}`:sql`o.checkout_id=${checkoutId}`}`));
  if(!order) return 'ignored';
  if(order.paid) return 'paid';
  if(!order.checkout_id) return 'pending';
  if(checkoutId && checkoutId!==order.checkout_id) throw invalid();
  const checkout=await getBachsCheckout(env,order.checkout_id);
  if(checkout.reference!==order.reference||checkout.checkout_id!==order.checkout_id||
     checkout.currency!=='NGN'||!checkout.amount||bachsNgnToKobo(checkout.amount)!==amount)throw invalid();
  if(checkout.status.toLowerCase()==='expired' && !checkout.charge?.payment_id){
    await db.execute(sql`update app_private.report_orders set expired_at=now() where reference=${order.reference}
      and not exists(select 1 from app_private.report_receipts where reference=${order.reference})`);
    return 'expired';
  }
  if(checkout.status.toLowerCase()!=='completed')return 'pending';
  const pid=checkout.charge?.payment_id;
  if(!pid)throw invalid();
  const p=await getBachsPayment(env,pid);
  if(p.reference!==order.reference||p.checkout_id!==order.checkout_id||p.payment_id!==pid||
     p.status.toLowerCase()!=='succeeded'||p.currency!=='NGN'||p.merchant_bears_cost!==true||
     !bachsPaymentMethodMatches('CHECKOUT_BANK_TRANSFER',p.payment_method)||
     !p.amount_paid||bachsNgnToKobo(p.amount_paid)!==amount||bachsNgnToKobo(p.amount)!==amount||
     p.fees?.currency!=='NGN'||!p.fees.amount||!p.completed_at||!Number.isFinite(Date.parse(p.completed_at))) throw invalid();
  const fee=bachsNgnToKobo(p.fees.amount);
  if(fee>=amount)throw invalid();
  await db.execute(sql`insert into app_private.report_receipts(reference,payment_id,paid_at,debit_clearing_kobo,credit_reports_kobo,fee_kobo)
    values(${order.reference},${pid},${p.completed_at}::timestamptz,${amount},${amount},${fee}) on conflict(reference) do nothing`);
  return 'paid';
}
export async function reportAccess(env:Bindings,user:AuthenticatedUser,hash:string) {
  const status={price,available:enabled(env)};
  if((await resolveAIQuota(env,user)).unlimited || (await activePaidAITier(env,user))==='pro')
    return {...status,access:true};
  const order=firstRow(await database(env).execute<Order>(sql`
    select o.reference,o.checkout_id,r.reference is not null paid from app_private.report_orders o
    left join app_private.report_receipts r using(reference)
    where o.institution_id=${user.universityId}::uuid and o.user_id=${user.id}::uuid and o.document_hash=${hash}
      and o.provider_mode=${mode(env)} and (r.reference is not null or o.expired_at is null)
    order by paid desc limit 1`));
  return {...status,access:!!order?.paid||!!(order?.checkout_id && status.available && await reconcileReport(env,order.reference)==='paid')};
}
export async function openReportCheckout(env:Bindings,user:AuthenticatedUser,hash:string) {
  if(!enabled(env))throw new AppError(503,'FEATURE_DISABLED','Report payments are currently unavailable.');
  if((await reportAccess(env,user,hash)).access)throw new AppError(409,'CONFLICT','This report is unlocked. Refresh to download.');
  const db=database(env);
  const settings=await getBachsCheckoutSettings(env);
  if(settings.feePreference!=='org_pays'||!settings.bankTransferEnabled)throw invalid();
  const order=firstRow(await db.execute<Order>(sql`insert into app_private.report_orders as o
     (reference,institution_id,user_id,document_hash,provider_mode,amount_kobo)
    values(${"K1-W-"+crypto.randomUUID()},${user.universityId}::uuid,${user.id}::uuid,${hash},${mode(env)},${amount})
    on conflict(institution_id,user_id,document_hash,provider_mode) where expired_at is null
    do update set reference=o.reference where not exists(select 1 from app_private.report_receipts r where r.reference=o.reference)
    returning reference,checkout_id,checkout_url`));
  if(!order)throw invalid();
  const {reference}=order;
  if(order.checkout_url)return {reference,url:order.checkout_url};
  const resume=paymentReturnUrl+'?reference='+reference;
  const created=await createBachsCheckout(env,{reference,email:user.email,amountKobo:amount,
    paymentMethodTypes:['NGN_BANK_TRANSFER'],expiresInMinutes:20,successUrl:resume,cancelUrl:resume});
  if(created.reference!==reference)throw invalid();
  const saved=firstRow(await db.execute<{url:string}>(sql`update app_private.report_orders set checkout_id=${created.checkoutId},
   checkout_url=${created.checkoutUrl} where reference=${reference} and expired_at is null and (checkout_id is null or checkout_id=${created.checkoutId}) returning checkout_url as url`));
  if(!saved)throw invalid();
  return {reference,url:saved.url};
}
