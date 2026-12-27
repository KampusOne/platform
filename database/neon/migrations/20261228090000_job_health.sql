-- One row for each background job, so staff can see a failing job without reading logs.
begin;
create table if not exists app_private.job_health (
  job text primary key check (char_length(job) between 1 and 80),
  job_group text not null,
  last_run_at timestamptz not null default now(),
  last_ok_at timestamptz,
  last_failed_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 240),
  duration_ms integer not null default 0,
  failures integer not null default 0
);
alter table app_private.job_health enable row level security;
revoke all on app_private.job_health from public;
commit;
