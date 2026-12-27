-- Release 0.3.62 added these objects to production before they reached this repository.
-- Every statement is safe to repeat, so this file changes nothing on production.
begin;

-- Feed review, appeals, pins and spotlight. Decisions are append-only in the history table.
create table if not exists app_private.feed_cases (
  institution_id uuid references public.universities(id) on delete cascade,
  post_id uuid primary key references public.feed_posts(id) on delete cascade,
  state text not null,
  previous_status text,
  held_at timestamptz,
  reason text not null,
  appeal text,
  response text,
  revision integer not null,
  updated_at timestamptz not null,
  constraint feed_cases_state_check check (state in ('FLAGGED','CLEARED','REMOVED','APPEALED','UPHELD','RESTORED','DELETED'))
);
create index if not exists feed_cases_lookup on app_private.feed_cases (institution_id, state, updated_at desc);
create table if not exists app_private.feed_control_history (
  id bigint primary key generated always as identity,
  institution_id uuid not null,
  post_id uuid not null,
  creator_id uuid,
  actor_id uuid,
  action text not null,
  revision integer not null,
  reason text not null,
  tier smallint,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists feed_history_lookup on app_private.feed_control_history (institution_id, created_at desc);
create table if not exists app_private.feed_pins (
  institution_id uuid references public.universities(id) on delete cascade,
  post_id uuid primary key references public.feed_posts(id) on delete cascade,
  global_reach boolean not null default false,
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  reason text not null,
  actor_id uuid not null,
  revision integer not null
);
create index if not exists feed_pins_lookup on app_private.feed_pins (starts_at desc, expires_at);
create table if not exists app_private.feed_spotlight (
  institution_id uuid not null references public.universities(id) on delete cascade,
  creator_id uuid not null references public.users(id) on delete cascade,
  tier smallint not null default 0,
  starts_at timestamptz not null,
  expires_at timestamptz not null,
  reason text not null,
  actor_id uuid not null,
  revision integer not null,
  primary key (institution_id, creator_id),
  constraint feed_spotlight_tier_check check (tier between 0 and 5)
);
alter table public.feed_post_views add column if not exists watched_fraction real;
do $$ begin
  if not exists (select 1 from pg_constraint where conname='feed_post_views_watched_fraction_check') then
    alter table public.feed_post_views add constraint feed_post_views_watched_fraction_check check (watched_fraction between 0 and 1);
  end if;
end $$;
create or replace function app_private.feed_decide(p_actor uuid, p_scope uuid, p_id uuid, p_action text, p_version integer, p_reason text, p_tier integer default 0, p_hours integer default 24)
returns integer language plpgsql set search_path to 'pg_catalog', 'public', 'app_private' as $function$
declare
  post public.feed_posts%rowtype;
  review app_private.feed_cases%rowtype;
  rev integer;
  expiry timestamptz;
  headline text;
  detail text;
  dedupe text;
begin
  if p_action not in ('PIN','UNPIN','SPOTLIGHT','REMOVE','RESTORE','APPEAL','UPHOLD','FLAG','CLEAR') or
     (p_actor is null and p_action <> 'FLAG') or p_reason is null or char_length(btrim(p_reason)) not between 5 and 600 or
     p_hours not between 1 and 720 or p_tier not between 0 and 5 then return null; end if;
  select * into post from public.feed_posts
    where id=p_id and (p_scope is null or university_id=p_scope) and published_at<=now() for update;
  if not found then return null; end if;
  select * into review from app_private.feed_cases where post_id=p_id for update;
  if p_action='SPOTLIGHT' then
    if post.author_user_id is null or
      (p_tier>0 and (post.status not in ('PUBLISHED','CORRECTED') or review.state='FLAGGED')) then return null; end if;
    if p_version<>0 and not exists(select 1 from app_private.feed_spotlight where
      institution_id=post.university_id and creator_id=post.author_user_id) then return null; end if;
    expiry := case when p_tier=0 then now() else now()+make_interval(hours=>p_hours) end;
    insert into app_private.feed_spotlight as s values
      (post.university_id,post.author_user_id,p_tier,now(),expiry,p_reason,p_actor,1)
      on conflict(institution_id,creator_id) do update set tier=excluded.tier,starts_at=now(),expires_at=expiry,
        reason=p_reason,actor_id=p_actor,revision=s.revision+1 where s.revision=p_version
      returning revision into rev;
  elsif p_action in ('PIN','UNPIN') then
    if p_action='PIN' and (post.status not in ('PUBLISHED','CORRECTED') or review.state='FLAGGED') then return null; end if;
    if p_version<>0 and not exists(select 1 from app_private.feed_pins where post_id=p_id) then return null; end if;
    expiry := case when p_action='UNPIN' then now() else now()+make_interval(hours=>least(p_hours,168)) end;
    insert into app_private.feed_pins as pin values
      (post.university_id,p_id,p_scope is null and post.audience->>'visibility' is not distinct from 'PUBLIC',
       now(),expiry,p_reason,p_actor,1)
      on conflict(post_id) do update set global_reach=excluded.global_reach,starts_at=now(),expires_at=expiry,
        reason=p_reason,actor_id=p_actor,revision=pin.revision+1
        where pin.revision=p_version and (not pin.global_reach or p_scope is null or pin.expires_at<=now())
      returning revision into rev;
  else
    rev := coalesce(review.revision,0)+1;
    if rev <> p_version+1 then return null; end if;
    if p_action in ('FLAG','REMOVE') then
      if post.status not in ('PUBLISHED','CORRECTED') then return null; end if;
      if p_action='FLAG' and review.state is not null then return null; end if;
      if p_action='REMOVE' then
        update public.feed_posts set status='ARCHIVED',updated_at=now() where id=p_id;
        headline:='Your post was removed';
        detail:='Read the reason and request another review in Feed decisions.';
      end if;
      update app_private.feed_pins set expires_at=now(),revision=revision+1 where post_id=p_id and expires_at>now();
      insert into app_private.feed_cases as old values(
        post.university_id,p_id,case when p_action='FLAG' then 'FLAGGED' else 'REMOVED' end,
        post.status,now(),p_reason,null,null,rev,now())
      on conflict(post_id) do update set state=excluded.state,previous_status=excluded.previous_status,held_at=now(),
        reason=p_reason,appeal=null,response=null,revision=rev,updated_at=now();
    elsif p_action='CLEAR' then
      if post.status not in ('PUBLISHED','CORRECTED') then return null; end if;
      if review.state is distinct from 'FLAGGED' and not exists(
        select 1 from public.feed_reports where post_id=p_id and institution_id=post.university_id and status='OPEN'
      ) then return null; end if;
      insert into app_private.feed_cases as old(institution_id,post_id,state,reason,response,revision,updated_at)
        values(post.university_id,p_id,'CLEARED','Reported post',p_reason,rev,now())
        on conflict(post_id) do update set state='CLEARED',response=p_reason,revision=rev,updated_at=now();
    else
      -- Restoring cannot revive a post the creator deleted separately.
      if post.status<>'ARCHIVED' or review.state is null or review.state not in ('REMOVED','APPEALED','UPHELD')
        or post.updated_at is distinct from review.held_at then return null; end if;
      if p_action='APPEAL' then
        if review.state<>'REMOVED' or post.author_user_id is distinct from p_actor then return null; end if;
        update app_private.feed_cases set state='APPEALED',appeal=p_reason,revision=rev,updated_at=now() where post_id=p_id;
      elsif p_action='UPHOLD' then
        if review.state<>'APPEALED' then return null; end if;
        update app_private.feed_cases set state='UPHELD',response=p_reason,revision=rev,updated_at=now() where post_id=p_id;
        headline:='We reviewed your appeal';
        detail:='Your post remains unavailable. See Feed decisions for the reason.';
      elsif p_action='RESTORE' then
        update public.feed_posts set status=review.previous_status,updated_at=now() where id=p_id;
        update app_private.feed_cases set state='RESTORED',response=p_reason,revision=rev,updated_at=now() where post_id=p_id;
        headline:='Your post is back';
        detail:='It is visible again to its original audience.';
      else return null;
      end if;
    end if;
  end if;
  if rev is null then return null; end if;
  if p_action in ('CLEAR','REMOVE') then
    update public.feed_reports set status='RESOLVED' where post_id=p_id and institution_id=post.university_id and status='OPEN';
  end if;
  insert into app_private.feed_control_history(institution_id,post_id,creator_id,actor_id,action,revision,reason,tier,expires_at)
    values(post.university_id,p_id,post.author_user_id,p_actor,p_action,rev,
      case when p_action='APPEAL' then 'Creator requested a review' else p_reason end,
      case when p_action='SPOTLIGHT' then p_tier end,expiry);
  if headline is not null and post.author_user_id is not null then
    dedupe:='feed-review:'||p_id||':'||rev;
    insert into public.in_app_notifications(user_id,institution_id,title,body,path,dedupe_key)
      values(post.author_user_id,post.university_id,headline,detail,'/feed-appeals?id='||p_id,dedupe) on conflict do nothing;
    insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)
      values(post.author_user_id,'PUSH',headline,detail,dedupe) on conflict do nothing;
  end if;
  return rev;
end; $function$;
alter table app_private.feed_cases enable row level security;
alter table app_private.feed_control_history enable row level security;
alter table app_private.feed_pins enable row level security;
alter table app_private.feed_spotlight enable row level security;
revoke all on app_private.feed_cases, app_private.feed_control_history, app_private.feed_pins, app_private.feed_spotlight from public;
revoke all on function app_private.feed_decide(uuid, uuid, uuid, text, integer, text, integer, integer) from public;
commit;
