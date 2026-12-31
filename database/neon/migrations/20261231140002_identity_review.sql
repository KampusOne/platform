begin;
set local lock_timeout='5s';
alter table public.agent_application_details
 alter column identity_document_id drop not null, alter column portrait_document_id drop not null,
 add constraint current_agent_document_kind check(
  case when role_details->>'intakeVersion'='3' then
   portrait_document_id is null and (case when is_student then student_document_id is not null and identity_document_id is null
    else identity_document_id is not null and student_document_id is null end)
  else identity_document_id is not null and portrait_document_id is not null end
 );
-- Missing or mismatched proof can never be overridden on the new flow, including
-- a staff approval override. Keep previous intake rules intact for older records.
create function app_private.guard_agent_identity_v3() returns trigger language plpgsql set search_path='' as $$
declare d public.agent_application_details;
begin
 select * into d from public.agent_application_details where application_id=new.id;
 if d.role_details->>'intakeVersion'='3' then
   if new.reviewer_user_id is null or new.reviewer_user_id=new.user_id or not exists(
    select 1 from app_private.agent_identity_submissions i
    join app_private.verified_people p on p.user_id=i.user_id and p.identity_fingerprint=i.nin_fingerprint
    join public.media_objects m on m.id=coalesce(d.student_document_id,d.identity_document_id)
      and m.owner_user_id=i.user_id and m.institution_id=i.institution_id and m.kind='kyc' and m.deleted_at is null
    where i.application_id=new.id and i.institution_id=new.university_id and i.user_id=new.user_id and i.client_request_id::text=d.role_details->>'clientRequestId'
   ) then raise exception 'CURRENT_IDENTITY_REVIEW_REQUIRED'; end if;
 end if;
 return new;
end $$;
create trigger identity_v3 before update of status on public.agent_applications
 for each row when (new.status='APPROVED' and old.status is distinct from new.status) execute function app_private.guard_agent_identity_v3();
revoke all on function app_private.guard_agent_identity_v3() from public;
create or replace function app_private.seed_approved_business_presentation()returns trigger language plpgsql set search_path='' as $$
declare details public.agent_application_details%rowtype;application public.agent_applications%rowtype;
begin
 if tg_op='INSERT' then
  select * into application from public.agent_applications where id=new.application_id and status='APPROVED';
  select * into details from public.agent_application_details where application_id=new.application_id;
  if application.id is not null and details.role_details->>'intakeVersion' in('2','3') then
   new.biography:=application.statement;
   new.public_details:=coalesce(new.public_details,'{}'::jsonb)||jsonb_build_object('categories',coalesce(details.role_details->'businessCategories','[]'::jsonb));
   if details.role_details->>'publishContacts'='true'then new.public_details:=new.public_details||jsonb_build_object('phone',application.phone_e164,'whatsapp',coalesce(details.role_details->>'whatsappPhone',application.phone_e164));end if;
  end if;
 end if;
 return new;
end;$$;
create or replace function app_private.approve_reviewed_agent(p_actor uuid,p_application uuid,p_revision text,p_override boolean,p_note text,p_request text)
returns jsonb language plpgsql set search_path='' as $$
declare a public.agent_applications;d public.agent_application_details;s app_private.agent_identity_submissions;years integer;docs integer;business_ids uuid[];missing text[]='{}';
begin
 select * into a from public.agent_applications where id=p_application for update;
 if not found then return jsonb_build_object('outcome','NOT_FOUND');end if;
 if a.user_id=p_actor then return jsonb_build_object('outcome','SELF_REVIEW');end if;
 if a.status='APPROVED' then return jsonb_build_object('outcome','EXISTING');end if;
 if a.updated_at::text<>p_revision or a.status not in('SUBMITTED','IN_REVIEW','NEEDS_CORRECTION','REJECTED') then return jsonb_build_object('outcome','STALE');end if;
 if length(trim(p_note))<10 then return jsonb_build_object('outcome','INVALID');end if;
 select * into d from public.agent_application_details where application_id=a.id for update;
 if not found then return jsonb_build_object('outcome','BIRTH_DATE_REQUIRED');end if;
 years=extract(year from age((now() at time zone 'Africa/Lagos')::date,d.birth_date));
 if years is null or years<16 or years>110 then return jsonb_build_object('outcome','AGE_REQUIRED');end if;
 if years<18 and(d.guardian_consent_at is null or d.guardian_reviewed_by is null)then return jsonb_build_object('outcome','GUARDIAN_REQUIRED');end if;
 select count(*) into docs from public.media_objects m where m.owner_user_id=a.user_id and(m.institution_id is null or m.institution_id=a.university_id)and m.kind='kyc'and m.deleted_at is null and m.id in(d.identity_document_id,d.portrait_document_id,case when d.is_student then d.student_document_id else null end);
 if docs<>(case when d.role_details->>'intakeVersion'='3' then 1 when d.is_student then 3 else 2 end)then missing=array_append(missing,'Identity or student documents');end if;
 select * into s from app_private.agent_identity_submissions where application_id=a.id and user_id=a.user_id and institution_id=a.university_id and client_request_id::text=d.role_details->>'clientRequestId';
 if s.id is null and not exists(select 1 from app_private.verified_people where user_id=a.user_id)then missing=array_append(missing,'Identity number');end if;
 if s.id is not null and exists(select 1 from app_private.verified_people where identity_fingerprint=s.nin_fingerprint and user_id<>a.user_id)then return jsonb_build_object('outcome','IDENTITY_CONFLICT');end if;
 if s.id is not null and exists(select 1 from app_private.verified_people where user_id=a.user_id and identity_fingerprint<>s.nin_fingerprint)then return jsonb_build_object('outcome','IDENTITY_CONFLICT');end if;
 if a.agent_type='VENDOR' and d.role_details->>'intakeVersion'='2'then
  select coalesce(array_agg(value::uuid),'{}'::uuid[])into business_ids from jsonb_array_elements_text(coalesce(d.role_details->'businessDocumentIds','[]'::jsonb));
  select count(*)into docs from public.media_objects m where m.id=any(business_ids)and m.owner_user_id=a.user_id and(m.institution_id is null or m.institution_id=a.university_id)and m.kind='kyc'and m.deleted_at is null;
  if cardinality(business_ids)=0 or docs<>cardinality(business_ids)then missing=array_append(missing,'Business documents');end if;
 end if;
 if nullif(trim(a.phone_e164),'')is null then missing=array_append(missing,'Phone number');end if;
 if a.terms_accepted_at is null then missing=array_append(missing,'Agent terms');end if;
 if cardinality(missing)>0 and not p_override then return jsonb_build_object('outcome','INCOMPLETE','missingFields',to_jsonb(missing));end if;
 insert into app_private.agent_manual_approvals(application_id,institution_id,actor_user_id,source_revision,details_hash,missing_fields,override_incomplete,reason)
 values(a.id,a.university_id,p_actor,p_revision,md5(to_jsonb(d)::text),missing,p_override,p_note);
 if s.id is not null then
  insert into app_private.verified_people(user_id,identity_fingerprint,verified_by)values(a.user_id,s.nin_fingerprint,p_actor)on conflict do nothing;
 end if;
 update public.agent_applications set status='APPROVED',kyc_status='MANUALLY_VERIFIED',kyc_provider='MANUAL_DOCUMENT_REVIEW',phone_verified_at=case when nullif(trim(phone_e164),'')is not null then now()else phone_verified_at end,reviewer_user_id=p_actor,review_note=p_note,reviewed_at=now(),updated_at=now()where id=a.id;
 insert into public.agent_profiles(university_id,user_id,application_id,agent_type,display_name,verified_at)values(a.university_id,a.user_id,a.id,a.agent_type,a.display_name,now())
 on conflict(university_id,user_id,agent_type)do update set application_id=excluded.application_id,display_name=excluded.display_name,
 biography=coalesce(agent_profiles.biography,excluded.biography),public_details=agent_profiles.public_details||excluded.public_details,
 verified_at=now(),status='ACTIVE',updated_at=now() where agent_profiles.status='ACTIVE';
 if not found then raise exception 'SUSPENDED_PROFILE_REVIEW_REQUIRED'; end if;
 insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,request_id,outcome,metadata)values(p_actor,a.university_id,'agent.application.approved','agent_application',a.id::text,p_request,'succeeded',jsonb_build_object('reason',p_note,'overrideIncomplete',p_override,'missingFields',to_jsonb(missing),'bankVerified',false));
 return jsonb_build_object('outcome','APPROVED','missingFields',to_jsonb(missing));
end $$;
create or replace function app_private.review_agent_application(p_actor uuid,p_application uuid,p_decision text,p_note text,p_request text,p_revision text)
returns text language plpgsql set search_path='' as $$
declare application public.agent_applications%rowtype;details public.agent_application_details%rowtype;years integer;docs integer;
begin
 select * into application from public.agent_applications where id=p_application for update;
 if not found then return 'NOT_FOUND';end if;
 if p_decision not in('APPROVED','NEEDS_CORRECTION','REJECTED') or length(trim(p_note))<3 then return 'INVALID';end if;
 if application.status not in('SUBMITTED','IN_REVIEW') or application.updated_at::text<>p_revision then return 'STALE';end if;
 if p_decision='APPROVED' then
  select * into details from public.agent_application_details where application_id=p_application;
  if not found then return 'KYC_REQUIRED';end if;
  years:=extract(year from age((now() at time zone 'Africa/Lagos')::date,details.birth_date));
  select count(*)::int into docs from public.media_objects m where m.owner_user_id=application.user_id and m.deleted_at is null and m.kind='kyc' and m.id in(details.identity_document_id,details.portrait_document_id,case when details.is_student then details.student_document_id else null end);
  if years<16 or years>110 or docs<>(case when details.role_details->>'intakeVersion'='3' then 1 when details.is_student then 3 else 2 end) or application.kyc_status not in('VERIFIED','MANUALLY_VERIFIED') or application.phone_verified_at is null or application.terms_accepted_at is null or not exists(select 1 from app_private.verified_people where user_id=application.user_id)then return 'KYC_REQUIRED';end if;
  if years<18 and(details.guardian_consent_at is null or details.guardian_reviewed_by is null)then return 'GUARDIAN_REQUIRED';end if;
 end if;
 update public.agent_applications set status=p_decision,reviewer_user_id=p_actor,review_note=p_note,reviewed_at=now(),updated_at=now() where id=p_application;
 if p_decision='APPROVED'then
  insert into public.agent_profiles(university_id,user_id,application_id,agent_type,display_name,verified_at)values(application.university_id,application.user_id,p_application,application.agent_type,application.display_name,now())
  on conflict(university_id,user_id,agent_type)do update set application_id=excluded.application_id,display_name=excluded.display_name,
 biography=coalesce(agent_profiles.biography,excluded.biography),public_details=agent_profiles.public_details||excluded.public_details,
 verified_at=now(),status='ACTIVE',updated_at=now() where agent_profiles.status='ACTIVE';
 if not found then raise exception 'SUSPENDED_PROFILE_REVIEW_REQUIRED'; end if;
 end if;
 insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)values(application.user_id,'EMAIL','KampusOne application: '||lower(replace(p_decision,'_',' ')),p_note||case when p_decision='NEEDS_CORRECTION'then ' Open your agent application, correct these details and submit again.'else ''end,'agent-review:'||p_application::text||':'||p_revision||':'||p_decision)on conflict(dedupe_key)do nothing;
 insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,request_id,outcome,metadata)values(p_actor,application.university_id,'agent.application.reviewed','agent_application',p_application::text,p_request,'succeeded',jsonb_build_object('decision',p_decision,'agentType',application.agent_type,'reason',p_note));
 return 'REVIEWED';
end;$$;
create or replace function app_private.payout_identity_eligible(p_profile uuid,p_user uuid,p_uni uuid,p_recipient text,p_mode text)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from public.agent_profiles p join public.agent_applications a on a.id=p.application_id
 join public.agent_application_details d on d.application_id=a.id join public.users u on u.id=p.user_id
 join app_private.payout_account_setups s on s.agent_profile_id=p.id and s.application_id=a.id
 where p.id=p_profile and p.user_id=p_user and p.university_id=p_uni and p.status='ACTIVE'
 and a.user_id=p_user and a.university_id=p_uni and a.status='APPROVED' and u.status='ACTIVE'
 and a.kyc_status in('VERIFIED','MANUALLY_VERIFIED') and a.phone_verified_at is not null and a.terms_accepted_at is not null
 and a.bank_status='VERIFIED' and a.bank_recipient_code=p_recipient and s.status='APPROVED'
 and s.user_id=p_user and s.institution_id=p_uni and s.recipient_code=p_recipient and s.provider_mode=p_mode
 and date_part('year',age(current_date,d.birth_date)) between 16 and 110
 and (date_part('year',age(current_date,d.birth_date))>=18 or(d.guardian_consent_at is not null and d.guardian_reviewed_by is not null))
 and exists(select 1 from app_private.verified_people where user_id=p_user)
 and(select count(*) from public.media_objects m where m.owner_user_id=p_user and m.institution_id=p_uni
  and m.deleted_at is null and m.kind='kyc' and m.id in(d.identity_document_id,d.portrait_document_id,case when d.is_student then d.student_document_id end))
  =case when d.role_details->>'intakeVersion'='3' then 1 when d.is_student then 3 else 2 end
 and (coalesce(d.role_details->>'intakeVersion','')<>'3' or exists(select 1 from app_private.agent_identity_submissions i
 join app_private.verified_people v on v.user_id=i.user_id and v.identity_fingerprint=i.nin_fingerprint
 where i.application_id=a.id and i.user_id=p_user and i.institution_id=p_uni and i.client_request_id::text=d.role_details->>'clientRequestId')))
 or exists(select 1 from public.agent_profiles p join public.agent_applications a on a.id=p.application_id join app_private.trusted_vendor_intakes t on t.application_id=a.id join app_private.trusted_vendor_invites i on i.id=t.invite_id join public.users u on u.id=p.user_id join app_private.payout_account_setups s on s.agent_profile_id=p.id and s.application_id=a.id
 where p.id=p_profile and p.user_id=p_user and p.university_id=p_uni and p.status='ACTIVE' and a.status='APPROVED' and a.agent_type='VENDOR' and a.user_id=p_user and a.university_id=p_uni and u.status='ACTIVE' and u.deleted_at is null and a.kyc_status='MANUALLY_VERIFIED' and a.phone_verified_at is not null and a.terms_accepted_at is not null
 and t.approved_at is not null and t.reviewed_by is not null and length(t.review_note)>=20 and date_part('year',age(current_date,t.birth_date)) between 18 and 110 and i.revoked_at is null and i.institution_id=p_uni and i.claimed_user_id=p_user and lower(i.email)=lower(u.email)
 and a.bank_status='VERIFIED' and a.bank_recipient_code=p_recipient and s.status='APPROVED' and s.user_id=p_user and s.institution_id=p_uni and s.recipient_code=p_recipient and s.provider_mode=p_mode);
$$;

-- Reuse only an untouched, unverified starter application on the invite path.
-- A submitted, rejected, suspended or approved application is never replaced.
do $$declare original text; modified text;
begin
 select pg_get_functiondef('app_private.submit_trusted_vendor(uuid,text,uuid,jsonb)'::regprocedure) into original;
 modified:=replace(original,'  returning id into application;', $replacement$
  on conflict (university_id,user_id,agent_type) do update set display_name=excluded.display_name,phone_e164=excluded.phone_e164,
   statement=excluded.statement,legal_name=excluded.legal_name,address_text=excluded.address_text,
   terms_version=excluded.terms_version,terms_accepted_at=now(),kyc_status='PENDING',status='SUBMITTED',submitted_at=now(),updated_at=now()
   where agent_applications.status='DRAFT' and agent_applications.terms_version='creator-start-v1'
  returning id into application;
  if application is null then raise exception 'TRUSTED_INVITE_UNAVAILABLE'; end if;
 $replacement$);
 if original=modified then raise exception 'Review invite intake before upgrading'; end if;
 execute modified;
end $$;
commit;
