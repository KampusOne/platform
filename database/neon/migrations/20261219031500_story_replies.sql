begin;
set local lock_timeout = '5s';

-- Story replies carry only a reference. Expiry and visibility rules still
-- apply to the text and attachment on every read from /stories/:id.
alter table public.direct_messages
  add column if not exists story_id uuid references app_private.stories(id) on delete set null;
create index if not exists direct_message_story_ref on public.direct_messages (story_id) where story_id is not null;
alter table app_private.stories
  add column if not exists palette text check (palette in ('paper','apricot','mint','sky')),
  add column if not exists soundtrack text check (soundtrack in ('dawn','walk','drift'));
commit;
