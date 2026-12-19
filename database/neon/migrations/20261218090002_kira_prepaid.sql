begin;
set local lock_timeout='5s';

-- Existing quotes are monthly and stay immutable. Duration is taken only
-- from the quote referenced by the verified checkout, never a return URL.
alter table app_private.kira_subscription_quotes
  add column term_months smallint not null default 1 check(term_months in (1,12));
alter table app_private.ai_subscriptions add column cancel_at_expiry boolean not null default false;

create table app_private.kira_receipt_outbox (
  checkout_id uuid primary key references app_private.kira_billing_periods(checkout_id) on delete restrict,
  attempts integer not null default 0,
  next_attempt timestamptz not null default now(),
  sent_at timestamptz
);
create index kira_receipt_due on app_private.kira_receipt_outbox(next_attempt) where sent_at is null;
revoke all on app_private.kira_receipt_outbox from public;

-- A yearly price is a distinct prepaid package. It is available only for
-- the existing approved Standard and Pro list prices on this campus.
-- A campus sale or coupon must not stack with the published yearly saving.
create or replace function app_private.quote_yearly_kira_subscription(p_id uuid,p_user uuid,p_uni uuid,p_request uuid,p_tier text)
returns app_private.kira_subscription_quotes language plpgsql set search_path='' as $$
declare q app_private.kira_subscription_quotes; p app_private.kira_price_plans;
  amount integer; fee bigint; expiry timestamptz:=now()+interval '10 minutes';
begin
  perform pg_advisory_xact_lock(hashtextextended('kira-billing:'||p_user::text,0));
  if not exists(select 1 from public.profiles where user_id=p_user and university_id=p_uni and deleted_at is null)
    then raise exception 'BUYER_TENANT_MISMATCH'; end if;
  select * into q from app_private.kira_subscription_quotes where user_id=p_user and request_id=p_request;
  if found then
    if (q.university_id,q.tier,q.term_months) is distinct from (p_uni,p_tier,12::smallint) then raise exception 'KIRA_QUOTE_REQUEST_CONFLICT'; end if;
    if q.expires_at<=now() then raise exception 'KIRA_QUOTE_EXPIRED'; end if;
    return q;
  end if;
  select p0.* into p from app_private.active_kira_price_plans a
    join app_private.kira_price_plans p0 on p0.id=a.plan_id and p0.university_id=a.university_id and p0.tier=a.tier
    where a.university_id=p_uni and a.tier=p_tier;
  if not found or not p.available or not p.active_status or app_private.kira_effective_discount(p)<>0
    then raise exception 'KIRA_PLAN_UNAVAILABLE'; end if;
  if p.tier='standard' and p.listed_amount_kobo=550000 then amount=5940000;
  elsif p.tier='pro' and p.listed_amount_kobo in (600000,1200000) then amount=(p.listed_amount_kobo::bigint*12*85/100)::integer;
  else raise exception 'KIRA_PLAN_UNAVAILABLE'; end if;
  if p.offer_active and p.offer_starts_at>now() then expiry=least(expiry,p.offer_starts_at); end if;
  fee=ceil(amount::numeric*coalesce((p.collection->>'basisPoints')::integer,0)/10000)+
    case when amount<coalesce((p.collection->>'flatWaivedBelowKobo')::integer,0) then 0 else coalesce((p.collection->>'flatKobo')::integer,0) end;
  if p.collection->>'capKobo' is not null then fee=least(fee,(p.collection->>'capKobo')::bigint); end if;
  if fee>=amount then raise exception 'KIRA_PLAN_UNAVAILABLE'; end if;
  insert into app_private.kira_subscription_quotes(id,user_id,university_id,request_id,plan_id,tier,plan_version,listed_amount_kobo,
    amount_kobo,offer_discount_percent,coupon_discount_percent,discount_code,estimated_processing_kobo,collection,expires_at,provider_fee_mode,term_months)
    values(p_id,p_user,p_uni,p_request,p.id,p_tier,p.version,amount,amount,0,0,'',fee,p.collection,expiry,'LEGACY_INCLUSIVE',12)
    returning * into q;
  return q;
end $$;

-- All purchases are prepaid. Cancellation preserves the paid-through date
-- but excludes new payments until expiry or an explicit change of mind.
create function app_private.kira_expiry_choice(p_user uuid,p_uni uuid,p_end timestamptz,p_cancel boolean)
returns boolean language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('kira-billing:'||p_user::text,0));
  if exists(select 1 from app_private.kira_checkouts where user_id=p_user and
    ((status in ('CREATED','INITIALIZED') and expires_at>now()) or status='REQUIRES_REVIEW'))
    then raise exception 'KIRA_CHECKOUT_ALREADY_ACTIVE'; end if;
  update app_private.ai_subscriptions s set cancel_at_expiry=p_cancel,updated_at=now()
    where s.user_id=p_user and s.status='ACTIVE' and s.current_period_end>now()
      and date_trunc('milliseconds',s.current_period_end)=date_trunc('milliseconds',p_end)
      and exists(select 1 from public.profiles where user_id=p_user and university_id=p_uni and deleted_at is null)
      and exists(select 1 from app_private.kira_checkouts k where k.provider_reference=s.billing_reference
        and k.user_id=p_user and k.university_id=p_uni and k.status='PAID');
  if not found then raise exception 'KIRA_SUBSCRIPTION_CHANGED'; end if;
  return p_cancel;
end $$;

create function app_private.guard_prepaid_kira() returns trigger language plpgsql set search_path='' as $$
begin
  if exists(select 1 from app_private.ai_subscriptions where user_id=new.user_id and status='ACTIVE'
    and current_period_end>now() and cancel_at_expiry) then raise exception 'KIRA_SUBSCRIPTION_CHANGED'; end if;
  if exists(select 1 from app_private.kira_subscription_quotes where id=new.quote_id and term_months=12)
    and new.provider_reference not like 'K1-B-AI-%' then raise exception 'KIRA_PLAN_UNAVAILABLE'; end if;
  return new;
end $$;
create trigger guard_prepaid_kira before insert on app_private.kira_checkouts
  for each row execute function app_private.guard_prepaid_kira();

-- Same sealed receipt checks, advisory lock, revenue journal and payment
-- event transition as the BACHS cutover. Enqueue mail atomically with access.
CREATE OR REPLACE FUNCTION app_private.record_kira_receipt(p_reference text, p_amount bigint, p_fee bigint, p_paid_at timestamp with time zone)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare checkout app_private.kira_checkouts; period_start timestamptz; period_end timestamptz; journal uuid; principal bigint; months integer;
begin
  select * into checkout from app_private.kira_checkouts where provider_reference=p_reference;
  if not found then return 'UNKNOWN'; end if;
  perform pg_advisory_xact_lock(hashtextextended('kira-billing:'||checkout.user_id::text,0));
  select * into checkout from app_private.kira_checkouts where provider_reference=p_reference for update;
  perform app_private.record_verified_paystack_receipt(checkout.university_id,p_reference,'KIRA_SUBSCRIPTION',checkout.id,p_amount,p_fee,p_paid_at);
  if exists(select 1 from app_private.kira_billing_periods where checkout_id=checkout.id) then return 'ALREADY_PAID'; end if;
  if not app_private.collection_paid_price_matches(p_reference,p_amount,p_fee,checkout.amount_kobo) or checkout.status not in ('CREATED','INITIALIZED','EXPIRED')
   or p_paid_at is null or p_paid_at<checkout.created_at or p_paid_at>checkout.expires_at then
    update app_private.kira_checkouts set status='REQUIRES_REVIEW' where id=checkout.id;
    update public.payment_provider_events set state='REQUIRES_REVIEW',review_reason='PAYMENT_SNAPSHOT_OR_STATE_MISMATCH',updated_at=now() where provider=case when p_reference like 'K1-B-%' then 'BACHS' else 'PAYSTACK' end and provider_reference=p_reference;
    return 'REQUIRES_REVIEW';
  end if;
  select greatest(now(),case when status='ACTIVE' then current_period_end else now() end) into period_start from app_private.ai_subscriptions where user_id=checkout.user_id;
  select term_months into months from app_private.kira_subscription_quotes where id=checkout.quote_id;
  months=coalesce(months,1);
  period_start=coalesce(period_start,now());
  period_end=period_start+make_interval(months=>months);
  principal=app_private.recover_customer_processing_fee(p_reference,p_amount,p_fee);
  journal=app_private.post_finance_journal(checkout.university_id,'KIRA_SUBSCRIPTION',checkout.id::text,'kira-payment:'||p_reference,'Verified '||months||'-month Kira '||checkout.tier||' access',jsonb_build_array(
    jsonb_build_object('code','PAYMENT_SUSPENSE','type','LIABILITY','direction','DEBIT','amount',principal),jsonb_build_object('code','KIRA_SUBSCRIPTION_REVENUE','type','REVENUE','direction','CREDIT','amount',principal)));
  insert into app_private.kira_billing_periods(checkout_id,user_id,starts_at,ends_at,provider_reference,journal_id,tier) values(checkout.id,checkout.user_id,period_start,period_end,p_reference,journal,checkout.tier);
  insert into app_private.ai_subscriptions(user_id,status,current_period_end,billing_reference,tier) values(checkout.user_id,'ACTIVE',period_end,p_reference,checkout.tier)
    on conflict(user_id) do update set status='ACTIVE',current_period_end=excluded.current_period_end,billing_reference=excluded.billing_reference,tier=excluded.tier,cancel_at_expiry=false,updated_at=now();
  update app_private.kira_checkouts set status='PAID',paid_at=p_paid_at where id=checkout.id;
  update public.payment_provider_events set state='PROCESSED',processed_at=now(),updated_at=now() where provider=case when p_reference like 'K1-B-%' then 'BACHS' else 'PAYSTACK' end and provider_reference=p_reference;
  insert into app_private.kira_receipt_outbox(checkout_id) values(checkout.id) on conflict do nothing;
  return 'PAID';
end $function$;

revoke all on function app_private.quote_yearly_kira_subscription(uuid,uuid,uuid,uuid,text),
  app_private.kira_expiry_choice(uuid,uuid,timestamptz,boolean),app_private.guard_prepaid_kira() from public;
commit;
