import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import type { Bindings } from "../types";
import { metres, type Coordinate } from "./campus-routing";
import { database, firstRow } from "./database";
import { AppError } from "./errors";

/**
 * One reviewed importer for Mapkap exports and plain place lists. The same call
 * previews the change and, with its stamp, publishes exactly what was previewed.
 */
const point = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const safeName = z.string().trim().min(2).max(160).refine((value) => !/[<>\u0000-\u001f]/.test(value));
const safeAlias = z.string().trim().min(1).max(80).refine((value) => !/[<>\u0000-\u001f]/.test(value));
const stableId = z.union([z.string().trim().regex(/^[A-Za-z0-9_.\/-]{1,96}$/), z.number().int().nonnegative()]).transform(String);
const ring = z.array(point).min(4).max(2048).refine((line) => line[0]?.[0] === line.at(-1)?.[0] && line[0]?.[1] === line.at(-1)?.[1]);
const polygon = z.array(ring).min(1).max(16);
const geometry = z.discriminatedUnion("type", [
  z.object({ type: z.literal("Point"), coordinates: point }),
  z.object({ type: z.literal("Polygon"), coordinates: polygon }),
  z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(polygon).min(1).max(32) }),
  z.object({ type: z.literal("LineString"), coordinates: z.array(point).min(2).max(256) }),
]);
const feature = z.object({
  type: z.literal("Feature"), id: stableId.optional(), geometry,
  properties: z.object({
    id: stableId.optional(), kind: z.enum(["landmark", "building", "path", "boundary", "place"]).optional(), name: safeName.optional(),
    category: z.string().trim().max(60).optional(), aliases: z.array(safeAlias).max(20).default([]),
    description: z.string().trim().max(1200).refine((value) => !/[<>\u0000]/.test(value)).optional(),
    height: z.number().positive().max(300).optional(), levels: z.number().int().min(1).max(80).optional(),
    pathKind: z.enum(["footway", "shortcut", "road", "steps"]).optional(),
    verification: z.object({ status: z.enum(["verified", "unverified", "osm"]), source: z.string().trim().max(240).optional() }).optional(),
    closed: z.boolean().optional(), access: z.string().max(32).optional(), wheelchair: z.string().max(32).optional(),
  }),
});
const listedPlace = z.object({
  id: stableId, name: safeName, category: z.string().optional(), description: z.string().optional(), aliases: z.array(safeAlias).max(20).optional(),
  latitude: z.number().optional(), longitude: z.number().optional(), lng: z.number().optional(), lat: z.number().optional(),
});
const categories: Record<string, string> = {
  academic: "ACADEMIC", faculty: "ACADEMIC", department: "ACADEMIC", lecture_hall: "ACADEMIC", laboratory: "ACADEMIC", library: "ACADEMIC",
  hostel: "HOSTEL", food: "FOOD", gate: "TRANSPORT", shuttle_park: "TRANSPORT", transport: "TRANSPORT", parking: "TRANSPORT",
  sports: "SPORT", sport: "SPORT", health: "HEALTH", medical: "HEALTH",
};
type Geometry = z.infer<typeof geometry>;
export type DatasetRow = {
  key: string; kind: string; name: string | null; description: string | null; aliases: string[]; verified: boolean; category: string;
  geometry: Geometry; skipped: string | null; steps: boolean; wheelchair: string; tags: Record<string, unknown>; nodes: string[];
};
type ExistingPath = { node_ids: string[]; geometry: { coordinates: Coordinate[] }; closed?: boolean; access?: string };

function invalid(message: string): never {
  throw new AppError(422, "BAD_REQUEST", message);
}

export function parseCampusDataset(value: unknown): DatasetRow[] {
  const collection = z.object({ type: z.literal("FeatureCollection"), features: z.array(z.unknown()).min(1).max(1000) }).safeParse(value);
  const features: unknown[] = collection.success ? collection.data.features : (() => {
    const list = z.array(listedPlace).min(1).max(1000), parsed = z.union([list, z.object({ places: list })]).safeParse(value);
    if (!parsed.success) return invalid("Choose a Mapkap GeoJSON export or a JSON list of 1 to 1,000 places with stable IDs.");
    return (Array.isArray(parsed.data) ? parsed.data : parsed.data.places).map((place) => ({
      type: "Feature", geometry: { type: "Point", coordinates: [place.longitude ?? place.lng, place.latitude ?? place.lat] }, properties: place,
    }));
  })();
  const ids = new Set<string>(), names = new Set<string>();
  let paths = 0, vertices = 0;
  return features.map((entry, index) => {
    const parsed = feature.safeParse(entry);
    if (!parsed.success) return invalid(`Feature ${index + 1} needs a valid ${parsed.error.issues[0]?.path.join(".") || "geometry"}.`);
    const { properties, geometry: shape, id } = parsed.data, key = properties.id ?? id;
    if (!key || ids.has(key)) return invalid(`Feature ${index + 1} needs a unique stable ID.`);
    ids.add(key);
    const kind = properties.kind ?? (shape.type === "LineString" ? "path" : shape.type === "Point" ? "landmark" : "building");
    const verified = properties.verification?.status === "verified" && !!properties.verification.source;
    let skipped: string | null = null;
    if (kind === "boundary") skipped = "Use the separate campus boundary review.";
    else if (kind === "path") {
      if (shape.type !== "LineString") return invalid(`Path ${key} needs a LineString.`);
      if (++paths > 100) return invalid("Import up to 100 paths at once.");
      if (!verified || !properties.pathKind || properties.pathKind === "road" || properties.closed || (properties.access && !["yes", "public", "permissive"].includes(properties.access)))
        skipped = "Only open, sourced and verified pedestrian paths can be added.";
      const length = shape.coordinates.slice(1).reduce((sum, next, at) => sum + metres(shape.coordinates[at]!, next), 0);
      if (length < 1 || length > 1500) skipped = "Check this path length before importing.";
    } else {
      if (shape.type === "LineString") return invalid(`Place ${key} must be a point or a footprint.`);
      if (!properties.name) skipped = "Name this place in Studio first.";
      else {
        if (names.has(properties.name.toLowerCase())) return invalid(`Duplicate place name at feature ${index + 1}. Add distinguishing names in Studio.`);
        names.add(properties.name.toLowerCase());
      }
    }
    vertices += shape.type === "Point" ? 1 : shape.type === "LineString" ? shape.coordinates.length : shape.type === "Polygon" ? shape.coordinates.flat().length : shape.coordinates.flat(2).length;
    if (vertices > 40000) return invalid("Import at most 40,000 vertices at once.");
    const category = properties.category?.toLowerCase() ?? "";
    return {
      key, kind, name: properties.name ?? null, description: properties.description ?? null, aliases: [...new Set(properties.aliases)], verified,
      category: Object.hasOwn(categories, category) ? categories[category]! : "SERVICE", geometry: shape, skipped,
      steps: properties.pathKind === "steps", wheelchair: properties.wheelchair === "yes" ? "yes" : "no",
      tags: {
        name: properties.name,
        ...(kind === "building" ? { building: "yes", height: properties.height, "building:levels": properties.levels } : {}),
        ...(kind === "path" ? { highway: properties.pathKind === "steps" ? "steps" : "footway", pathKind: properties.pathKind } : {}),
        verified,
      },
      nodes: [],
    };
  });
}

/** A new path joins the walking graph only where both ends meet one existing junction. */
export function attachWalks(rows: DatasetRow[], existing: ExistingPath[]) {
  const junctions = new Map<string, Coordinate>();
  for (const path of existing) {
    if (path.closed || !["yes", "public", "permissive"].includes(path.access ?? "yes")) continue;
    path.node_ids.forEach((node, index) => {
      const at = path.geometry.coordinates[index];
      if (at && node) junctions.set(node, at);
    });
  }
  function junction(at: Coordinate) {
    let found: { id: string; point: Coordinate } | null = null;
    for (const [id, candidate] of junctions) {
      if (Math.abs(candidate[1] - at[1]) > 0.00002 || metres(at, candidate) > 1.5) continue;
      if (found) return null;
      found = { id, point: candidate };
    }
    return found;
  }
  for (const row of rows) {
    if (row.skipped || row.kind !== "path" || row.geometry.type !== "LineString") continue;
    const line = row.geometry.coordinates, start = junction(line[0]!), end = junction(line.at(-1)!);
    if (!start || !end || start.id === end.id) {
      row.skipped = "Snap both ends to different, unambiguous mapped junctions in Studio.";
      continue;
    }
    line[0] = start.point;
    line[line.length - 1] = end.point;
    row.nodes = line.map((_, index) => (index === 0 ? start.id : index === line.length - 1 ? end.id : `mk/${row.key}/${index}`));
  }
}

export const datasetInput = z
  .object({ dataset: z.unknown(), publish: z.object({ stamp: z.string().regex(/^[a-f0-9]{64}$/), reviewed: z.literal(true) }).strict().optional() })
  .strict();
const conflict = () => new AppError(409, "CONFLICT", "The campus or file has changed. Preview the file again before publishing.");
type Campus = { id: string; institution_id: string; name: string; status: string; map_revision: number };

export async function importCampusDataset(env: Bindings, campus: Campus, actor: string, requestId: string, request: z.infer<typeof datasetInput>) {
  const db = database(env), school = campus.institution_id, campusId = campus.id;
  if (campus.status !== "PUBLISHED") throw new AppError(422, "BAD_REQUEST", "Publish the campus and set its boundary or centre before adding a map.");
  if (request.publish) {
    const done = firstRow(await db.execute<{ diagnostics: Record<string, unknown> }>(sql`
      select diagnostics from app_private.map_imports where institution_id=${school}::uuid and campus_id=${campusId}::uuid
      and actor_user_id=${actor}::uuid and source_provider='MAPKAP' and request_key=${"mapkap:" + request.publish.stamp} and status='COMPLETE'`));
    if (done) return { published: true, ...done.diagnostics };
  }
  const parsed = parseCampusDataset(request.dataset);
  if (parsed.some((row) => !row.skipped && row.kind === "path")) {
    const existing = await db.execute<ExistingPath>(sql`select node_ids,ST_AsGeoJSON(geom)::jsonb geometry
      from public.campus_paths where institution_id=${school}::uuid and campus_id=${campusId}::uuid and not closed
      and access in ('yes','public','permissive') and source_feature_id not like 'mapkap:%' order by source_feature_id limit 5000`);
    attachWalks(parsed, existing.rows);
  }
  const checks = await db.execute<{ key: string; place_id: string | null; existing_path: boolean; existing_feature: string | null; reason: string | null }>(sql`
    with sources as (
      select v.*,ST_SetSRID(ST_GeomFromGeoJSON(v.geometry::text),4326) shape
      from jsonb_to_recordset(${JSON.stringify(parsed.filter((row) => !row.skipped))}::jsonb) v(key text,geometry jsonb,name text,kind text)
    )
    select s.key,p.id place_id,w.id is not null existing_path,f.kind existing_feature,
      case
        when not ST_IsValid(shape) or ST_IsEmpty(shape) or not ST_IsSimple(shape) then 'Check the shape in Studio.'
        when c.boundary is not null and not ST_Covers(c.boundary,shape) then 'Outside the campus boundary.'
        when c.boundary is null and (c.latitude is null or c.longitude is null or
          ST_MaxDistance(ST_Transform(shape,3857),ST_Transform(ST_SetSRID(ST_MakePoint(c.longitude,c.latitude),4326),3857))>1200)
          then 'Outside the campus centre review area.'
        when f.id is not null and ((f.kind='PATH')<>(s.kind='path')) then 'An existing feature has another type.'
        when p.status is not null and p.status<>'PUBLISHED' then 'Previously archived or unpublished.'
        when s.kind<>'path' and exists(
          select 1 from public.campus_places x where x.campus_id=c.id and x.university_id=c.institution_id and x.id is distinct from p.id
            and (lower(x.name)=lower(s.name) or exists(select 1 from unnest(x.search_aliases) a where lower(a)=lower(s.name)))
        ) then 'Name already in the directory. Existing campus record preserved.'
      end reason
    from sources s join public.institution_campuses c on c.id=${campusId}::uuid and c.institution_id=${school}::uuid and c.map_revision=${campus.map_revision}
    left join public.campus_places p on p.campus_id=c.id and p.university_id=c.institution_id and p.source_provider='MAPKAP' and p.source_feature_id=s.key
    left join public.campus_map_features f on f.campus_id=c.id and f.institution_id=c.institution_id and f.source_provider='MAPKAP' and f.source_feature_id=s.key
    left join public.campus_paths w on w.campus_id=c.id and w.institution_id=c.institution_id and w.source_feature_id='mapkap:'||s.key`);
  const byKey = new Map(checks.rows.map((row) => [row.key, row]));
  const rows = parsed.map((row) => {
    const check = byKey.get(row.key);
    if (!row.skipped && !check) throw conflict();
    return { ...row, skipped: row.skipped ?? check?.reason ?? null, place_id: check?.place_id ?? null, update: !!(check?.place_id || check?.existing_path) };
  });
  const eligible = rows.filter((row) => !row.skipped);
  const totals = firstRow(await db.execute<{ places: number; paths: number }>(sql`
    select (select count(*)::int from public.campus_places where campus_id=${campusId}::uuid and university_id=${school}::uuid) places,
           (select count(*)::int from public.campus_paths where campus_id=${campusId}::uuid and institution_id=${school}::uuid and not closed) paths`));
  if (!totals) throw conflict();
  if (totals.places + eligible.filter((row) => row.kind !== "path" && !row.update).length > 2000 || totals.paths + eligible.filter((row) => row.kind === "path" && !row.update).length > 5000)
    throw new AppError(422, "BAD_REQUEST", "This import exceeds the map limit of 2,000 directory entries or 5,000 open paths. Review the campus inventory first.");
  const paths = eligible.filter((row) => row.kind === "path").length;
  const summary = { paths, places: eligible.length - paths, skipped: rows.length - eligible.length, updated: eligible.filter((row) => row.update).length };
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([actor, school, campusId, campus.map_revision, rows])));
  const stamp = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (!request.publish)
    return {
      published: false, stamp, ...summary, campus: campus.name, revision: campus.map_revision,
      rows: rows.map(({ name, key, kind, skipped, update, verified, geometry: shape }) => ({ name, key, kind, skipped, update, verified, geometry: shape })),
    };
  if (request.publish.stamp !== stamp) throw conflict();
  if (!eligible.length) throw new AppError(422, "BAD_REQUEST", "This file has no eligible changes.");
  const release = firstRow(await db.execute(sql`
    with campus as (
      select id,institution_id from public.institution_campuses
      where id=${campusId}::uuid and institution_id=${school}::uuid and map_revision=${campus.map_revision} and status='PUBLISHED' for update
    ), release as (
      insert into app_private.map_imports(institution_id,campus_id,actor_user_id,source_provider,request_key,status,diagnostics,completed_at)
      select institution_id,id,${actor}::uuid,'MAPKAP',${"mapkap:" + stamp},'COMPLETE',${JSON.stringify(summary)}::jsonb,now() from campus
      on conflict(campus_id,request_key)do nothing returning id,institution_id,campus_id
    ), data as (
      select r.campus_id,r.institution_id,v.*,ST_SetSRID(ST_GeomFromGeoJSON(v.geometry::text),4326) shape
      from release r cross join jsonb_to_recordset(${JSON.stringify(eligible)}::jsonb)
      v(key text,name text,kind text,category text,description text,aliases text[],geometry jsonb,verified boolean,steps boolean,wheelchair text,nodes text[],tags jsonb,place_id uuid)
    ), places as (
      insert into public.campus_places(id,university_id,campus_id,name,category,description,search_aliases,latitude,longitude,geom,status,source_provider,source_feature_id,verified_at,confidence)
      select coalesce(place_id,gen_random_uuid()),institution_id,campus_id,name,category,description,aliases,
        ST_Y(ST_PointOnSurface(shape)),ST_X(ST_PointOnSurface(shape)),shape,'PUBLISHED','MAPKAP',key,case when verified then now() end,case when verified then 1 else .5 end
        from data where kind<>'path'
      on conflict(id)do update set name=excluded.name,category=excluded.category,description=excluded.description,search_aliases=excluded.search_aliases,
        latitude=excluded.latitude,longitude=excluded.longitude,geom=excluded.geom,verified_at=excluded.verified_at,confidence=excluded.confidence,updated_at=now()
      where campus_places.campus_id=excluded.campus_id and campus_places.university_id=excluded.university_id
        and campus_places.source_provider='MAPKAP' and campus_places.source_feature_id=excluded.source_feature_id
    ), shapes as (
      insert into public.campus_map_features(institution_id,campus_id,source_provider,source_feature_id,kind,geom,tags)
      select institution_id,campus_id,'MAPKAP',key,case kind when 'path' then 'PATH' when 'building' then 'BUILDING' else 'PLACE' end,shape,tags from data
      on conflict(campus_id,source_provider,source_feature_id)do update set geom=excluded.geom,tags=excluded.tags,kind=excluded.kind,verified_at=now()
    ), paths as (
      insert into public.campus_paths(institution_id,campus_id,source_feature_id,node_ids,geom,name,steps,wheelchair)
      select institution_id,campus_id,'mapkap:'||key,nodes,shape,name,steps,wheelchair from data where kind='path'
      on conflict(campus_id,source_feature_id)do update set node_ids=excluded.node_ids,geom=excluded.geom,
        name=excluded.name,steps=excluded.steps,wheelchair=excluded.wheelchair,verified_at=now()
    ), audit as (
      insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,request_id,outcome,metadata)
      select ${actor}::uuid,institution_id,'maps.dataset.published','campus',campus_id::text,${requestId},'succeeded',${JSON.stringify(summary)}::jsonb from release
    ) select id from release`));
  if (!release) throw conflict();
  return { published: true, ...summary };
}
