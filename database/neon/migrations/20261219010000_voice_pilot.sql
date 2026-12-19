-- Private Android voice pilot. Only a backend role can enroll participants or open calls.
begin;
set local lock_timeout='5s';
create table if not exists app_private.voice_pilot (
  user_id uuid primary key references public.users(id),
  institution_id uuid not null references public.universities(id),
  groups_enabled boolean not null default false
);
create table if not exists app_private.voice_rooms (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.universities(id),
  kind text not null check(kind in ('direct','group')),
  thread_id uuid not null, starter uuid not null references public.users(id),
  request_id uuid not null, peer uuid references public.users(id),
  created_at timestamptz not null default now(),
  ring_receipt uuid default gen_random_uuid(), rang_at timestamptz, accepted_at timestamptz, empty_until timestamptz,
  ended_at timestamptz, result text check(result in ('missed','declined','ended','disconnected','cancelled')),
  constraint voice_direct_pair check((kind='direct')=(peer is not null) and starter is distinct from peer),
  unique(starter,request_id)
);
create unique index if not exists voice_one_open_thread on app_private.voice_rooms(kind,thread_id) where ended_at is null;
create index if not exists voice_recent on app_private.voice_rooms(starter,created_at);
create table if not exists app_private.voice_seats (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.universities(id),
  room_id uuid not null references app_private.voice_rooms(id),
  user_id uuid not null references public.users(id),
  device_session uuid, muted boolean not null default false,
  joined_at timestamptz, until_at timestamptz not null, left_at timestamptz,
  bytes_used bigint not null default 0
);
create unique index if not exists voice_one_live_call on app_private.voice_seats(user_id) where left_at is null;
create index if not exists voice_active_seats on app_private.voice_seats(room_id,until_at) where left_at is null;
create index if not exists voice_recent_usage on app_private.voice_seats(user_id,joined_at);
create table if not exists app_private.voice_cleanup (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.universities(id),
  room_id uuid not null references app_private.voice_rooms(id), identity_id uuid,
  due timestamptz not null default now(), retries int not null default 0
);

-- Both peers must have accepted the conversation. Pending introductions, blocks,
-- suspended conversations, soft deletes, other institutions and muted accounts fail closed.
create or replace function app_private.voice_eligible(who uuid, campus uuid, groups boolean)
returns boolean language sql stable as $$
 select exists(
  select 1 from app_private.voice_pilot e
  join public.profiles p on p.user_id=e.user_id and p.university_id=e.institution_id and p.deleted_at is null
  join public.users u on u.id=e.user_id and u.status::text='ACTIVE' and u.deleted_at is null
  where e.user_id=who and e.institution_id=campus and (not groups or e.groups_enabled)
  and not exists(select 1 from public.account_restrictions r where r.user_id=who and r.revoked_at is null
                 and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()))
 )
$$;

create or replace function app_private.voice_source(who uuid,campus uuid,k text,t uuid)
returns table(peer_id uuid,label text,legacy boolean) language sql stable as $$
 select p.user_id,coalesce(p.display_name,p.username,'Student'),false
 from public.direct_threads d join public.profiles p on p.user_id=case when d.initiator_id=who then d.recipient_id else d.initiator_id end
 where k='direct' and d.id=t and d.institution_id=campus and d.status='ACCEPTED'
 and who in (d.initiator_id,d.recipient_id) and coalesce(d.suspended_until<=now(),true)
 and (not d.padi_intro or exists(select 1 from public.direct_messages dm where dm.thread_id=d.id and dm.sender_id=d.recipient_id))
 and app_private.voice_eligible(who,campus,false) and app_private.voice_eligible(p.user_id,campus,false)
 and not exists(select 1 from public.user_blocks b where (b.blocker_id=who and b.blocked_id=p.user_id)
                 or (b.blocked_id=who and b.blocker_id=p.user_id))
 union all
 select null,g.name,false from app_private.circles g join app_private.circle_members m on g.id=m.circle_id
 where k='group' and g.id=t and g.institution_id=campus and g.kind in ('study','chat')
 and m.state='joined' and m.user_id=who and app_private.voice_eligible(who,campus,true)
 union all
 select null,g.name,true from public.student_groups g join public.student_group_members m on g.id=m.group_id
 where k='group' and g.id=t and g.institution_id=campus and g.kind='STUDY_GROUP' and m.institution_id=campus
 and m.user_id=who and app_private.voice_eligible(who,campus,true)
$$;

create or replace function app_private.voice_close(rid uuid,reason text) returns void language plpgsql as $$
declare r app_private.voice_rooms;
begin
 update app_private.voice_rooms set ended_at=now(),ring_receipt=null,result=reason where id=rid and ended_at is null returning * into r;
 if not found then return; end if;
 update app_private.voice_seats set left_at=least(now(),until_at) where room_id=rid and left_at is null;
 if r.accepted_at is not null then
   insert into app_private.voice_cleanup(institution_id,room_id) values(r.institution_id,r.id);
 end if;
 if r.kind='direct' and reason='missed' and exists(select from app_private.voice_source(r.starter,r.institution_id,r.kind,r.thread_id)) then
   insert into public.direct_messages(id,thread_id,sender_id,body) values(r.id,r.thread_id,r.starter,'Missed voice call');
   update public.direct_threads set updated_at=now() where id=r.thread_id;
 end if;
end $$;

-- Called for the target room on each transition and by the Worker cron.
create or replace function app_private.voice_sweep(target uuid default null, stop_all boolean default false)
returns void language plpgsql as $$
declare r app_private.voice_rooms; s app_private.voice_seats;
begin
 for r in select * from app_private.voice_rooms where ended_at is null and (target is null or thread_id=target)
    order by created_at for update loop
   if stop_all or now()>=r.created_at+interval '45 minutes' then
     perform app_private.voice_close(r.id,'ended');
   elsif r.kind='direct' then
     if not exists(select from app_private.voice_source(r.starter,r.institution_id,r.kind,r.thread_id)) then
       perform app_private.voice_close(r.id,'cancelled');
     elsif r.accepted_at is null and r.created_at<=now()-interval '40 seconds' then
       perform app_private.voice_close(r.id,'missed');
     elsif r.accepted_at is not null and exists(select from app_private.voice_seats where room_id=r.id and left_at is null and until_at<=now()) then
       perform app_private.voice_close(r.id,'disconnected');
     end if;
   else
     for s in update app_private.voice_seats v set left_at=least(v.until_at,now())
        where v.room_id=r.id and v.left_at is null and (v.until_at<=now()
        or not exists(select from app_private.voice_source(v.user_id,r.institution_id,r.kind,r.thread_id))) returning * loop
       insert into app_private.voice_cleanup(institution_id,room_id,identity_id) values(r.institution_id,r.id,s.id);
     end loop;
     if not exists(select from app_private.voice_seats where room_id=r.id and left_at is null) then
       if r.empty_until is null then
         update app_private.voice_rooms set empty_until=now()+interval '20 seconds' where id=r.id;
       elsif r.empty_until<=now() then
         perform app_private.voice_close(r.id,'ended');
       end if;
     end if;
   end if;
 end loop;
end $$;

-- All changes to seats are serialized by conversation. A second, per-account
-- lock (sorted for private calls) protects busy and quota checks across conversations.
create or replace function app_private.voice_action(
 who uuid,campus uuid,k text,t uuid,op text,sid uuid,requested uuid,req uuid,mute boolean,used bigint
) returns jsonb language plpgsql as $$
declare src record; r app_private.voice_rooms; mine app_private.voice_seats;
 created boolean:=false; members jsonb; aid uuid; count_seats int;
begin
 perform pg_advisory_xact_lock(hashtextextended('voice-thread-'||t,0));
 perform app_private.voice_sweep(t);
 select * into src from app_private.voice_source(who,campus,k,t);
 if not found then return '{"error":"unavailable"}'; end if;
 if op='start' then
   for aid in select unnest(array[who,src.peer_id]) order by 1 loop
     if aid is not null then perform pg_advisory_xact_lock(hashtextextended('voice-user-'||aid,0)); end if;
   end loop;
 end if;
 select * into r from app_private.voice_rooms where institution_id=campus and kind=k and thread_id=t
   and ((requested is null and ended_at is null) or id=requested) for update;
 if r.ended_at is not null then return jsonb_build_object('result',r.result); end if;
 if requested is not null and r.id is null then return '{"result":"ended"}'; end if;
 if op='start' then
   if req is null or sid is null or requested is not null then return '{"error":"unavailable"}'; end if;
   if exists(select from app_private.voice_rooms where starter=who and request_id=req and id is distinct from r.id) then
     return '{"result":"ended"}';
   end if;
   if exists(select from app_private.voice_seats where user_id in (who,src.peer_id) and left_at is null
      and (room_id is distinct from r.id or (user_id=who and device_session is distinct from sid))) then
      return '{"error":"busy"}';
   end if;
   if k='group' and not exists(select from app_private.voice_seats where user_id=who and room_id=r.id and left_at is null)
      and (select count(*) from app_private.voice_seats where user_id=who and joined_at>now()-interval '1 minute')>=10 then
     return '{"error":"limit"}';
   end if;
   if r.id is null then
     if (select count(*) from app_private.voice_rooms where starter=who and created_at>now()-interval '1 hour')>=12
        or (select count(*) from app_private.voice_rooms where starter=who and created_at>now()-interval '1 minute')>=3 then
       return '{"error":"limit"}';
     end if;
     insert into app_private.voice_rooms(institution_id,kind,thread_id,starter,request_id,peer,accepted_at)
     values(campus,k,t,who,req,src.peer_id,case when k='group' then now() end) returning * into r;
     created:=true;
     if k='direct' then
       insert into app_private.voice_seats(institution_id,room_id,user_id,device_session,until_at)
         values(campus,r.id,who,sid,now()+interval '40 seconds'),(campus,r.id,r.peer,null,now()+interval '40 seconds');
     else
       with recipients as (
         select user_id from app_private.circle_members where circle_id=t and state='joined' and not src.legacy and notifications_enabled
         union select user_id from public.student_group_members where group_id=t and src.legacy and institution_id=campus and notifications_enabled
       ), notes as (
         insert into public.in_app_notifications(user_id,institution_id,actor_user_id,title,body,path,dedupe_key)
         select a.user_id,campus,who,src.label,'A voice call has started. Join from the group.',
          (case when src.legacy then '/community?id='||t||'&kind=STUDY_GROUP' else '/circle?id='||t end),'voice-group:'||r.id||':'||a.user_id
         from recipients a where a.user_id<>who and app_private.voice_eligible(a.user_id,campus,true)
         and not exists(select from public.user_blocks b where (b.blocker_id=who and b.blocked_id=a.user_id)
                  or (b.blocked_id=who and b.blocker_id=a.user_id))
         on conflict(dedupe_key) do nothing returning user_id,title,body,dedupe_key
       )
       insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)
        select user_id,'PUSH',title,body,dedupe_key from notes on conflict(dedupe_key) do nothing;
     end if;
   end if;
   if k='group' and not exists(select from app_private.voice_seats where user_id=who and room_id=r.id and left_at is null) then
     if (select count(*) from app_private.voice_seats where room_id=r.id and left_at is null)>=6 then
       return '{"error":"full"}';
     end if;
     insert into app_private.voice_seats(institution_id,room_id,user_id,device_session,joined_at,until_at)
       values(campus,r.id,who,sid,now(),now()+interval '35 seconds');
     update app_private.voice_rooms set empty_until=null where id=r.id;
   end if;
 end if;
 if r.id is null then return '{"available":true}'; end if;
 select * into mine from app_private.voice_seats where user_id=who and room_id=r.id and left_at is null;
 if op not in ('start','peek') and (mine.id is null or requested is null or sid is null) then
   return '{"error":"unavailable"}';
 end if;
 if op in ('ring','accept','decline') then
   if r.peer is distinct from who or r.accepted_at is not null then return '{"result":"answeredElsewhere"}'; end if;
   if op='decline' then
     perform app_private.voice_close(r.id,'declined');
     return jsonb_build_object('result','declined','stop',r.peer);
   end if;
   update app_private.voice_rooms set ring_receipt=null,rang_at=coalesce(rang_at,now()),accepted_at=case when op='accept' then now() end
     where id=r.id returning * into r;
   if op='accept' then
     update app_private.voice_seats set joined_at=now(),until_at=now()+interval '35 seconds',
     device_session=case when user_id=who then sid else device_session end where room_id=r.id and left_at is null;
   end if;
 elsif op in ('tick','pass','leave') then
   if mine.device_session is distinct from sid then return '{"result":"answeredElsewhere"}'; end if;
   if used is not null then
     update app_private.voice_seats set bytes_used=greatest(bytes_used,used) where id=mine.id;
   end if;
   if op='leave' then
     if k='direct' then
       perform app_private.voice_close(r.id,case when r.accepted_at is null then 'missed' else 'ended' end);
       return jsonb_build_object('result','ended','stop',r.peer);
     end if;
     update app_private.voice_seats set left_at=now() where id=mine.id;
     insert into app_private.voice_cleanup(institution_id,room_id,identity_id) values(campus,r.id,mine.id);
     perform app_private.voice_sweep(t);
     return '{"result":"left"}';
   end if;
   if r.accepted_at is not null then
     update app_private.voice_seats set until_at=now()+interval '35 seconds',muted=coalesce(mute,muted) where id=mine.id;
   end if;
 end if;
 select jsonb_agg(jsonb_build_object('id',p.user_id,'name',coalesce(p.display_name,p.username,'Student'),
  'imageUrl',p.profile_image_url,'muted',s.muted) order by s.user_id),count(*) into members,count_seats
  from app_private.voice_seats s join public.profiles p on p.user_id=s.user_id and p.university_id=campus
  where s.room_id=r.id and s.left_at is null;
 return jsonb_build_object('available',true,'created',created,'stop',case when op='accept' then r.peer end,
   'ring',case when created then r.peer end,
   'cleanup',exists(select from app_private.voice_cleanup where room_id=r.id and due<=now()),
   'identity',case when op='pass' and r.accepted_at is not null then mine.id end,
   'room',jsonb_build_object('id',r.id,'kind',k,'threadId',t,'title',src.label,'starter',r.starter,
     'status',case when r.accepted_at is not null then 'active' when r.rang_at is not null then 'ringing' else 'calling' end,
     'seconds',greatest(0,floor(extract(epoch from now()-r.accepted_at))),
     'expires',floor(extract(epoch from r.created_at+interval '40 seconds')*1000),
     'participants',coalesce(members,'[]'::jsonb),'full',count_seats>=6));
end $$;

revoke all on app_private.voice_pilot,app_private.voice_rooms,app_private.voice_seats,app_private.voice_cleanup from public;
revoke execute on function app_private.voice_eligible(uuid,uuid,boolean),
 app_private.voice_source(uuid,uuid,text,uuid),app_private.voice_close(uuid,text),
 app_private.voice_sweep(uuid,boolean),app_private.voice_action(uuid,uuid,text,uuid,text,uuid,uuid,uuid,boolean,bigint) from public;
commit;
