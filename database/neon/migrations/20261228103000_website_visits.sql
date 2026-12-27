-- Visits to the public website, without cookies, addresses or names. The
-- visitor value is a one-way daily hash, so it cannot follow anyone across days.
create table if not exists app_private.website_visits (
  id bigint generated always as identity primary key,
  visitor text not null check (visitor ~ '^[0-9a-f]{24}$'),
  path text not null check (char_length(path) between 1 and 200),
  source text not null default 'Direct' check (char_length(source) between 1 and 120),
  campaign text check (char_length(campaign) <= 80),
  country text check (country ~ '^[A-Z]{2}$'),
  device text not null default 'unknown' check (device in ('phone','tablet','computer','unknown')),
  created_at timestamptz not null default now()
);
create index if not exists website_visits_time_idx on app_private.website_visits(created_at desc);

-- Reports read these by date across every school.
create index if not exists product_events_time_idx on public.product_events(created_at desc);
create index if not exists foreground_usage_time_idx on app_private.foreground_usage_samples(ended_at);
create index if not exists ledger_transactions_reference_idx on public.ledger_transactions(reference_type, reference_id);
create index if not exists ledger_lines_transaction_idx on public.ledger_lines(transaction_id);
create index if not exists commerce_settlements_time_idx on app_private.commerce_settlements(created_at desc);
