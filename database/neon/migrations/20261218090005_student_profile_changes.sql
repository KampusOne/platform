begin;
-- One outstanding challenge per student. A resend supersedes the prior code.
create table if not exists app_private.profile_change_codes (
  user_id uuid primary key references public.users(id) on delete cascade,
  purpose text not null check (purpose in ('ACADEMIC','IDENTITY')),
  token_hash text not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  sent_at timestamptz not null default now(),
  window_start timestamptz not null default now(),
  sends integer not null default 1 check (sends between 1 and 8),
  used_at timestamptz
);
alter table app_private.profile_change_codes enable row level security;
revoke all on app_private.profile_change_codes from public;
commit;
