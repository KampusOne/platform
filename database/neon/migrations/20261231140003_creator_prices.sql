begin;
set local lock_timeout='5s';
-- Existing snapshots are immutable. Approval and activation still run through
-- Finance, preserving the exact total of every outstanding checkout.
alter table app_private.kira_price_plans drop constraint kira_plan_listed_range,
  add constraint kira_plan_listed_range check (
    (tier='standard' and (listed_amount_kobo=0 or listed_amount_kobo between 50000 and 100000000))
    or (tier='pro' and listed_amount_kobo between 100000 and 100000000));
alter table app_private.payout_cost_policies alter column minimum_withdrawal_kobo set default 150000;
-- Legacy zero-fee tickets and 1% contributions remain reconcilable.
alter table app_private.contribution_orders drop constraint contribution_quote_split,
  add constraint contribution_quote_split check(service_fee_kobo=0 or (service_fee_kobo>0 and
    amount in(service_fee_kobo::bigint*101,service_fee_kobo::bigint*21)));
alter table app_private.contribution_expired_checkouts drop constraint contribution_expired_split,
  add constraint contribution_expired_split check(service_fee_kobo=0 or (service_fee_kobo>0 and
    amount in(service_fee_kobo::bigint*101,service_fee_kobo::bigint*21)));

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
  if p.tier='standard' and p.listed_amount_kobo=50000 then amount=540000;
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

commit;
