begin;
set local lock_timeout='5s';
alter table app_private.agent_payout_quotes add column collection_id uuid references app_private.collections(id);

create or replace function app_private.enforce_agent_withdrawal_minimum() returns trigger language plpgsql set search_path='' as $$
begin
 if new.collection_id is null and new.amount_kobo < 150000 then raise exception 'PAYOUT_BELOW_MINIMUM';end if;
 return new;
end $$;

-- An organizer can cash out just their own cleared proceeds. Debit only the
-- organizer's share, never the service charge. This marker and both journal
-- transactions commit or roll back together under the account lock.
create table app_private.collection_releases(
  quote_id uuid primary key references app_private.agent_payout_quotes(id),
  collection_id uuid not null references app_private.collections(id),
  user_id uuid not null references public.users(id),
  university_id uuid not null references public.universities(id),
  provider_mode text not null check(provider_mode in ('live','test')),
  amount_kobo bigint not null check(amount_kobo>0),
  journal_id uuid not null unique references public.ledger_transactions(id),
  created_at timestamptz not null default now()
);
create index collection_releases_balance on app_private.collection_releases(collection_id,user_id,provider_mode);
revoke all on app_private.collection_releases from public;
create trigger immutable_collection_releases before update or delete on app_private.collection_releases
 for each row execute function app_private.prevent_append_only_mutation();

create function app_private.collection_available(p_collection uuid,p_user uuid,p_uni uuid,p_mode text) returns bigint
language sql stable set search_path='' as $$
  select
    (select coalesce(sum(r.credit_payable_kobo),0)
     from app_private.contribution_receipts r join app_private.contribution_orders o
       on o.reference=r.reference and o.collection_id=r.collection_id and o.provider_mode=p_mode
     where r.collection_id=f.id and r.beneficiary=f.owner and o.review_reference is null)
    - (select coalesce(sum(w.amount_kobo),0) from app_private.collection_releases w
       where w.collection_id=f.id and w.user_id=f.owner and w.university_id=f.institution_id and w.provider_mode=p_mode)
  from app_private.collections f where f.id=p_collection and f.owner=p_user and f.institution_id=p_uni
$$;

create or replace function app_private.validate_payout_quote_components()returns trigger language plpgsql set search_path='' as $$
declare policy app_private.payout_cost_policies%rowtype;
begin
 select * into policy from app_private.payout_cost_policies where id=new.policy_id and university_id=new.university_id and agent_type=new.agent_type;
 if not found or policy.provider<>new.provider then raise exception 'PAYOUT_POLICY_UNAVAILABLE';end if;
 if not exists(select 1 from app_private.payout_account_setups a where a.id=new.account_setup_id and a.user_id=new.user_id and a.institution_id=new.university_id and a.agent_profile_id=new.agent_profile_id and a.provider=new.provider and a.recipient_code=new.recipient_code and a.connected_account_id is not distinct from new.connected_account_id and a.status='APPROVED')then raise exception 'PAYOUT_ACCOUNT_UNVERIFIED';end if;
 if new.collection_id is not null then
  if new.provider<>'BACHS' or policy.fee_bearer<>'PLATFORM' or new.minimum_withdrawal_kobo is distinct from 1 or new.payout_commission_kobo<>0
    or new.expected_transfer_fee_kobo is null or new.statutory_duty_allowance_kobo<>0 or new.statutory_duty_policy<>policy.statutory_duty_policy
    or new.transfer_fee_allowance_kobo is distinct from (case when policy.fee_bearer='PLATFORM' then 0
       when new.amount_kobo<=500000 then policy.low_fee_kobo when new.amount_kobo<=5000000 then policy.middle_fee_kobo else policy.high_fee_kobo end)
    then raise exception 'PAYOUT_POLICY_CHANGED'; end if;
  if coalesce(app_private.collection_available(new.collection_id,new.user_id,new.university_id,new.provider_mode),0)<new.amount_kobo then raise exception 'PAYOUT_BALANCE_INSUFFICIENT'; end if;
  return new;
 end if;
 if new.amount_kobo<coalesce(new.minimum_withdrawal_kobo,policy.minimum_withdrawal_kobo) then raise exception 'PAYOUT_BELOW_MINIMUM';end if;
 if new.expected_transfer_fee_kobo is not null then
  if new.minimum_withdrawal_kobo<>policy.minimum_withdrawal_kobo or new.statutory_duty_policy<>policy.statutory_duty_policy
   or new.statutory_duty_allowance_kobo<>0 then raise exception 'PAYOUT_POLICY_CHANGED';end if;
 end if;
 if new.payout_commission_kobo<>app_private.withdrawal_commission(new.amount_kobo,policy.commission_tiers) then raise exception 'PAYOUT_COMMISSION_CHANGED';end if;
 return new;
end;$$;

-- Preserve the established rider-debt, KYC, idempotency and transfer checks.
-- The clearing asset moves from the collection subledger into the agent
-- ledger exactly once. Rejected transfers are released to the linked wallet.
do $$declare original text; modified text;
begin
 select pg_get_functiondef('app_private.create_ledger_payout(uuid,uuid,uuid,uuid)'::regprocedure) into original;
 modified:=replace(original,'if app_private.finance_balance(p_uni,p_user,available_code)<q.amount_kobo then',$release$
 if q.collection_id is not null then
   if q.provider<>'BACHS' or coalesce(app_private.collection_available(q.collection_id,p_user,p_uni,q.provider_mode),0)<q.amount_kobo
   then raise exception 'PAYOUT_BALANCE_INSUFFICIENT'; end if;
   journal=app_private.post_finance_journal(p_uni,'AGENT_PAYOUT',q.id::text,'collection-release:'||q.id::text,
     'Transfer cleared organizer proceeds from collection subledger for withdrawal',jsonb_build_array(
        jsonb_build_object('code','BACHS_CLEARING','type','ASSET','direction','DEBIT','amount',q.amount_kobo),
        jsonb_build_object('code',available_code,'type','LIABILITY','owner',p_user,'direction','CREDIT','amount',q.amount_kobo)));
   insert into app_private.collection_releases(quote_id,collection_id,user_id,university_id,provider_mode,amount_kobo,journal_id)
      values(q.id,q.collection_id,p_user,p_uni,q.provider_mode,q.amount_kobo,journal);
 end if;
 if app_private.finance_balance(p_uni,p_user,available_code)<q.amount_kobo then$release$);
 if original=modified then raise exception 'Review withdrawal function before upgrading'; end if;
 execute modified;
end $$;

-- A separate deployment switch supplies the daily cap in kobo. Do not
-- impersonate a human reviewer or automatically override a manual hold.
create function app_private.approve_express_payout(p_id uuid,p_user uuid,p_uni uuid,p_mode text,p_limit bigint,p_request text)
returns boolean language plpgsql set search_path='' as $$
declare s app_private.agent_payout_settlements; q app_private.agent_payout_quotes;
begin
 if p_limit is null or p_limit not between 1 and 1000000000 or p_mode not in('test','live') then return false; end if;
 perform pg_advisory_xact_lock(hashtextextended('rider-finance:'||p_user::text,0));
 select * into s from app_private.agent_payout_settlements where payout_id=p_id and user_id=p_user and university_id=p_uni
   and provider='BACHS' and provider_mode=p_mode and initiated_at is null and created_at>=now()-interval '10 minutes' for update;
 if not found then return false; end if;
 select * into q from app_private.agent_payout_quotes where id=s.quote_id and user_id=p_user and university_id=p_uni and expires_at>now();
 if not found or (q.collection_id is null and (s.agent_type<>'VENDOR' or s.amount_kobo<150000)) or
   (q.collection_id is not null and not exists(select 1 from app_private.collection_releases r where r.quote_id=q.id and r.journal_id is not null))
   or not app_private.payout_identity_eligible(q.agent_profile_id,p_user,p_uni,s.recipient_code,p_mode)
   or not exists(select 1 from app_private.active_payout_cost_policies where policy_id=q.policy_id and university_id=p_uni and agent_type=s.agent_type)
   or not exists(select 1 from app_private.payout_account_setups where id=q.account_setup_id and status='APPROVED' and provider='BACHS' and connected_account_id=s.connected_account_id)
   then return false; end if;
 if (select sum(amount_kobo) from app_private.agent_payout_settlements where user_id=p_user and provider_mode=p_mode and created_at>=now()-interval '24 hours')>p_limit then return false; end if;
 update public.payout_requests set status='APPROVED',review_note='Verified automatic withdrawal within the daily payout limit',reviewed_at=now(),updated_at=now()
   where id=p_id and requested_by_user_id=p_user and university_id=p_uni and status='REQUESTED' and reviewer_user_id is null;
 if not found then return false; end if;
 insert into app_private.audit_events(university_id,action,target_type,target_id,request_id,outcome,metadata)
   values(p_uni,'payout.policy_approved','payout_request',p_id::text,p_request,'succeeded',
    jsonb_build_object('policyId',q.policy_id,'limitKobo',p_limit,'amountKobo',s.amount_kobo,'collectionId',q.collection_id));
 return true;
end $$;
revoke all on function app_private.collection_available(uuid,uuid,uuid,text),app_private.approve_express_payout(uuid,uuid,uuid,text,bigint,text) from public;
commit;
