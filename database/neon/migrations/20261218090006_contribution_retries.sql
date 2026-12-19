begin;

-- Keep the existing one-order-per-payer constraint and all receipt foreign keys.
-- Each verified expiry rotates the *unpaid* order's reference inside the same
-- transaction that records the previous hosted session here.
create table app_private.contribution_expired_checkouts (
  reference text primary key,
  collection_id uuid not null,
  payer uuid not null,
  provider_mode text not null check(provider_mode in ('live','test')),
  amount integer not null check(amount > 0),
  answers jsonb not null,
  checkout_id text not null unique,
  checkout_url text not null,
  created_at timestamptz not null,
  verified_expired_at timestamptz not null default now(),
  replacement_reference text not null unique check (replacement_reference <> reference),
  foreign key (collection_id,payer) references app_private.contribution_orders(collection_id,payer)
);
create index contribution_previous_sessions on app_private.contribution_expired_checkouts(collection_id,payer);
create trigger immutable_contribution_history before update or delete on app_private.contribution_expired_checkouts
  for each row execute function app_private.protect_contribution_journal();
alter table app_private.contribution_expired_checkouts enable row level security;
revoke all on table app_private.contribution_expired_checkouts from public;

-- A signed completion contradicting a once-terminal expiry needs manual
-- reconciliation. Freeze checkout for this order until it has been reviewed.
alter table app_private.contribution_orders add column review_reference text
  references app_private.contribution_expired_checkouts(reference);

commit;
