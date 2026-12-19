begin;
-- The lock belongs to the conversation. Clearing history, accepting a request
-- or removing a listing must not release it. A reply from the recipient does.
alter table public.direct_threads
  add column if not exists padi_intro boolean not null default false;
commit;
