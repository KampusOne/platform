-- Private intent to attend. Likes remain public counts and ticket sales are unchanged.
begin;
create table app_private.campus_event_wishlist (
  institution_id uuid not null,
  event_id uuid not null,
  user_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id),
  foreign key (event_id, institution_id)
    references app_private.campus_events (id, institution_id) on delete cascade
);
create index campus_event_plans on app_private.campus_event_wishlist (institution_id, user_id, event_id);
alter table app_private.campus_event_wishlist enable row level security;
revoke all on app_private.campus_event_wishlist from public;
commit;
