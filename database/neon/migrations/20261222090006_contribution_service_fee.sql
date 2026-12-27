-- Release 0.3.62 added these objects to production before they reached this repository.
-- Every statement is safe to repeat, so this file changes nothing on production.
begin;

-- Contribution service fee: 1% of the price, paid by the student at checkout.
alter table app_private.contribution_orders add column if not exists service_fee_kobo integer not null default 0;
alter table app_private.contribution_expired_checkouts add column if not exists service_fee_kobo integer not null default 0;
alter table app_private.contribution_receipts add column if not exists credit_service_fee_kobo integer not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname='contribution_quote') then
    alter table app_private.contribution_orders add constraint contribution_quote unique (reference, amount, service_fee_kobo);
  end if;
  if not exists (select 1 from pg_constraint where conname='contribution_quote_split') then
    alter table app_private.contribution_orders add constraint contribution_quote_split
      check (service_fee_kobo = 0 or (service_fee_kobo > 0 and amount = service_fee_kobo::bigint * 101));
  end if;
  if not exists (select 1 from pg_constraint where conname='contribution_expired_split') then
    alter table app_private.contribution_expired_checkouts add constraint contribution_expired_split
      check (service_fee_kobo = 0 or (service_fee_kobo > 0 and amount = service_fee_kobo::bigint * 101));
  end if;
  if not exists (select 1 from pg_constraint where conname='contribution_receipts_balance') then
    alter table app_private.contribution_receipts drop constraint if exists contribution_receipts_check;
    alter table app_private.contribution_receipts add constraint contribution_receipts_balance
      check (credit_payable_kobo > 0 and credit_service_fee_kobo >= 0
        and debit_clearing_kobo = credit_payable_kobo::bigint + credit_service_fee_kobo);
  end if;
  if not exists (select 1 from pg_constraint where conname='contribution_receipts_quote') then
    alter table app_private.contribution_receipts add constraint contribution_receipts_quote
      foreign key (reference, debit_clearing_kobo, credit_service_fee_kobo)
      references app_private.contribution_orders (reference, amount, service_fee_kobo);
  end if;
end $$;
commit;
