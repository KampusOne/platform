-- Release 0.3.62 added these objects to production before they reached this repository.
-- Every statement is safe to repeat, so this file changes nothing on production.
begin;

-- A website article can hold up to five images, and a photo story can be short.
alter table public.website_articles add column if not exists cover_urls jsonb not null default '[]'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname='website_articles_cover_urls_check') then
    alter table public.website_articles add constraint website_articles_cover_urls_check
      check (jsonb_typeof(cover_urls) = 'array' and jsonb_array_length(cover_urls) <= 5);
  end if;
  if not exists (select 1 from pg_constraint where conname='website_articles_body_check' and pg_get_constraintdef(oid) like '%cover_url%') then
    alter table public.website_articles drop constraint if exists website_articles_body_check;
    alter table public.website_articles add constraint website_articles_body_check
      check (length(body) <= 80000 and (length(body) >= 10 or length(cover_url) > 0));
  end if;
end $$;
commit;
