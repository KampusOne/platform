begin;
create table app_private.padi_rooms (
 id uuid primary key default gen_random_uuid(), institution_id uuid not null,
 owner uuid not null references public.users(id) on delete cascade,
 area text not null, description text not null, price integer not null check(price>=0),
 intro jsonb not null, photos jsonb not null check(jsonb_array_length(photos)=5),
 created_at timestamptz not null default now(), unique(institution_id,owner)
);
create index padi_directory on app_private.padi_rooms(institution_id,created_at desc);
create table app_private.padi_requests (
 id uuid primary key default gen_random_uuid(), room_id uuid not null references app_private.padi_rooms(id) on delete cascade,
 user_id uuid not null references public.users(id) on delete cascade,
 intro jsonb not null, status text not null default 'pending' check(status in ('pending','accepted','declined')),
 created_at timestamptz not null default now(), unique(room_id,user_id)
);
create table app_private.circles (
 id uuid primary key default gen_random_uuid(),institution_id uuid not null,
 owner uuid not null references public.users(id) on delete cascade, request_id uuid not null,
 kind text not null check(kind in ('info','study','chat')), name text not null, description text not null,
 private boolean not null, manual boolean not null, invite uuid not null unique default gen_random_uuid(),
 created_at timestamptz not null default now(), unique(owner,request_id),
 check (not manual or private), check(kind<>'chat' or private)
);
create index circle_directory on app_private.circles(institution_id,private,created_at desc);
create table app_private.circle_members (
 circle_id uuid not null references app_private.circles(id) on delete cascade,
 user_id uuid not null references public.users(id) on delete cascade,
 state text not null check(state in ('pending','joined','declined')),
 last_seen timestamptz not null default now(),primary key(circle_id,user_id)
);
create index circle_inbox on app_private.circle_members(user_id,state);
create table app_private.circle_messages (
 id uuid primary key default gen_random_uuid(), circle_id uuid not null references app_private.circles(id) on delete cascade,
 author uuid not null references public.users(id) on delete cascade, request_id uuid not null,
 body text not null, created_at timestamptz not null default now(),unique(author,request_id)
);
create index circle_read on app_private.circle_messages(circle_id,created_at desc,id desc);
create table app_private.collections (
 id uuid primary key default gen_random_uuid(), institution_id uuid not null,owner uuid not null references public.users(id),
 request_id uuid not null, title text not null, price integer not null check(price between 100 and 500000),
 fields jsonb not null, created_at timestamptz not null default now(),closed boolean not null default false,
 unique(owner,request_id)
);
create table app_private.contribution_orders (
 reference text primary key, collection_id uuid not null references app_private.collections(id),
 payer uuid not null references public.users(id), amount integer not null check(amount>0),
 provider_mode text not null check(provider_mode in ('live','test')), answers jsonb not null, checkout_id text unique, checkout_url text, created_at timestamptz not null default now(),
 unique(collection_id,payer)
);
-- The journal is append only. Both sides of every receipt are recorded together.
create table app_private.contribution_receipts (
 reference text primary key references app_private.contribution_orders(reference),payment_id text not null unique,
 collection_id uuid not null references app_private.collections(id), receipt_no integer not null check(receipt_no>0),
 paid_at timestamptz not null default now(), provider_paid_at timestamptz not null, fee_kobo integer not null check(fee_kobo>=0), beneficiary uuid not null references public.users(id),
 debit_clearing_kobo integer not null check(debit_clearing_kobo>0),
 credit_payable_kobo integer not null check(credit_payable_kobo=debit_clearing_kobo),
 unique(collection_id,receipt_no)
);
create function app_private.protect_contribution_journal() returns trigger language plpgsql as $$
begin raise exception 'Contribution receipts are immutable'; end;
$$;
create trigger immutable_contribution_journal before update or delete on app_private.contribution_receipts
for each row execute function app_private.protect_contribution_journal();
do $$ declare r text;
begin
 foreach r in array array['padi_rooms','padi_requests','circles','circle_members','circle_messages','collections','contribution_orders','contribution_receipts'] loop
  execute format('alter table app_private.%I enable row level security',r);
  execute format('revoke all on table app_private.%I from public',r);
 end loop;
end $$;
commit;
