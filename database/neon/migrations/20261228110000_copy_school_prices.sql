-- Prices belong to one school. Until now only the first school had them, so nobody elsewhere could
-- pay for a Kira plan. Staff can copy a school's prices to others in one step: each target gets its
-- own provider rules, plans, service charge and withdrawal rules, recorded as new versions like any
-- other approval. Rider delivery can be opened in the same step, with one zone for the whole campus.
create or replace function app_private.copy_school_prices(p_actor uuid, p_source uuid, p_targets uuid[], p_plans boolean, p_fees boolean, p_withdrawals boolean, p_delivery boolean, p_note text)
returns table (schools integer, provider_rules integer, plans integer, policies integer, withdrawals integer, zones integer)
language plpgsql security definer set search_path = ''
as $$
declare
  v_targets uuid[];
  v_version text := 'COPY_' || to_char(clock_timestamp() at time zone 'UTC', 'YYYYMMDDHH24MISS') || '_' || left(replace(gen_random_uuid()::text, '-', ''), 6);
  v_rules integer; v_more integer; v_plans integer := 0; v_policies integer := 0; v_withdrawals integer := 0; v_zones integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('copy-school-prices', 0));
  select array_agg(u.id) into v_targets from public.universities u
    where u.deleted_at is null and u.id <> p_source and (p_targets is null or u.id = any (p_targets));
  if v_targets is null then raise exception 'COPY_PRICES_NO_TARGET'; end if;

  -- What the payment provider charges, for each target that does not have the same rule already.
  insert into app_private.payment_fee_profiles (university_id, provider, country, currency, version, transaction_class, channel, card_network, collection,
      effective_from, effective_to, status, variance_tolerance_kobo, source_url, approval_note, eligibility_evidence, approved_by)
  select t.id, s.provider, s.country, s.currency, v_version || '_' || s.channel || '_' || s.card_network, s.transaction_class, s.channel, s.card_network, s.collection,
      now(), s.effective_to, 'APPROVED', s.variance_tolerance_kobo, s.source_url, p_note, s.eligibility_evidence, p_actor
  from unnest(v_targets) t(id)
  cross join lateral (
    select distinct on (f.transaction_class, f.channel, f.card_network) f.* from app_private.payment_fee_profiles f
    where f.university_id = p_source and f.effective_from <= now()
    order by f.transaction_class, f.channel, f.card_network, f.effective_from desc, f.approved_at desc) s
  where s.status = 'APPROVED' and (s.effective_to is null or s.effective_to > now())
    and not exists (
      select 1 from (
        select x.* from app_private.payment_fee_profiles x
        where x.university_id = t.id and x.transaction_class = s.transaction_class and x.channel = s.channel and x.card_network = s.card_network and x.effective_from <= now()
        order by x.effective_from desc, x.approved_at desc limit 1) own
      where own.status = 'APPROVED' and own.collection = s.collection and (own.effective_to is null or own.effective_to > now()));
  get diagnostics v_rules = row_count;

  -- Checkouts through Bachs look for the school's own Bachs price as well.
  insert into app_private.bachs_fee_profiles (university_id, version, context, collection, status, effective_from, effective_to, source_url, variance_tolerance_kobo, approval_note, eligibility_evidence, approved_by)
  select t.id, v_version || '_' || s.context, s.context, s.collection, 'APPROVED', now(), s.effective_to, s.source_url, s.variance_tolerance_kobo, p_note, s.eligibility_evidence, p_actor
  from unnest(v_targets) t(id)
  cross join lateral (
    select distinct on (f.context) f.* from app_private.bachs_fee_profiles f
    where f.university_id = p_source and f.effective_from <= now() order by f.context, f.effective_from desc, f.approved_at desc, f.id desc) s
  where s.status = 'APPROVED' and (s.effective_to is null or s.effective_to > now())
    and not exists (
      select 1 from (
        select x.* from app_private.bachs_fee_profiles x where x.university_id = t.id and x.context = s.context and x.effective_from <= now()
        order by x.effective_from desc, x.approved_at desc, x.id desc limit 1) own
      where own.status = 'APPROVED' and own.collection = s.collection and (own.effective_to is null or own.effective_to > now()));
  get diagnostics v_more = row_count;
  v_rules := v_rules + v_more;

  if p_plans then
    with source as (
      select p.* from app_private.active_kira_price_plans a join app_private.kira_price_plans p on p.id = a.plan_id where a.university_id = p_source
    ), made as (
      insert into app_private.kira_price_plans (id, university_id, version, amount_kobo, collection, estimated_processing_kobo, approved_by, approval_note, source_url,
          listed_amount_kobo, discount_percent, tier, plan_name, billing_period, available, active_status, offer_active, offer_starts_at, offer_ends_at,
          included_capabilities, limits, model_access, feature_flags)
      select gen_random_uuid(), t.id, v_version || '_' || s.tier, s.amount_kobo,
          s.collection || jsonb_build_object('providerProfileId', own.id, 'providerProfileVersion', own.version, 'transactionClass', own.transaction_class),
          s.estimated_processing_kobo, p_actor, p_note, s.source_url, s.listed_amount_kobo, s.discount_percent, s.tier, s.plan_name, s.billing_period, s.available, s.active_status,
          s.offer_active, s.offer_starts_at, s.offer_ends_at, s.included_capabilities, s.limits, s.model_access, s.feature_flags
      from unnest(v_targets) t(id) cross join source s
      join lateral (
        select x.id, x.version, x.transaction_class from app_private.payment_fee_profiles x
        where x.university_id = t.id and x.transaction_class = 'LOCAL_COLLECTION' and x.channel = 'ANY' and x.card_network = 'ANY' and x.effective_from <= now() and x.status = 'APPROVED'
        order by x.effective_from desc, x.approved_at desc limit 1) own on true
      returning id, university_id, tier
    ), activated as (
      insert into app_private.active_kira_price_plans (university_id, tier, plan_id) select university_id, tier, id from made
      on conflict (university_id, tier) do update set plan_id = excluded.plan_id returning 1
    ) select count(*) into v_plans from activated;
  end if;

  if p_fees then
    with source as (
      select p.* from app_private.active_commerce_fee_policies a join app_private.commerce_fee_policies p on p.id = a.policy_id where a.university_id = p_source
    ), made as (
      insert into app_private.commerce_fee_policies (university_id, kind, version, buyer_basis_points, buyer_flat_per_item_kobo, seller_commission_basis_points, collection,
          checkout_savings, allow_processor_subsidy, source_url, approval_note, approved_by, policy_config)
      select t.id, s.kind, v_version || '_' || s.kind, s.buyer_basis_points, s.buyer_flat_per_item_kobo, s.seller_commission_basis_points,
          s.collection || jsonb_build_object('providerProfileId', own.id, 'providerProfileVersion', own.version, 'transactionClass', own.transaction_class),
          s.checkout_savings, s.allow_processor_subsidy, s.source_url, p_note, p_actor, s.policy_config || jsonb_build_object('providerProfileId', own.id)
      from unnest(v_targets) t(id) cross join source s
      join lateral (
        select x.id, x.version, x.transaction_class from app_private.payment_fee_profiles x
        where x.university_id = t.id and x.transaction_class = 'LOCAL_COLLECTION' and x.channel = 'ANY' and x.card_network = 'ANY' and x.effective_from <= now() and x.status = 'APPROVED'
        order by x.effective_from desc, x.approved_at desc limit 1) own on true
      returning id, university_id, kind
    ), activated as (
      insert into app_private.active_commerce_fee_policies (university_id, kind, policy_id) select university_id, kind, id from made
      on conflict (university_id, kind) do update set policy_id = excluded.policy_id returning 1
    ) select count(*) into v_policies from activated;
  end if;

  -- What a seller pays to withdraw. Without it nobody at a school can take out what they earned.
  if p_withdrawals then
    with source as (
      select p.* from app_private.active_payout_cost_policies a join app_private.payout_cost_policies p on p.id = a.policy_id where a.university_id = p_source
    ), made as (
      insert into app_private.payout_cost_policies (id, university_id, agent_type, version, fee_bearer, low_fee_kobo, middle_fee_kobo, high_fee_kobo, duty_threshold_kobo, duty_kobo,
          minimum_withdrawal_kobo, statutory_duty_policy, commission_tiers, provider, source_url, approval_note, approved_by)
      select gen_random_uuid(), t.id, s.agent_type, v_version || '_' || s.agent_type, s.fee_bearer, s.low_fee_kobo, s.middle_fee_kobo, s.high_fee_kobo, s.duty_threshold_kobo, s.duty_kobo,
          s.minimum_withdrawal_kobo, s.statutory_duty_policy, s.commission_tiers, s.provider, s.source_url, p_note, p_actor
      from unnest(v_targets) t(id) cross join source s
      returning id, university_id, agent_type
    ), activated as (
      insert into app_private.active_payout_cost_policies (university_id, agent_type, policy_id) select university_id, agent_type, id from made
      on conflict (university_id, agent_type) do update set policy_id = excluded.policy_id returning 1
    ) select count(*) into v_withdrawals from activated;
  end if;

  if p_delivery then
    insert into public.delivery_zones (id, university_id, name, base_fee_kobo, active, earning_formula_version)
    select gen_random_uuid(), t.id, 'Whole campus', 80000, true, 'DISTANCE_V2'
    from unnest(v_targets) t(id) where not exists (select 1 from public.delivery_zones z where z.university_id = t.id and z.active)
    on conflict (university_id, name) do update set active = true, updated_at = now();
    get diagnostics v_zones = row_count;
  end if;

  return query select cardinality(v_targets), v_rules, v_plans, v_policies, v_withdrawals, v_zones;
end $$;
revoke all on function app_private.copy_school_prices(uuid, uuid, uuid[], boolean, boolean, boolean, boolean, text) from public;
