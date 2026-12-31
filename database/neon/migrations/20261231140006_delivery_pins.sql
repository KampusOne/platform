begin;
set local lock_timeout='5s';

-- Rotating the grant on revoke closes the race with a delayed PUT from
-- a lost connection. This column never contains a location.
alter table public.delivery_jobs add column delivery_pin_revision uuid;

-- A single, short-lived foreground fix belongs to one assignment. Never
-- append a trail or copy coordinates to an order, receipt or notification.
create table app_private.delivery_pins(
  job_id uuid primary key references public.delivery_jobs(id) on delete cascade,
  order_id uuid unique not null references public.orders(id) on delete cascade,
  buyer_id uuid not null references public.users(id) on delete cascade,
  rider_profile_id uuid not null references public.agent_profiles(id) on delete cascade,
  reserved_at timestamptz not null,
  latitude double precision not null check(latitude between -90 and 90),
  longitude double precision not null check(longitude between -180 and 180),
  accuracy_metres double precision not null check(accuracy_metres between 0 and 75),
  captured_at timestamptz not null,
  expires_at timestamptz not null check (expires_at<=captured_at+interval '10 minutes')
);
create index delivery_pins_expiry on app_private.delivery_pins(expires_at);
alter table app_private.delivery_pins enable row level security;
revoke all on app_private.delivery_pins from public;
create function app_private.expire_delivery_pin() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_table_name='delivery_jobs' then
    if new.delivery_pin_revision is distinct from old.delivery_pin_revision or new.status not in ('RESERVED','PICKED_UP') or
      (new.rider_profile_id,new.reserved_at,new.order_id,new.university_id)
      is distinct from (old.rider_profile_id,old.reserved_at,old.order_id,old.university_id)
    then delete from app_private.delivery_pins where job_id=old.id; end if;
  elsif new.status not in ('READY','IN_DELIVERY') or
    (new.fulfilment_mode,new.buyer_user_id,new.university_id) is distinct from
    (old.fulfilment_mode,old.buyer_user_id,old.university_id)
  then delete from app_private.delivery_pins where order_id=old.id; end if;
  return new;
end $$;
create trigger expire_rider_pin after update of delivery_pin_revision,status,rider_profile_id,reserved_at,order_id,university_id
 on public.delivery_jobs for each row execute function app_private.expire_delivery_pin();
create trigger expire_order_pin after update of status,fulfilment_mode,buyer_user_id,university_id
 on public.orders for each row execute function app_private.expire_delivery_pin();
revoke all on function app_private.expire_delivery_pin() from public;
commit;
