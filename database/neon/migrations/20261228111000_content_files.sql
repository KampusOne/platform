-- Pictures and videos of something that was deleted or taken down stop opening,
-- and open again when staff put the item back. The file itself is kept for appeals.
alter table public.media_objects add column if not exists hidden_at timestamptz;

/* The uploads one item shows. Only files its own author uploaded count, so a
   copied address can never be used to hide somebody else's picture. */
create or replace function app_private.content_files(p_kind text, p_id uuid) returns table(id uuid, content_type text, hidden boolean, author uuid)
language sql stable set search_path = pg_catalog, public, app_private as $$
  with item as (
    select to_jsonb(p) content, p.author_user_id author from public.feed_posts p where p_kind = 'POST' and p.id = p_id
    union all select to_jsonb(c), c.author_user_id from public.feed_comments c where p_kind = 'COMMENT' and c.id = p_id
    union all select to_jsonb(v), a.user_id from public.vendor_products v join public.agent_profiles a on a.id = v.vendor_profile_id where p_kind = 'PRODUCT' and v.id = p_id
    union all select to_jsonb(s), s.author_id from app_private.stories s where p_kind = 'STORY' and s.id = p_id
    union all select to_jsonb(e), e.owner from app_private.campus_events e where p_kind = 'EVENT' and e.id = p_id
  )
  select distinct m.id, m.content_type, m.hidden_at is not null, item.author
  from item cross join lateral regexp_matches(item.content::text, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', 'g') found
  join public.media_objects m on m.id = found[1]::uuid and m.owner_user_id = item.author and m.deleted_at is null;
$$;

/* Hides an item's files, or shows them again. A file that another live post or
   product of the same person still uses stays open. Returns the files that changed. */
create or replace function app_private.hide_content_files(p_kind text, p_id uuid, p_hide boolean) returns setof uuid
language sql volatile set search_path = pg_catalog, public, app_private as $$
  update public.media_objects m set hidden_at = case when p_hide then now() end
  from app_private.content_files(p_kind, p_id) f
  where m.id = f.id and f.hidden is distinct from p_hide and (not p_hide or not (
    exists (select 1 from public.feed_posts p where p.author_user_id = f.author and p.id <> p_id and p.status in ('PUBLISHED','CORRECTED') and to_jsonb(p)::text like '%' || f.id || '%')
    or exists (select 1 from public.vendor_products v join public.agent_profiles a on a.id = v.vendor_profile_id where a.user_id = f.author and v.id <> p_id and v.status = 'PUBLISHED' and to_jsonb(v)::text like '%' || f.id || '%')))
  returning m.id;
$$;
revoke all on function app_private.content_files(text, uuid), app_private.hide_content_files(text, uuid, boolean) from public;
