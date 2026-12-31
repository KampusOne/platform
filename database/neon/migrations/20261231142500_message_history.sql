-- Last seen is a moving receipt and cannot be used as a join date. Do not make
-- up dates for existing members. Pending invitations only join on approval.
alter table app_private.circle_members add column if not exists joined_at timestamptz;
create or replace function app_private.stamp_circle_join() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
 if new.state <> 'joined' then new.joined_at:=null;
 elsif tg_op='INSERT' or old.state is distinct from new.state then new.joined_at:=now();
 end if;
 return new;
end; $$;
drop trigger if exists stamp_circle_join on app_private.circle_members;
create trigger stamp_circle_join before insert or update of state on app_private.circle_members
 for each row execute function app_private.stamp_circle_join();

-- Legacy study/community posts are hard-deleted. Preserve chronology and
-- existing hide choices without copying bodies, filenames or poll contents.
create table if not exists app_private.removed_group_posts(
 id uuid primary key, group_id uuid not null references public.student_groups(id) on delete cascade,
 institution_id uuid not null, author_user_id uuid not null references public.users(id) on delete cascade,
 created_at timestamptz not null, hidden_by uuid[] not null default '{}'
);
alter table app_private.removed_group_posts enable row level security;
revoke all on app_private.removed_group_posts from public;
create index if not exists group_removed_recent on app_private.removed_group_posts(group_id,created_at desc,id desc);
alter table public.student_group_posts add column if not exists removed_parent uuid;
create or replace function app_private.redact_group_post() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
 if exists(select from public.student_groups g where g.id=old.group_id and g.institution_id=old.institution_id)
 and exists(select from public.users u where u.id=old.author_user_id) then
   insert into app_private.removed_group_posts(id,group_id,institution_id,author_user_id,created_at,hidden_by)
   values(old.id,old.group_id,old.institution_id,old.author_user_id,old.created_at,
     array(select h.user_id from app_private.student_group_hidden h where h.post_id=old.id))
   on conflict(id) do nothing;
 end if;
 return old;
end; $$;
drop trigger if exists redact_group_post on public.student_group_posts;
create trigger redact_group_post before delete on public.student_group_posts
 for each row execute function app_private.redact_group_post();

-- Preserve a redacted reference when ON DELETE SET NULL removes the original.
create or replace function app_private.remember_group_parent() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
 if new.reply_to is null and old.reply_to is not null then new.removed_parent:=old.reply_to; end if;
 return new;
end; $$;
drop trigger if exists remember_group_parent on public.student_group_posts;
create trigger remember_group_parent before update of reply_to on public.student_group_posts
 for each row execute function app_private.remember_group_parent();

alter table app_private.removed_group_posts add column if not exists by_admin boolean not null default false;
alter table app_private.circle_messages add column if not exists by_admin boolean not null default false;
