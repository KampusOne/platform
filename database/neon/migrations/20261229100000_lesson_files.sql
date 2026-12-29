-- Some lesson videos carry no list of where each moment is, so phones cannot show
-- their length or skip inside them. The missing list is written once per file and
-- kept beside it in private storage. The uploaded file itself is never changed.
create table if not exists app_private.lesson_files (
  media_id uuid primary key references public.media_objects(id) on delete cascade,
  state text not null default 'WAITING' check (state in ('WAITING', 'READY', 'PLAIN', 'FAILED')),
  header_key text,
  header_bytes integer check (header_bytes > 0),
  body_from bigint check (body_from >= 0),
  body_to bigint,
  duration_seconds numeric check (duration_seconds > 0),
  scanned_to bigint not null default 0,
  attempts integer not null default 0,
  last_error text check (char_length(last_error) <= 240),
  lease_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (state <> 'READY' or (header_key is not null and header_bytes is not null and body_from is not null and body_to > body_from))
);
create index if not exists lesson_files_waiting_idx on app_private.lesson_files(created_at) where state = 'WAITING';
revoke all on app_private.lesson_files from public;
