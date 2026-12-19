-- Both group types retain their existing membership, history and request IDs.
begin;
alter table app_private.circle_members add column notifications_enabled boolean not null default true;
alter table app_private.circles add constraint circle_campus unique (id, institution_id);
alter table public.student_group_study_sessions
  alter column group_id drop not null,
  add column circle_id uuid,
  add column goal_minutes smallint not null default 25 check (goal_minutes in (25,50,90)),
  add constraint study_one_group check ((group_id is null) <> (circle_id is null)),
  add foreign key (circle_id,institution_id) references app_private.circles(id,institution_id) on delete cascade;
create index circle_session_insights on public.student_group_study_sessions(circle_id,started_at desc) where circle_id is not null;

alter table app_private.circle_messages add column is_kira boolean not null default false;
alter table public.student_group_posts
  add column is_kira boolean not null default false,
  add column question boolean not null default false,
  add column answer text check (length(answer)<=3000),
  add column reply_to uuid references public.student_group_posts(id) on delete set null;
create index student_group_replies on public.student_group_posts(reply_to) where reply_to is not null;
create unique index student_group_kira_reply on public.student_group_posts(reply_to) where is_kira;
create unique index circle_kira_reply on app_private.circle_messages(reply_to) where is_kira;
create table app_private.student_group_hidden(
 institution_id uuid not null, post_id uuid not null references public.student_group_posts(id) on delete cascade,
 user_id uuid not null references public.users(id) on delete cascade,primary key(post_id,user_id));
alter table app_private.student_group_hidden enable row level security;
revoke all on app_private.student_group_hidden from public;

-- SECURITY INVOKER preserves caller RLS. Only current, same-campus students appear.
create view app_private.study_roster with (security_invoker=true) as
 select m.*,p.username,p.display_name,p.profile_image_url avatar_url from (
  select g.institution_id, g.id group_id,true as legacy,m.user_id from public.student_groups g
    join public.student_group_members m on m.group_id=g.id and m.institution_id=g.institution_id where g.kind='STUDY_GROUP'
  union all
  select g.institution_id,g.id,false,m.user_id from app_private.circles g
    join app_private.circle_members m on m.circle_id=g.id and m.state='joined' where g.kind='study'
 ) m join public.profiles p on p.user_id=m.user_id and p.university_id=m.institution_id and p.deleted_at is null
 join public.users u on u.id=m.user_id and u.deleted_at is null and u.status::text='ACTIVE';
create view app_private.study_messages with (security_invoker=true) as
 select true as legacy,p.group_id,p.id,p.author_user_id author,p.body,p.media_id,p.reply_to,p.is_kira
 from public.student_group_posts p
 union all
 select false,a.circle_id,a.id,a.author,a.body,a.media_id,a.reply_to,a.is_kira
 from app_private.circle_messages a where a.deleted_at is null;
revoke all on app_private.study_messages,app_private.study_roster from public;

-- Keep both the inbox and push queue quiet for study chats, even from older clients.
create or replace function app_private.notify_student_group_post() returns trigger language plpgsql set search_path='' as $$
declare g public.student_groups; prefix text; begin
 select * into g from public.student_groups where id=new.group_id and institution_id=new.institution_id;
 if g.kind is distinct from 'COMMUNITY' or new.author_role <> 'ADMIN' or new.is_kira then return new; end if;
 prefix:=case when new.urgent then 'community-urgent:' else 'community-post:' end;
 with alerts as (
 insert into public.in_app_notifications(user_id,institution_id,actor_user_id,title,body,path,dedupe_key)
 select m.user_id,g.institution_id,new.author_user_id,case when new.urgent then 'Urgent · ' else '' end||new.title,
 left(new.body,2000),'/community?id='||g.id||'&kind='||g.kind,prefix||new.id||':'||m.user_id
 from public.student_group_members m join public.users u on u.id=m.user_id and u.status::text='ACTIVE' and u.deleted_at is null
 join public.profiles p on p.user_id=u.id and p.university_id=g.institution_id and p.deleted_at is null
 where m.group_id=g.id and m.notifications_enabled and m.user_id<>new.author_user_id
 and not exists(select 1 from public.account_restrictions r where r.user_id=u.id and r.revoked_at is null and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()))
 and not exists(select 1 from public.user_blocks b where (b.blocker_id=m.user_id and b.blocked_id=new.author_user_id) or (b.blocker_id=new.author_user_id and b.blocked_id=m.user_id))
 on conflict(dedupe_key) do nothing returning user_id,title,body,dedupe_key
 )
 insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)
 select user_id,'PUSH',title,body,dedupe_key from alerts on conflict(dedupe_key) do nothing;
 return new;
end $$;
revoke all on function app_private.notify_student_group_post() from public;
commit;
