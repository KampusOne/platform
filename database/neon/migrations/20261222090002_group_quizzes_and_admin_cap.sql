-- Release 0.3.62 added these objects to production before they reached this repository.
-- Every statement is safe to repeat, so this file changes nothing on production.
begin;

-- The answer key of a group quiz stays apart from the post.
create table if not exists app_private.group_quizzes (
  group_post_id uuid unique references public.student_group_posts(id) on delete cascade,
  circle_post_id uuid unique references app_private.circle_messages(id) on delete cascade,
  correct smallint not null,
  constraint group_quizzes_check check (num_nonnulls(group_post_id, circle_post_id) = 1),
  constraint group_quizzes_correct_check check (correct between 0 and 5)
);

-- A chat has at most five admins, including its owner.
create or replace function app_private.enforce_chat_admin_cap() returns trigger
language plpgsql set search_path to 'pg_catalog' as $function$
declare owner_id uuid;
begin
  if tg_table_name='circle_members' then
    if not new.is_admin or new.state<>'joined' then return new; end if;
    select owner into owner_id from app_private.circles where id=new.circle_id for update;
    if new.user_id<>owner_id and
      (select count(*) from app_private.circle_members
        where circle_id=new.circle_id and state='joined' and is_admin and user_id not in(owner_id,new.user_id))>=4
      then raise exception 'chat_admin_limit' using errcode='23514'; end if;
  else
    if new.role<>'ADMIN' then return new; end if;
    select owner_user_id into owner_id from public.student_groups where id=new.group_id for update;
    if new.user_id<>owner_id and
      (select count(*) from public.student_group_members
        where group_id=new.group_id and role='ADMIN' and user_id not in(owner_id,new.user_id))>=4
      then raise exception 'chat_admin_limit' using errcode='23514'; end if;
  end if;
  return new;
end $function$;
create or replace trigger cap_circle_admins before insert or update of is_admin, state on app_private.circle_members
  for each row execute function app_private.enforce_chat_admin_cap();
create or replace trigger cap_group_admins before insert or update of role on public.student_group_members
  for each row execute function app_private.enforce_chat_admin_cap();
alter table app_private.group_quizzes enable row level security;
revoke all on app_private.group_quizzes from public;
revoke all on function app_private.enforce_chat_admin_cap() from public;
commit;
