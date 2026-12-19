begin;
-- An estimate is independent of a report purchase. A paid download covers this document for this account.
alter table app_private.writing_review_requests alter column grant_id drop not null;
create table app_private.report_orders (
 reference text primary key, institution_id uuid not null references public.universities(id),
 user_id uuid not null references public.users(id), document_hash text not null check(document_hash ~ '^[a-f0-9]{64}$'),
 provider_mode text not null check(provider_mode in ('test','live')),
 amount_kobo int not null check(amount_kobo=50000),
 created_at timestamptz not null default now(), checkout_id text unique, checkout_url text, expired_at timestamptz,
 check((checkout_url is null)=(checkout_id is null))
);
create unique index report_active_order on app_private.report_orders(institution_id,user_id,document_hash,provider_mode) where expired_at is null;
create table app_private.report_receipts (
 reference text primary key references app_private.report_orders(reference),
 payment_id text not null unique, paid_at timestamptz not null,
 debit_clearing_kobo int not null check(debit_clearing_kobo=50000),
 credit_reports_kobo int not null check(credit_reports_kobo=debit_clearing_kobo),
 fee_kobo int not null check(fee_kobo>=0 and fee_kobo<debit_clearing_kobo)
);
create trigger immutable_report_journal before update or delete on app_private.report_receipts
for each row execute function app_private.protect_contribution_journal();
alter table app_private.report_orders enable row level security;
alter table app_private.report_receipts enable row level security;
revoke all on app_private.report_orders,app_private.report_receipts from public;
commit;
