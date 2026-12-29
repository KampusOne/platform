-- Campus news that Noah found and wrote in his own words. Each story waits here until the owner posts or skips it.
create table if not exists app_private.news_stories (
  id uuid primary key default gen_random_uuid(),
  source_url text not null unique check (char_length(source_url) <= 1500),
  source text not null default '' check (char_length(source) <= 120),
  source_title text not null default '' check (char_length(source_title) <= 300),
  happened_at timestamptz,
  headline text not null check (char_length(headline) between 3 and 180),
  body text not null check (char_length(body) between 3 and 3000),
  topic text not null default 'news' check (char_length(topic) <= 40),
  reach text not null default 'SCHOOLS' check (reach in ('SCHOOLS', 'EVERYONE')),
  schools uuid[] not null default '{}',
  why text not null default '' check (char_length(why) <= 300),
  weight smallint not null default 3 check (weight between 1 and 5),
  picture jsonb not null default '{}'::jsonb,
  image_url text check (char_length(image_url) <= 500),
  trend boolean not null default false,
  state text not null default 'READY' check (state in ('READY', 'POSTED', 'SKIPPED', 'EXPIRED')),
  post_ids uuid[] not null default '{}',
  found_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.users(id) on delete set null
);
create index if not exists news_stories_state on app_private.news_stories(state, found_at desc);

-- One real photo for each school, such as its main gate, with the name of the photographer and the licence.
create table if not exists app_private.school_photos (
  school_id uuid primary key references public.universities(id) on delete cascade,
  image_url text check (char_length(image_url) <= 1000),
  credit text not null default '' check (char_length(credit) <= 300),
  page_url text check (char_length(page_url) <= 1000),
  chosen_by uuid references public.users(id) on delete set null,
  checked_at timestamptz not null default now()
);

alter table app_private.noah_settings add column if not exists news jsonb not null default '{}'::jsonb;
alter table app_private.noah_settings add column if not exists news_state jsonb not null default '{}'::jsonb;

-- The newsletter can carry a picture, and one story for every school is one post that everyone sees.
create or replace function app_private.publish_newsletter(actor uuid, publisher uuid, scope_id uuid, req uuid, digest text, items jsonb)
returns uuid[] language plpgsql set search_path = pg_catalog, public, app_private as $function$
declare
  old_batch app_private.newsletter_batches%rowtype;
  entry jsonb;
  campus uuid;
  home uuid;
  source_id_here uuid;
  posted uuid;
  audience_here jsonb;
  result_ids uuid[] := '{}';
begin
  perform pg_advisory_xact_lock(hashtextextended(actor::text || req::text, 0));
  select * into old_batch from app_private.newsletter_batches where actor_id = actor and request_id = req;
  if found then
    if old_batch.payload_hash <> digest or old_batch.publisher_id <> publisher then return null; end if;
    return old_batch.published_ids;
  end if;
  if jsonb_array_length(items) not between 1 and 20 then raise exception 'Invalid batch'; end if;
  for entry in select value from jsonb_array_elements(items) loop
    audience_here := '{"studentPost":true,"newsletter":true,"visibility":"CAMPUS"}'::jsonb;
    if coalesce((entry->>'everyone')::boolean, false) then
      -- One post for all schools needs a publisher that may write to all of them, and staff without a school limit.
      select coalesce(m.institution_id, p.university_id) into home from app_private.managed_publishers m join public.profiles p on p.user_id = m.user_id and p.deleted_at is null
        where m.user_id = publisher and m.active and m.all_universities limit 1;
      if home is null or scope_id is not null then raise exception 'Invalid newsletter scope'; end if;
      entry := jsonb_set(entry, '{campuses}', jsonb_build_array(home));
      audience_here := '{"studentPost":true,"newsletter":true,"visibility":"PUBLIC"}'::jsonb;
    end if;
    if entry ? 'image' then
      if char_length(entry->>'image') > 500 or entry->>'image' !~ '^https://[^\s"<>]+$' then raise exception 'Invalid newsletter picture'; end if;
      audience_here := audience_here || jsonb_build_object('media', jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('url', entry->>'image', 'type', 'image/jpeg', 'width', (entry->>'imageWidth')::int, 'height', (entry->>'imageHeight')::int))), 'mediaType', 'image/jpeg');
    end if;
    for campus in select distinct value::uuid from jsonb_array_elements_text(entry->'campuses') loop
      if (scope_id is not null and campus <> scope_id) or not exists (
        select 1 from app_private.managed_publishers m
        join public.users u on u.id = m.user_id and u.status = 'ACTIVE' and u.deleted_at is null
        join public.profiles p on p.user_id = u.id and p.deleted_at is null
        join public.universities i on i.id = campus and i.deleted_at is null
        where m.user_id = publisher and m.active and (m.all_universities or m.institution_id = campus)
      ) then raise exception 'Invalid newsletter scope'; end if;
      insert into public.content_sources(university_id, name, owner_user_id)
        values (campus, 'student:' || publisher::text, publisher)
        on conflict (university_id, name) do update set owner_user_id = excluded.owner_user_id
        returning id into source_id_here;
      insert into public.feed_posts(university_id, source_id, author_user_id, category, title, summary, body, image_url, audience, status, published_at)
        values (campus, source_id_here, publisher, 'UPDATE', left(entry->>'title', 180), left(entry->>'body', 500),
          entry->>'body', entry->>'image', audience_here, 'PUBLISHED', now())
        returning id into posted;
      result_ids := array_append(result_ids, posted);
      insert into app_private.audit_events(actor_user_id, university_id, action, target_type, target_id, request_id, outcome, metadata)
        values (actor, campus, 'newsletter.publish', 'feed_post', posted::text, req::text, 'succeeded', jsonb_build_object('publisher', publisher));
    end loop;
  end loop;
  insert into app_private.newsletter_batches(actor_id, request_id, publisher_id, payload_hash, published_ids)
    values (actor, req, publisher, digest, result_ids);
  return result_ids;
end $function$;

-- Noah says when stories are ready, on the dashboard and in Slack.
alter table app_private.noah_alerts drop constraint if exists noah_alerts_kind_check;
alter table app_private.noah_alerts add constraint noah_alerts_kind_check check (kind in ('PAYMENT', 'SUBSCRIPTION', 'SIGNUP', 'REPORT', 'CONTENT', 'APPLICATION', 'SUPPORT', 'PAYOUT', 'SYSTEM', 'DIGEST', 'STAFF', 'SECURITY', 'NEWS'));
update app_private.noah_settings set slack_alerts = array_append(slack_alerts, 'NEWS') where not ('NEWS' = any(slack_alerts));
