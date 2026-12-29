-- Mapkap can show its saved map in the app with one button. A person needs a
-- key from the dashboard to do it. Keys are stored only as hashes.
create table if not exists app_private.map_editors (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 2 and 80),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references public.users(id) on delete cascade,
  institution_ids uuid[] not null default '{}',
  can_deploy boolean not null default false,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index if not exists map_editors_owner_idx on app_private.map_editors(user_id, created_at desc);

/* Replaces what Mapkap published before for one campus with the map given here.
   Places from other sources stay, unless the same place was matched on purpose.
   Returns null when the campus changed since it was checked. */
create or replace function app_private.sync_campus_map(
  p_actor uuid, p_campus uuid, p_revision integer, p_key text, p_rows jsonb, p_boundary jsonb, p_summary jsonb
) returns jsonb language plpgsql set search_path = pg_catalog, public, app_private as $$
declare
  campus public.institution_campuses%rowtype;
  release uuid;
  outline geometry;
  removed integer := 0;
  gone integer := 0;
begin
  select * into campus from public.institution_campuses where id = p_campus and map_revision = p_revision and status = 'PUBLISHED' for update;
  if not found then return null; end if;
  insert into app_private.map_imports(institution_id, campus_id, actor_user_id, source_provider, request_key, status, diagnostics, completed_at)
    values (campus.institution_id, campus.id, p_actor, 'MAPKAP', p_key, 'COMPLETE', p_summary, now())
    on conflict (campus_id, request_key) do nothing returning id into release;
  if release is null then return jsonb_build_object('repeated', true, 'revision', campus.map_revision); end if;

  update public.campus_places p set status = 'ARCHIVED', updated_at = now()
    where p.campus_id = campus.id and p.university_id = campus.institution_id and p.source_provider = 'MAPKAP' and p.status = 'PUBLISHED'
      and not exists (select 1 from jsonb_to_recordset(p_rows) r(key text, is_place boolean) where r.is_place and r.key = p.source_feature_id);
  get diagnostics removed = row_count;
  delete from public.campus_paths p where p.campus_id = campus.id and p.institution_id = campus.institution_id and p.source_feature_id like 'mapkap:%'
      and not exists (select 1 from jsonb_to_recordset(p_rows) r(key text, kind text) where r.kind = 'path' and 'mapkap:' || r.key = p.source_feature_id);
  get diagnostics gone = row_count;
  delete from public.campus_map_features f where f.campus_id = campus.id and f.institution_id = campus.institution_id and f.source_provider = 'MAPKAP'
      and not exists (select 1 from jsonb_to_recordset(p_rows) r(key text) where r.key = f.source_feature_id);

  insert into public.campus_places(id, university_id, campus_id, name, category, description, search_aliases, latitude, longitude, geom, status, source_provider, source_feature_id, verified_at, confidence)
    select coalesce(r.place_id, gen_random_uuid()), campus.institution_id, campus.id, r.name, r.category, r.description, r.aliases,
      ST_Y(ST_PointOnSurface(s.shape)), ST_X(ST_PointOnSurface(s.shape)), s.shape, 'PUBLISHED', 'MAPKAP', r.key, case when r.verified then now() end, case when r.verified then 1 else 0.5 end
    from jsonb_to_recordset(p_rows) r(key text, is_place boolean, place_id uuid, name text, category text, description text, aliases text[], geometry jsonb, verified boolean)
    cross join lateral (select ST_SetSRID(ST_GeomFromGeoJSON(r.geometry::text), 4326) shape) s where r.is_place
    on conflict (id) do update set name = excluded.name, category = excluded.category, description = coalesce(excluded.description, campus_places.description), search_aliases = excluded.search_aliases,
      latitude = excluded.latitude, longitude = excluded.longitude, geom = excluded.geom, status = 'PUBLISHED', source_provider = 'MAPKAP', source_feature_id = excluded.source_feature_id,
      verified_at = excluded.verified_at, confidence = excluded.confidence, updated_at = now()
    where campus_places.campus_id = excluded.campus_id and campus_places.university_id = excluded.university_id;

  insert into public.campus_map_features(institution_id, campus_id, source_provider, source_feature_id, kind, geom, tags)
    select campus.institution_id, campus.id, 'MAPKAP', r.key, case r.kind when 'path' then 'PATH' when 'building' then 'BUILDING' else 'PLACE' end, ST_SetSRID(ST_GeomFromGeoJSON(r.geometry::text), 4326), r.tags
    from jsonb_to_recordset(p_rows) r(key text, kind text, geometry jsonb, tags jsonb)
    on conflict (campus_id, source_provider, source_feature_id) do update set geom = excluded.geom, tags = excluded.tags, kind = excluded.kind, verified_at = now();

  insert into public.campus_paths(institution_id, campus_id, source_feature_id, node_ids, geom, name, steps, wheelchair)
    select campus.institution_id, campus.id, 'mapkap:' || r.key, r.nodes, ST_SetSRID(ST_GeomFromGeoJSON(r.geometry::text), 4326), r.name, r.steps, r.wheelchair
    from jsonb_to_recordset(p_rows) r(key text, kind text, nodes text[], geometry jsonb, name text, steps boolean, wheelchair text) where r.kind = 'path'
    on conflict (campus_id, source_feature_id) do update set node_ids = excluded.node_ids, geom = excluded.geom, name = excluded.name, steps = excluded.steps, wheelchair = excluded.wheelchair, closed = false, verified_at = now();

  if p_boundary is not null then
    outline := ST_SetSRID(ST_GeomFromGeoJSON(p_boundary::text), 4326);
    if ST_IsValid(outline) and ST_Area(outline::geography) between 2000 and 80000000 then
      update public.institution_campuses set boundary = outline, boundary_verified_at = now(), latitude = ST_Y(ST_PointOnSurface(outline)), longitude = ST_X(ST_PointOnSurface(outline)), updated_at = now() where id = campus.id;
    end if;
  end if;
  insert into app_private.audit_events(actor_user_id, university_id, action, target_type, target_id, outcome, metadata)
    values (p_actor, campus.institution_id, 'maps.mapkap.deployed', 'campus', campus.id::text, 'succeeded', p_summary || jsonb_build_object('removedPlaces', removed, 'removedPaths', gone));
  return jsonb_build_object('repeated', false, 'removedPlaces', removed, 'removedPaths', gone, 'revision', (select map_revision from public.institution_campuses where id = campus.id));
end; $$;
