-- Operator-only, one institution per invocation. This file is not a migration.
-- Use a dedicated privileged connection. Set these session parameters first:
-- SET k1.market_campus = '<university uuid>';
-- SET k1.market_actor = '<operator user uuid>';
-- SET k1.market_batch = '<new batch uuid>';
-- SET k1.market_cutoff = '<fixed ISO timestamp with zone at or before now>';
-- Run once without a mode for the preview. Review the quantities and digest.
-- To archive, SET k1.market_mode = 'archive' and SET k1.market_digest to
-- the returned digest. Re-run this file with the same session inputs.
-- To undo that batch, use mode 'preview_restore', then 'restore' with its
-- own digest. Reset the session parameters or close the connection afterwards.
-- Published products disappear from discovery and business profiles. Archived
-- items also disappear from seller management. Existing orders retain their
-- item IDs, quantities and prices. No accounts, reviews or media are deleted.

begin;
set local lock_timeout = '4s';
set local statement_timeout = '60s';
set local time zone 'UTC';
create temporary table k1_market_review (
  university_id uuid, batch_id uuid, operation text, listings bigint, vendors bigint,
  linked_order_items bigint, previous_statuses jsonb, digest text
) on commit drop;

do $operation$
declare
  campus uuid := nullif(current_setting('k1.market_campus',true),'')::uuid;
  actor uuid := nullif(current_setting('k1.market_actor',true),'')::uuid;
  batch uuid := nullif(current_setting('k1.market_batch',true),'')::uuid;
  cutoff timestamptz := nullif(current_setting('k1.market_cutoff',true),'')::timestamptz;
  mode text := coalesce(nullif(current_setting('k1.market_mode',true),''),'preview');
  expected text := current_setting('k1.market_digest',true);
  restoring boolean := mode in ('restore','preview_restore');
  token text;
  expected_count bigint;
  changed bigint;
begin
  if mode not in ('preview','archive','preview_restore','restore')
     or campus is null or actor is null or batch is null or cutoff is null
     or not isfinite(cutoff) or cutoff > now() then
    raise exception 'Set campus, actor, batch, a fixed past cutoff and a valid operation';
  end if;
  if not exists (
    select 1 from public.users u left join app_private.staff_access staff on staff.user_id=u.id
    where u.id=actor and u.status::text='ACTIVE' and u.deleted_at is null and
      case when staff.user_id is not null then
        staff.status='ACTIVE' and 'marketplace.manage'=any(staff.permissions)
          and (staff.all_universities or campus=any(staff.university_ids))
      else exists (
        select 1 from public.operator_roles r where r.user_id=u.id
          and (r.expires_at is null or r.expires_at>now())
          and ((r.role='PLATFORM_ADMIN' and r.university_id is null)
            or (r.role='INSTITUTION_ADMIN' and r.university_id=campus))
      ) end
  ) then raise exception 'Marketplace management is required for this campus'; end if;
  perform pg_advisory_xact_lock(hashtextextended('market.listings.'||campus::text,0));
  if exists(select 1 from app_private.audit_events e where e.request_id=batch::text
      and e.university_id=campus and e.action=case when restoring then 'product.batch_restored' else 'product.batch_archived' end)
    then raise exception 'This operation has already been recorded'; end if;

  create temporary table k1_market_targets on commit drop as
    select p.id,p.vendor_profile_id,p.status,p.updated_at,p.listing_revision,
      case when restoring then e.metadata->>'previousStatus' else 'ARCHIVED' end as next_status
    from public.vendor_products p left join app_private.audit_events e on restoring
      and e.target_id=p.id::text and e.target_type='vendor_product' and e.request_id=batch::text
      and e.action='product.batch_archived' and e.university_id=campus and e.outcome='succeeded'
    where p.university_id=campus and p.created_at<=cutoff
      and ((not restoring and p.status<>'ARCHIVED') or (restoring and p.status='ARCHIVED'
        and p.updated_at=(e.metadata->>'archivedAt')::timestamptz
        and p.listing_revision=(e.metadata->>'revision')::integer
        and cutoff=(e.metadata->>'cutoff')::timestamptz))
    order by p.id for update of p;
  select count(*), md5(concat_ws('|',campus,batch,cutoff,restoring,
    string_agg(concat_ws(':',id,vendor_profile_id,status,next_status,updated_at,listing_revision),',' order by id)))
    into expected_count,token from k1_market_targets;
  if restoring and expected_count<>(select count(*) from app_private.audit_events e
      where e.request_id=batch::text and e.university_id=campus and e.action='product.batch_archived')
    then raise exception 'Batch changed after archival. No partial restore is allowed'; end if;

  insert into k1_market_review
    select campus,batch,mode,expected_count,count(distinct t.vendor_profile_id),
      (select count(*) from public.order_items i join k1_market_targets v on v.id=i.product_id),
      (select jsonb_object_agg(status,n) from (select status,count(*) n from k1_market_targets group by status) counts),
      token from k1_market_targets t;
  if mode in ('preview','preview_restore') then return; end if;
  if expected_count=0 or token is distinct from expected then
    raise exception 'Empty or changed selection. Review a new preview before proceeding';
  end if;
  with touched as (
    update public.vendor_products p set status=t.next_status,updated_at=clock_timestamp()
    from k1_market_targets t where p.id=t.id and p.university_id=campus and p.status=t.status
    returning p.id,t.status as previous_status,p.status as new_status,p.updated_at,p.listing_revision
  )
  insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,request_id,outcome,metadata)
    select actor,campus,case when restoring then 'product.batch_restored' else 'product.batch_archived' end,
      'vendor_product',id::text,batch::text,'succeeded',
      jsonb_build_object('previousStatus',previous_status,'newStatus',new_status,'cutoff',cutoff,
        'archivedAt',case when not restoring then updated_at end,'revision',listing_revision,'digest',token)
    from touched;
  get diagnostics changed=row_count;
  if changed<>expected_count then raise exception 'Incomplete batch. Changes rolled back'; end if;
end;
$operation$;
select * from k1_market_review;
commit;
