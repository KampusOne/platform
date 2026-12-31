begin;
set local lock_timeout='5s';

-- Creating a seller or tutor workspace grants no proof of identity. Existing
-- verifications, suspended profiles, applications and bank records stay intact.
alter table public.agent_profiles alter column verified_at drop not null;
alter table public.agent_profiles add constraint rider_requires_approval
  check (verified_at is not null or agent_type in ('TUTOR','VENDOR'));

-- This flag is controlled by the operator, never by editable public profile data.
create table app_private.official_tutor_profiles(
  profile_id uuid primary key references public.agent_profiles(id) on delete cascade,
  authorized_at timestamptz not null default now()
);
revoke all on app_private.official_tutor_profiles from public;

create or replace function app_private.guard_verified_vendor_publication() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status='PUBLISHED' and not exists(
  select 1 from public.agent_profiles a join public.product_categories c on c.id=new.category_id and c.university_id=a.university_id and c.status='APPROVED'
  where a.id=new.vendor_profile_id and a.university_id=new.university_id and a.agent_type='VENDOR' and a.status='ACTIVE'
  and exists(select 1 from public.vendor_storefronts s where s.vendor_profile_id=a.id and s.university_id=a.university_id and s.status='APPROVED')
 )then raise exception 'VERIFIED_VENDOR_PUBLICATION_REQUIRED';end if;
 return new;
end $$;
create or replace function app_private.guard_verified_storefront() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status='APPROVED' and not exists(select 1 from public.agent_profiles a where a.id=new.vendor_profile_id and a.university_id=new.university_id and a.agent_type='VENDOR' and a.status='ACTIVE')then raise exception 'VERIFIED_VENDOR_REQUIRED';end if;
 return new;
end $$;
create or replace function app_private.activate_verified_vendor_storefront() returns trigger language plpgsql set search_path='' as $$
begin
 if new.agent_type='VENDOR' and new.status='ACTIVE' then
  insert into public.vendor_storefronts(vendor_profile_id,university_id,display_name,status) values(new.id,new.university_id,left(new.display_name,120),'APPROVED')
  on conflict(vendor_profile_id) do update set status='APPROVED' where vendor_storefronts.status<>'SUSPENDED';
 end if;
 return new;
end $$;

-- Preserve all upload allowances, timeouts and size guards. Only the prerequisite
-- for reserving a tutorial video changes. Publication itself has a separate limit.
do $$declare original text; modified text;
begin
  select pg_get_functiondef('app_private.reserve_tutorial_video(uuid,uuid,uuid,text,text,bigint,boolean)'::regprocedure) into original;
  modified:=replace(original, 'and status = ''ACTIVE'' and verified_at is not null', 'and status = ''ACTIVE''');
  if original=modified then raise exception 'Review tutorial upload function before upgrading'; end if;
  execute modified;
end $$;

alter table app_private.campus_events add column ended_at timestamptz;
-- One count per actual publication. Pausing and resuming the same record is free.
-- Archiving, deleting and reconnecting never reset the allowance.
create table app_private.creator_publications(
  kind text not null check(kind in('product','resource','lesson','story')),
  item_id uuid not null,
  user_id uuid not null references public.users(id) on delete cascade,
  institution_id uuid not null references public.universities(id),
  profile_id uuid references public.agent_profiles(id) on delete cascade,
  published_at timestamptz not null default now(),
  primary key(kind,item_id)
);
revoke all on app_private.creator_publications from public;
create index creator_publications_window on app_private.creator_publications(user_id,kind,published_at);
insert into app_private.creator_publications
select 'product',p.id,a.user_id,p.university_id,a.id,p.created_at
from public.vendor_products p join public.agent_profiles a on a.id=p.vendor_profile_id where p.status='PUBLISHED'
union all select 'resource',r.id,a.user_id,r.university_id,a.id,r.created_at
from public.tutorial_resources r join public.agent_profiles a on a.id=r.tutor_profile_id where r.status='PUBLISHED'
union all select 'lesson',l.id,a.user_id,l.university_id,a.id,l.created_at
from public.tutorial_listings l join public.agent_profiles a on a.id=l.tutor_profile_id where l.status='PUBLISHED'
union all select 'story',s.id,s.author_id,s.institution_id,null::uuid,s.created_at from app_private.stories s where s.created_at>now()-interval '24 hours';

create function app_private.creator_tier(person uuid) returns text stable language sql set search_path='' as $$
  with live as (select tier from app_private.ai_subscriptions where user_id=person and status='ACTIVE' and current_period_end>now()),
    periods as (select tier,starts_at<=now() and ends_at>now() running from app_private.kira_billing_periods where user_id=person)
  select coalesce(min(tier),'free') from (
    select tier from periods where running and exists(select 1 from live)
    union all select tier from live where not exists(select 1 from periods)
    union all select tier from app_private.plan_gifts where user_id=person and ended_at is null and starts_at<=now() and ends_at>now()
  ) paid
$$;

create function app_private.creator_allowance(person uuid, activity text, verified boolean)
returns integer stable language sql set search_path='' as $$
  select case when not verified and activity in ('product','resource','lesson') then 5
    when activity='product' then (array[10,25,50])[idx]
    when activity in ('resource','lesson') then (array[6,12,24])[idx]
    when activity='event' then (array[3,6,12])[idx]
    when activity='contribution' then (array[5,10,20])[idx]
    when activity='story' then (array[20,40,80])[idx] else 0 end
  from (select case app_private.creator_tier(person) when 'pro' then 3 when 'standard' then 2 else 1 end idx) tier
$$;

create function app_private.creator_publication_limit() returns trigger language plpgsql set search_path='' as $$
declare profile uuid; person uuid; school uuid; verified boolean:=true; activity text; allowed integer; used integer;
begin
 if tg_table_name='stories' then
   activity:='story'; person:=new.author_id; school:=new.institution_id;
 else
   if new.status<>'PUBLISHED' then return new; end if;
   if tg_table_name='vendor_products' then profile:=new.vendor_profile_id; activity:='product';
   else profile:=new.tutor_profile_id; activity:=case when tg_table_name='tutorial_resources' then 'resource' else 'lesson' end; end if;
   school:=new.university_id;
   select a.user_id,a.verified_at is not null into person,verified from public.agent_profiles a
     where a.id=profile and a.university_id=school and a.agent_type=case when activity='product' then 'VENDOR' else 'TUTOR' end;
   if person is null then raise exception 'CREATOR_INVALID'; end if;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('creator:'||person::text,0));
 insert into app_private.creator_publications(kind,item_id,user_id,institution_id,profile_id)
    values(activity,new.id,person,school,profile) on conflict(kind,item_id) do nothing;
 if not found then return new; end if;
 if verified and activity in ('resource','lesson') and exists(select 1 from app_private.official_tutor_profiles where profile_id=profile) then return new; end if;
 allowed:=app_private.creator_allowance(person,activity,verified);
 select count(*) into used from app_private.creator_publications h
 where h.user_id=person and (h.kind=activity or (h.kind in('resource','lesson') and activity in('resource','lesson')))
   and (not verified or h.published_at>now()-case when activity='story' then interval '24 hours' else interval '7 days' end);
 if used>allowed then
    if not verified then raise exception 'CREATOR_VERIFY'; end if;
    raise exception 'CREATOR_LIMIT_%_%',activity,allowed;
 end if;
 return new;
end $$;
create trigger store_post_limit after insert or update of status on public.vendor_products for each row execute function app_private.creator_publication_limit();
create trigger material_post_limit after insert or update of status on public.tutorial_resources for each row execute function app_private.creator_publication_limit();
create trigger lesson_post_limit after insert or update of status on public.tutorial_listings for each row execute function app_private.creator_publication_limit();
create trigger story_post_limit after insert on app_private.stories for each row execute function app_private.creator_publication_limit();

create function app_private.creator_active_limit() returns trigger language plpgsql set search_path='' as $$
declare activity text; used integer; allowed integer;
begin
 perform pg_advisory_xact_lock(hashtextextended('creator:'||new.owner::text,0));
 if tg_table_name='campus_events' then
   activity:='event';
   select count(*) into used from app_private.campus_events e where e.owner=new.owner and e.starts_at>now() and e.ended_at is null;
 else
   if exists(select 1 from app_private.campus_events e where e.collection_id=new.id) then return new; end if;
   activity:='contribution';
   select count(*) into used from app_private.collections c where c.owner=new.owner and not c.closed and not exists(select 1 from app_private.campus_events e where e.collection_id=c.id);
 end if;
 allowed:=app_private.creator_allowance(new.owner,activity,true);
 if used>allowed then raise exception 'CREATOR_LIMIT_%_%',activity,allowed; end if;
 return new;
end $$;
create trigger event_count after insert on app_private.campus_events for each row execute function app_private.creator_active_limit();
create trigger contribution_count after insert on app_private.collections for each row execute function app_private.creator_active_limit();
revoke all on function app_private.creator_tier(uuid),app_private.creator_allowance(uuid,text,boolean),app_private.creator_active_limit(),app_private.creator_publication_limit() from public;
commit;
