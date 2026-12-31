begin;
set local lock_timeout='5s';
-- Delivery-only codes can absorb the whole in-app fare. Other scopes retain
-- the cap on buyer discounts. The existing reservation locks and budget remain.
alter table app_private.discount_codes drop constraint discount_codes_percent_check,
  add constraint discount_codes_percent_check check(percent between 1 and 90 or (scope='RIDER' and percent=100));
-- A fare credit belongs on the buyer's delivery line. Deducting the entire
-- credit from a smaller basket could otherwise make the subtotal negative.
-- Keep the original rider earnings, immutable quote and promotion expense.
do $$declare original text; modified text;
begin
  select pg_get_functiondef('app_private.create_priced_store_order(uuid,uuid,uuid,text,text)'::regprocedure) into original;
  modified:=replace(original,
  $before$subtotal_kobo=(listed-(price->>'discountKobo')::bigint)::integer,
    delivery_fee_kobo=(price->>'fareKobo')::integer$before$,
  $after$subtotal_kobo=(listed-(price->>'discountKobo')::bigint+
    case when price->>'couponScope'='RIDER' then (price->>'couponKobo')::bigint else 0 end)::integer,
    delivery_fee_kobo=((price->>'fareKobo')::integer-
    case when price->>'couponScope'='RIDER' then (price->>'couponKobo')::integer else 0 end)$after$);
  if original=modified then raise exception 'Review store checkout function before upgrading'; end if;
  execute modified;
end $$;
commit;
