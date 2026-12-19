begin;
set local lock_timeout='5s';

-- Trusted billing fulfilment alone may issue these grants. No plan, receipt
-- or entitlement is created by installing this migration or by the client.
create table app_private.writing_review_grants (
  id uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.universities(id),
  user_id uuid not null references public.users(id),
  kind text not null check(kind in ('premium','single')),
  payment_reference text not null unique references app_private.verified_collection_receipts(provider_reference),
  allowance integer not null check(allowance between 1 and 100 and (kind='premium' or allowance=1)),
  starts_at timestamptz not null,
  ends_at timestamptz not null check(ends_at>starts_at),
  revoked_at timestamptz
);
create index writing_grants_user on app_private.writing_review_grants(institution_id,user_id,ends_at);

-- No manuscript or full provider response is persisted.
create table app_private.writing_review_requests (
  id uuid primary key,
  institution_id uuid not null references public.universities(id),
  user_id uuid not null references public.users(id),
  grant_id uuid not null references app_private.writing_review_grants(id),
  provider text not null,
  document_hash text not null check(length(document_hash)=64),
  state text not null check(state in ('running','failed','complete')),
  updated_at timestamptz not null default now(),
  result jsonb,
  check ((result is not null)=(state='complete'))
);
create index writing_grants_usage on app_private.writing_review_requests(grant_id,state);
alter table app_private.writing_review_grants enable row level security;
alter table app_private.writing_review_requests enable row level security;
revoke all on app_private.writing_review_grants,app_private.writing_review_requests from public;

create function app_private.reserve_writing_review(
  p_user uuid,p_campus uuid,p_id uuid,p_provider text,p_hash text
) returns jsonb language plpgsql set search_path='' as $$
declare prior app_private.writing_review_requests%rowtype; available uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('writing:'||p_user::text,0));
  select * into prior from app_private.writing_review_requests where id=p_id;
  if found then
    if prior.user_id<>p_user or prior.institution_id<>p_campus or prior.document_hash<>p_hash or prior.provider<>p_provider then
      return jsonb_build_object('state','conflict');
    end if;
    if prior.state='complete' then return jsonb_build_object('state','complete','result',prior.result); end if;
    if prior.state='running' and prior.updated_at>now()-interval '90 seconds' then
      return jsonb_build_object('state','running');
    end if;
  end if;
  select g.id into available from app_private.writing_review_grants g
    where g.user_id=p_user and g.institution_id=p_campus and g.revoked_at is null
      and now()>=g.starts_at and now()<g.ends_at
      and g.allowance>(select count(*) from app_private.writing_review_requests r
        where r.grant_id=g.id and (r.state='complete' or (r.state='running' and r.updated_at>now()-interval '90 seconds')))
    order by (g.kind='premium') desc,g.ends_at,g.id limit 1 for update;
  if not found then return jsonb_build_object('state','locked'); end if;
  insert into app_private.writing_review_requests as r
    (id,institution_id,user_id,grant_id,provider,document_hash,state)
    values (p_id,p_campus,p_user,available,p_provider,p_hash,'running')
    on conflict(id) do update set grant_id=excluded.grant_id,state='running',updated_at=now()
      where r.user_id=p_user and r.institution_id=p_campus and r.document_hash=p_hash and r.provider=p_provider
      and r.state<>'complete';
  if not found then return jsonb_build_object('state','conflict'); end if;
  return jsonb_build_object('state','reserved');
end $$;
revoke all on function app_private.reserve_writing_review(uuid,uuid,uuid,text,text) from public;
commit;
