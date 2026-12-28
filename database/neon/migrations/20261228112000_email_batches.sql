-- An email to a whole school leaves a hundred at a time instead of one by one.
-- The provider refuses a repeated batch only when its people and its key are the
-- same, so a batch keeps its id until its answer is known.
alter table app_private.email_recipients add column if not exists batch_id uuid;
create index if not exists email_recipients_batch_idx on app_private.email_recipients(batch_id) where batch_id is not null and status in ('PENDING','PROCESSING');
update app_private.email_delivery_controls set max_per_minute = 100 where max_per_minute = 30 and updated_by is null;

create or replace function app_private.claim_broadcast_batch(p_limit integer default 100) returns setof app_private.email_recipients
language plpgsql set search_path = '' as $$
declare
  controls app_private.email_delivery_controls;
  day_start timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  minute_start timestamptz := date_trunc('minute', now());
  allowance integer;
  waiting uuid;
  size integer;
  fresh uuid := gen_random_uuid();
  n integer;
begin
  select * into controls from app_private.email_delivery_controls where singleton for update;
  if not found or not controls.enabled then return; end if;
  insert into app_private.email_rate_windows(kind, window_start) values ('day', day_start), ('minute', minute_start) on conflict do nothing;
  select least(p_limit, 100, controls.max_per_day - (select attempts from app_private.email_rate_windows where kind = 'day' and window_start = day_start),
    controls.max_per_minute - (select attempts from app_private.email_rate_windows where kind = 'minute' and window_start = minute_start)) into allowance;
  -- The provider may have accepted an attempt that was interrupted. It remembers a key for 24 hours, so stop before that.
  update app_private.email_recipients set status = 'UNKNOWN', last_error_code = 'RECONCILIATION_REQUIRED', lease_until = null
    where status in ('PENDING','PROCESSING') and (first_attempt_at < now() - interval '23 hours' or (attempts >= 6 and (lease_until is null or lease_until <= now())));
  if allowance <= 0 then return; end if;

  -- An answer that never came is asked for again with the same people and the same key.
  select r.batch_id, count(*) into waiting, size from app_private.email_recipients r
    where r.batch_id is not null and r.status in ('PENDING','PROCESSING') and r.next_attempt_at <= now() and (r.lease_until is null or r.lease_until <= now())
    group by r.batch_id order by min(r.next_attempt_at) limit 1;
  if waiting is not null then
    if size > allowance and size <= controls.max_per_minute then return; end if;
    return query update app_private.email_recipients r set status = 'PROCESSING', attempts = r.attempts + 1, lease_until = now() + interval '5 minutes'
      where r.batch_id = waiting and r.status in ('PENDING','PROCESSING') returning r.*;
  else
    return query with ready as (
      select r.id from app_private.email_recipients r join app_private.email_campaigns c on c.id = r.campaign_id
      where r.status in ('PENDING','PROCESSING') and r.batch_id is null and r.next_attempt_at <= now() and (r.lease_until is null or r.lease_until <= now())
        and ((r.is_test and c.status <> 'CANCELLED') or (not r.is_test and c.status in ('QUEUED','SENDING') and (c.scheduled_at is null or c.scheduled_at <= now())))
      order by r.next_attempt_at, r.id limit allowance for update of r skip locked
    ) update app_private.email_recipients r set status = 'PROCESSING', attempts = r.attempts + 1, first_attempt_at = coalesce(r.first_attempt_at, now()), lease_until = now() + interval '5 minutes', batch_id = fresh
      from ready where r.id = ready.id returning r.*;
  end if;
  get diagnostics n = row_count;
  update app_private.email_rate_windows set attempts = attempts + n where (kind = 'day' and window_start = day_start) or (kind = 'minute' and window_start = minute_start);
end; $$;
revoke all on function app_private.claim_broadcast_batch(integer) from public;
