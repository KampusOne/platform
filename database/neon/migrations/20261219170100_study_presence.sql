-- Null remains compatible with older builds that do not send foreground pulses.
begin;
alter table public.student_group_study_sessions add column last_seen_at timestamptz;
-- Cover all session exits including leaving a group. Never credit a stale timer
-- for the period after its final confirmed foreground pulse.
create function app_private.cap_offline_study() returns trigger
language plpgsql set search_path = pg_catalog as $$
begin
  if old.last_seen_at is not null and old.last_seen_at < now() - interval '90 seconds' then
    new.ended_at := greatest(old.started_at, least(new.ended_at, old.last_seen_at));
  end if;
  return new;
end $$;
revoke all on function app_private.cap_offline_study() from public;
create trigger study_presence_cap before update of ended_at on public.student_group_study_sessions
for each row when (old.ended_at is null and new.ended_at is not null)
execute function app_private.cap_offline_study();
commit;
