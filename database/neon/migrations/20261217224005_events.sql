begin;

-- An event can only reference a collection belonging to the same organiser and campus.
create unique index collections_event_owner on app_private.collections (id, owner, institution_id);
create table app_private.campus_events (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.universities(id),
  owner uuid not null references public.users(id),
  request_id uuid not null,
  request_hash text not null,
  title text not null check (char_length(title) between 3 and 100),
  description text not null check (char_length(description) between 1 and 5000),
  venue text not null check (char_length(venue) between 1 and 200),
  starts_at timestamptz not null,
  photos jsonb not null check (jsonb_typeof(photos)='array' and jsonb_array_length(photos)<=5),
  registration_url text,
  collection_id uuid unique,
  created_at timestamptz not null default now(),
  unique (owner, request_id),
  unique (id, institution_id),
  check (collection_id is null or registration_url is null),
  foreign key (collection_id, owner, institution_id)
    references app_private.collections (id, owner, institution_id) deferrable initially deferred
);
create index campus_event_directory on app_private.campus_events (institution_id, starts_at, id);
create index campus_event_history on app_private.campus_events (owner, institution_id, starts_at);
create table app_private.campus_event_likes (
  institution_id uuid not null,
  event_id uuid not null,
  user_id uuid not null references public.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id),
  foreign key (event_id, institution_id)
    references app_private.campus_events (id, institution_id) on delete cascade
);
alter table app_private.campus_events enable row level security;
alter table app_private.campus_event_likes enable row level security;
revoke all on table app_private.campus_events, app_private.campus_event_likes from public;
commit;
