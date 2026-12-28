-- One review record for every kind of public content, and one place that takes
-- content down or puts it back. The uploader is always told why.
alter table app_private.campus_events add column if not exists removed_at timestamptz;

create table if not exists app_private.content_reviews (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('POST','COMMENT','PRODUCT','STORE','MATERIAL','TUTORIAL','STORY','EVENT','PRODUCT_REVIEW','PROFILE')),
  content_id uuid not null,
  institution_id uuid references public.universities(id),
  author_id uuid references public.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 200),
  excerpt text not null default '' check (char_length(excerpt) <= 600),
  label text not null check (label in ('THREAT','HARASSMENT','PROFANITY','SEXUAL','SCAM','HATE','RECRUITMENT','REPORTED','RULES')),
  severity smallint not null default 2 check (severity between 1 and 3),
  reason text not null check (char_length(btrim(reason)) between 3 and 600),
  source text not null check (source in ('WORDS','AI','REPORT','STAFF')),
  state text not null default 'OPEN' check (state in ('OPEN','KEPT','REMOVED','RESTORED')),
  previous jsonb,
  note text check (char_length(note) <= 600),
  decided_by uuid references public.users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, content_id)
);
create index if not exists content_reviews_queue_idx on app_private.content_reviews(state, severity desc, created_at desc);
create index if not exists content_reviews_author_idx on app_private.content_reviews(author_id, created_at desc);
create table if not exists app_private.content_scan_marks (
  kind text primary key,
  scanned_to timestamptz not null,
  updated_at timestamptz not null default now()
);

/* The live text of one item. Nothing here reads a private message. */
create or replace view app_private.public_content as
  select 'POST'::text kind, p.id, p.university_id institution_id, p.author_user_id author_id, p.title,
    concat_ws(E'\n', p.title, p.body) content, p.status, greatest(p.updated_at, p.published_at) changed_at,
    p.status in ('PUBLISHED','CORRECTED') and p.published_at <= now() visible
  from public.feed_posts p
  union all
  select 'COMMENT', c.id, c.institution_id, c.author_user_id, 'Comment', c.body, 'PUBLISHED', c.created_at, c.deleted_at is null from public.feed_comments c
  union all
  select 'PRODUCT', v.id, v.university_id, a.user_id, v.name, concat_ws(E'\n', v.name, v.description), v.status, v.updated_at, v.status = 'PUBLISHED'
  from public.vendor_products v join public.agent_profiles a on a.id = v.vendor_profile_id
  union all
  select 'STORE', s.vendor_profile_id, s.university_id, a.user_id, s.display_name, concat_ws(E'\n', s.display_name, s.description), s.status, s.updated_at, s.status = 'APPROVED'
  from public.vendor_storefronts s join public.agent_profiles a on a.id = s.vendor_profile_id
  union all
  select 'MATERIAL', r.id, r.university_id, a.user_id, r.title, concat_ws(E'\n', r.title, r.description, r.preview_text), r.status, r.updated_at, r.status = 'PUBLISHED' and r.deleted_at is null
  from public.tutorial_resources r left join public.agent_profiles a on a.id = r.tutor_profile_id
  union all
  select 'TUTORIAL', l.id, l.university_id, a.user_id, l.title, concat_ws(E'\n', l.title, l.description), l.status, l.updated_at, l.status = 'PUBLISHED' and l.deleted_at is null
  from public.tutorial_listings l left join public.agent_profiles a on a.id = l.tutor_profile_id
  union all
  select 'STORY', s.id, s.institution_id, s.author_id, 'Story', s.body, 'PUBLISHED', s.created_at, s.deleted_at is null and s.expires_at > now() from app_private.stories s
  union all
  select 'EVENT', e.id, e.institution_id, e.owner, e.title, concat_ws(E'\n', e.title, e.description, e.venue), 'PUBLISHED', e.created_at, e.removed_at is null from app_private.campus_events e
  union all
  select 'PRODUCT_REVIEW', r.id, r.university_id, r.buyer_user_id, 'Product review', coalesce(r.body, ''), r.status, r.updated_at, r.status = 'PUBLISHED' from public.product_reviews r
  union all
  select 'PROFILE', p.user_id, p.university_id, p.user_id, coalesce(p.display_name, p.username, 'Profile'), concat_ws(E'\n', p.display_name, p.username, p.biography), 'PUBLISHED', p.updated_at at time zone 'UTC', p.deleted_at is null
  from public.profiles p;

/* Flags content for a person to review. A decision already made for the same item stays. */
create or replace function app_private.flag_content(p_items jsonb) returns integer
language sql set search_path = pg_catalog, public, app_private as $$
  with incoming as (
    select distinct on (i.kind, i.id) c.kind, c.id, c.institution_id, c.author_id, left(coalesce(nullif(btrim(c.title), ''), 'Untitled'), 200) title,
      left(regexp_replace(c.content, '\s+', ' ', 'g'), 600) excerpt, i.label, i.severity, i.reason, i.source, c.changed_at
    from jsonb_to_recordset(p_items) i(kind text, id uuid, label text, severity smallint, reason text, source text)
    join app_private.public_content c on c.kind = i.kind and c.id = i.id and c.visible
    order by i.kind, i.id, i.severity desc
  ), saved as (
    insert into app_private.content_reviews as r (kind, content_id, institution_id, author_id, title, excerpt, label, severity, reason, source)
    select kind, id, institution_id, author_id, title, excerpt, label, severity, reason, source from incoming
    on conflict (kind, content_id) do update set title = excluded.title, excerpt = excluded.excerpt, label = excluded.label, severity = excluded.severity,
      reason = excluded.reason, source = excluded.source, state = 'OPEN', note = null, decided_by = null, decided_at = null, created_at = now(), updated_at = now()
      where r.state in ('KEPT', 'RESTORED') and r.excerpt is distinct from excluded.excerpt
    returning 1
  ) select count(*)::int from saved;
$$;

/* Takes one item down (REMOVE), leaves it up (KEEP) or puts it back (RESTORE).
   Returns the review, or null when the item changed, is out of scope or is not in a state that allows it. */
create or replace function app_private.decide_content(
  p_actor uuid, p_scope uuid, p_kind text, p_id uuid, p_action text, p_reason text, p_label text default 'RULES'
) returns jsonb language plpgsql set search_path = pg_catalog, public, app_private as $$
declare
  item record;
  review app_private.content_reviews%rowtype;
  before jsonb;
  version integer;
  touched integer := 0;
  noun text;
  headline text;
  detail text;
  target text;
  dedupe text;
  stamp text := extract(epoch from clock_timestamp())::bigint::text;
begin
  if p_action not in ('REMOVE','KEEP','RESTORE') or p_reason is null or char_length(btrim(p_reason)) not between 5 and 600 then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_kind || ':' || p_id::text, 0));
  select * into item from app_private.public_content c where c.kind = p_kind and c.id = p_id;
  if not found or (p_scope is not null and item.institution_id is distinct from p_scope) then return null; end if;
  select * into review from app_private.content_reviews r where r.kind = p_kind and r.content_id = p_id;
  noun := case p_kind when 'POST' then 'post' when 'COMMENT' then 'comment' when 'PRODUCT' then 'product' when 'STORE' then 'store' when 'MATERIAL' then 'study material'
    when 'TUTORIAL' then 'tutorial' when 'STORY' then 'story' when 'EVENT' then 'event' when 'PRODUCT_REVIEW' then 'review' else 'profile text' end;

  if p_action = 'KEEP' then
    if review.id is null or review.state <> 'OPEN' then return null; end if;
    if p_kind = 'POST' then
      select coalesce(f.revision, 0) into version from app_private.feed_cases f where f.post_id = p_id;
      perform app_private.feed_decide(p_actor, p_scope, p_id, 'CLEAR', coalesce(version, 0), p_reason);
    end if;
    update app_private.content_reviews set state = 'KEPT', note = p_reason, decided_by = p_actor, decided_at = now(), updated_at = now() where id = review.id returning * into review;

  elsif p_action = 'REMOVE' then
    if not item.visible then return null; end if;
    if p_kind = 'POST' then
      select f.revision into version from app_private.feed_cases f where f.post_id = p_id;
      if app_private.feed_decide(p_actor, p_scope, p_id, 'REMOVE', coalesce(version, 0), p_reason) is null then return null; end if;
      -- Say why in the notice itself, not only on the page behind it.
      update public.in_app_notifications set body = left(p_reason || ' You can ask for another look in Feed decisions.', 1000) where user_id = item.author_id and dedupe_key like 'feed-review:' || p_id || ':%' and created_at = now();
      update app_private.notification_outbox set body = left(p_reason, 400) where user_id = item.author_id and dedupe_key like 'feed-review:' || p_id || ':%' and created_at = now();
      before := jsonb_build_object('status', item.status); touched := 1;
    elsif p_kind = 'COMMENT' then
      update public.feed_comments set deleted_at = now() where id = p_id and deleted_at is null; get diagnostics touched = row_count; before := '{}';
    elsif p_kind = 'PRODUCT' then
      update public.vendor_products set status = 'REJECTED', moderation_note = p_reason, submitted_at = coalesce(submitted_at, created_at), reviewed_by_user_id = p_actor, reviewed_at = now(), updated_at = now()
        where id = p_id and status = 'PUBLISHED'; get diagnostics touched = row_count; before := jsonb_build_object('status', item.status);
    elsif p_kind = 'STORE' then
      update public.vendor_storefronts set status = 'SUSPENDED', review_note = p_reason, reviewed_by_user_id = p_actor, reviewed_at = now(), updated_at = now()
        where vendor_profile_id = p_id and status = 'APPROVED'; get diagnostics touched = row_count; before := jsonb_build_object('status', item.status);
    elsif p_kind = 'MATERIAL' then
      update public.tutorial_resources set status = 'REJECTED', review_note = p_reason, reviewed_by_user_id = p_actor, reviewed_at = now(), updated_at = now()
        where id = p_id and status = 'PUBLISHED'; get diagnostics touched = row_count; before := jsonb_build_object('status', item.status);
    elsif p_kind = 'TUTORIAL' then
      before := (select jsonb_build_object('status', status, 'review_status', review_status) from public.tutorial_listings where id = p_id);
      update public.tutorial_listings set status = 'REJECTED', review_status = 'REJECTED', review_note = p_reason, reviewed_by_user_id = p_actor, reviewed_at = now(), updated_at = now()
        where id = p_id and status = 'PUBLISHED'; get diagnostics touched = row_count;
    elsif p_kind = 'STORY' then
      update app_private.stories set deleted_at = now() where id = p_id and deleted_at is null; get diagnostics touched = row_count; before := '{}';
    elsif p_kind = 'EVENT' then
      update app_private.campus_events set removed_at = now() where id = p_id and removed_at is null; get diagnostics touched = row_count; before := '{}';
    elsif p_kind = 'PRODUCT_REVIEW' then
      update public.product_reviews set status = 'HIDDEN_BY_MODERATION', updated_at = now() where id = p_id and status = 'PUBLISHED'; get diagnostics touched = row_count; before := jsonb_build_object('status', item.status);
    else
      before := (select jsonb_build_object('biography', biography) from public.profiles where user_id = p_id);
      update public.profiles set biography = null, updated_at = now() where user_id = p_id and biography is not null; get diagnostics touched = row_count;
    end if;
    if touched = 0 then return null; end if;
    insert into app_private.content_reviews as r (kind, content_id, institution_id, author_id, title, excerpt, label, severity, reason, source, state, previous, note, decided_by, decided_at)
      values (p_kind, p_id, item.institution_id, item.author_id, left(coalesce(nullif(btrim(item.title), ''), 'Untitled'), 200), left(regexp_replace(item.content, '\s+', ' ', 'g'), 600), p_label, 2, p_reason, 'STAFF', 'REMOVED', before, p_reason, p_actor, now())
      on conflict (kind, content_id) do update set state = 'REMOVED', previous = before, note = p_reason, decided_by = p_actor, decided_at = now(), updated_at = now(),
        title = excluded.title, excerpt = excluded.excerpt
      returning * into review;
    -- A post already has its own notice with an appeal, from feed_decide.
    if p_kind <> 'POST' then
      headline := 'Your ' || noun || ' was taken down';
      detail := case when item.title is not null and p_kind in ('PRODUCT','STORE','MATERIAL','TUTORIAL','EVENT') then '“' || left(item.title, 80) || '”: ' else '' end || p_reason || ' If you think this is a mistake, reply through Help & support.';
      target := '/support';
    end if;

  else
    if review.id is null or review.state <> 'REMOVED' then return null; end if;
    before := coalesce(review.previous, '{}');
    if p_kind = 'POST' then
      select f.revision into version from app_private.feed_cases f where f.post_id = p_id;
      if app_private.feed_decide(p_actor, p_scope, p_id, 'RESTORE', coalesce(version, 0), p_reason) is null then return null; end if;
      touched := 1;
    elsif p_kind = 'COMMENT' then update public.feed_comments set deleted_at = null where id = p_id and deleted_at is not null; get diagnostics touched = row_count;
    elsif p_kind = 'PRODUCT' then update public.vendor_products set status = 'PUBLISHED', moderation_note = null, moderated_revision = listing_revision, reviewed_by_user_id = p_actor, reviewed_at = now(), updated_at = now() where id = p_id and status = 'REJECTED'; get diagnostics touched = row_count;
    elsif p_kind = 'STORE' then update public.vendor_storefronts set status = 'APPROVED', review_note = null, reviewed_by_user_id = p_actor, reviewed_at = now(), updated_at = now() where vendor_profile_id = p_id and status = 'SUSPENDED'; get diagnostics touched = row_count;
    elsif p_kind = 'MATERIAL' then update public.tutorial_resources set status = 'PUBLISHED', review_note = p_reason, reviewed_by_user_id = p_actor, reviewed_at = now(), updated_at = now() where id = p_id and status = 'REJECTED' and deleted_at is null; get diagnostics touched = row_count;
    elsif p_kind = 'TUTORIAL' then update public.tutorial_listings set status = 'PUBLISHED', review_status = coalesce(before->>'review_status', 'APPROVED'), review_note = p_reason, reviewed_by_user_id = p_actor, reviewed_at = now(), updated_at = now() where id = p_id and status = 'REJECTED' and deleted_at is null; get diagnostics touched = row_count;
    elsif p_kind = 'STORY' then update app_private.stories set deleted_at = null where id = p_id and deleted_at is not null and expires_at > now(); get diagnostics touched = row_count;
    elsif p_kind = 'EVENT' then update app_private.campus_events set removed_at = null where id = p_id and removed_at is not null; get diagnostics touched = row_count;
    elsif p_kind = 'PRODUCT_REVIEW' then update public.product_reviews set status = coalesce(before->>'status', 'PUBLISHED'), updated_at = now() where id = p_id and status = 'HIDDEN_BY_MODERATION'; get diagnostics touched = row_count;
    else update public.profiles set biography = before->>'biography', updated_at = now() where user_id = p_id and biography is null; get diagnostics touched = row_count;
    end if;
    if touched = 0 then return null; end if;
    update app_private.content_reviews set state = 'RESTORED', note = p_reason, decided_by = p_actor, decided_at = now(), updated_at = now() where id = review.id returning * into review;
    if p_kind <> 'POST' then
      headline := 'Your ' || noun || ' is back';
      detail := case when p_kind in ('PRODUCT','STORE','MATERIAL','TUTORIAL','EVENT') then '“' || left(item.title, 80) || '” is visible again.' else 'It is visible again.' end;
      target := '/notifications';
    end if;
  end if;

  insert into app_private.audit_events(actor_user_id, university_id, action, target_type, target_id, outcome, metadata)
    values (p_actor, item.institution_id, 'content.' || lower(p_action), lower(p_kind), p_id::text, 'succeeded', jsonb_build_object('reason', p_reason, 'label', review.label));
  if headline is not null and item.author_id is not null then
    dedupe := 'content-review:' || review.id || ':' || stamp;
    insert into public.in_app_notifications(user_id, institution_id, title, body, path, dedupe_key) values (item.author_id, item.institution_id, headline, left(detail, 1000), target, dedupe) on conflict do nothing;
    insert into app_private.notification_outbox(user_id, channel, subject, body, dedupe_key) values (item.author_id, 'PUSH', headline, left(detail, 400), dedupe) on conflict do nothing;
  end if;
  return jsonb_build_object('id', review.id, 'kind', review.kind, 'contentId', review.content_id, 'state', review.state, 'title', review.title, 'notified', headline is not null or p_kind = 'POST' and p_action <> 'KEEP');
end; $$;
