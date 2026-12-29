-- Songs the platform holds a licence for. Students can put one on a story.
create table if not exists app_private.songs (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  artist text not null check (char_length(btrim(artist)) between 1 and 120),
  mood text not null default 'Campus' check (char_length(mood) between 2 and 30),
  media_id uuid not null unique references public.media_objects(id),
  duration_ms integer not null check (duration_ms between 5000 and 900000),
  licence text not null check (char_length(btrim(licence)) between 5 and 600),
  licence_ends_on date,
  institution_ids uuid[] not null default '{}',
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'PAUSED', 'REMOVED')),
  revision integer not null default 1,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists songs_active_idx on app_private.songs(status, title);
alter table app_private.stories
  add column if not exists song_id uuid references app_private.songs(id) on delete set null,
  add column if not exists song_start_ms integer check (song_start_ms is null or song_start_ms between 0 and 900000);
