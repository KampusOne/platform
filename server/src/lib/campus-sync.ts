import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import type { Bindings } from "../types";
import { metres, type Coordinate } from "./campus-routing";
import { database, firstRow } from "./database";
import { AppError } from "./errors";

/** Mapkap is where the team draws. This turns its whole map for one campus into what the app shows. */
const point = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const ring = z.array(point).min(4).max(4000);
const polygon = z.array(ring).min(1).max(30);
const geometry = z.discriminatedUnion("type", [
  z.object({ type: z.literal("Point"), coordinates: point }), z.object({ type: z.literal("LineString"), coordinates: z.array(point).min(2).max(1500) }),
  z.object({ type: z.literal("Polygon"), coordinates: polygon }), z.object({ type: z.literal("MultiPolygon"), coordinates: z.array(polygon).min(1).max(40) }),
]);
const words = (maximum: number) => z.string().transform((value) => value.replace(/[<>\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, maximum));
const feature = z.object({
  type: z.literal("Feature"), geometry,
  properties: z.object({
    id: z.string().regex(/^[A-Za-z0-9_.\-]{1,96}$/), kind: z.enum(["landmark", "building", "path", "boundary"]).optional(), name: words(160).optional(), aliases: z.array(words(80)).max(30).default([]),
    category: z.string().max(60).optional(), description: words(1200).optional(), height: z.number().positive().max(300).optional(), levels: z.number().min(1).max(80).optional(),
    pathKind: z.enum(["footway", "shortcut", "road", "steps"]).optional(), osmRef: z.string().max(80).optional(), closed: z.boolean().optional(), access: z.string().max(32).optional(), wheelchair: z.string().max(32).optional(),
    verification: z.object({ status: z.enum(["verified", "unverified", "osm"]), source: z.string().max(600).optional() }).optional(),
  }),
});
export const syncInput = z.object({ mode: z.literal("changes").optional(), dataset: z.object({ type: z.literal("FeatureCollection"), features: z.array(z.unknown()).max(4000) }), publish: z.object({ stamp: z.string().regex(/^[a-f0-9]{64}$/) }).strict().optional() }).strict();
const categories: Record<string, string> = { faculty: "ACADEMIC", department: "ACADEMIC", lecture_hall: "ACADEMIC", laboratory: "ACADEMIC", library: "ACADEMIC", hostel: "HOSTEL", food: "FOOD", gate: "TRANSPORT", shuttle_park: "TRANSPORT", parking: "TRANSPORT", sports: "SPORT", medical: "HEALTH" };

type Shape = z.infer<typeof geometry>;
export type SyncRow = {
  key: string; kind: "place" | "building" | "path"; is_place: boolean; place_id: string | null; name: string | null; category: string; description: string | null; aliases: string[]; verified: boolean;
  geometry: Shape; steps: boolean; wheelchair: string; nodes: string[]; tags: Record<string, unknown>; osmRef: string | null;
};
/** `fix` tells Mapkap which button to offer: mark it checked, or open it. */
type Left = { key: string; name: string; why: string; fix?: "verify" };
type ExistingPath = { node_ids: string[]; geometry: { coordinates: Coordinate[] } };

export function readMapkap(features: unknown[]): { rows: SyncRow[]; boundary: Shape | null; left: Left[] } {
  const rows: SyncRow[] = [], left: Left[] = [], keys = new Set<string>(), names = new Map<string, number>();
  let boundary: Shape | null = null, vertices = 0;
  features.forEach((entry, index) => {
    const parsed = feature.safeParse(entry);
    if (!parsed.success) { left.push({ key: "item-" + (index + 1), name: "Item " + (index + 1), why: "Its shape or details are not complete." }); return; }
    const { properties: p, geometry: shape } = parsed.data, kind = p.kind ?? (shape.type === "LineString" ? "path" : shape.type === "Point" ? "landmark" : "building"), label = p.name || (kind === "path" ? "Path" : kind === "building" ? "Building" : "Place");
    const skip = (why: string) => { left.push({ key: p.id, name: label, why }); };
    if (keys.has(p.id)) return skip("Two items share one ID.");
    keys.add(p.id);
    // Positions read from Google's map may not be republished, so they wait for a real one.
    if (/google maps screenshot/i.test(p.verification?.source ?? "")) return skip("Its position came from a Google Maps screenshot. Move it to its real position first.");
    if (kind === "boundary") { if (shape.type === "Polygon" || shape.type === "MultiPolygon") boundary = shape; else skip("A campus outline must be a closed shape."); return; }
    if (kind === "path") {
      if (shape.type !== "LineString") return skip("A path must be a line.");
      if (p.closed || (p.access && !["yes", "public", "permissive"].includes(p.access))) return skip("The path is marked closed or private.");
      const length = shape.coordinates.slice(1).reduce((sum, next, at) => sum + metres(shape.coordinates[at]!, next), 0);
      if (length < 1 || length > 6000) return skip("Check the length of this path.");
    } else if (shape.type === "LineString") return skip("A place must be a point or a shape.");
    if (kind === "landmark" && !p.name) return skip("Give this place a name.");
    vertices += JSON.stringify(shape.coordinates).split("[").length;
    if (vertices > 60_000) return skip("This map is very large. Simplify some shapes, then deploy again.");
    let name = p.name && p.name.length > 1 ? p.name : null;
    if (name && kind !== "path") { const seen = (names.get(name.toLowerCase()) ?? 0) + 1; names.set(name.toLowerCase(), seen); if (seen > 1) name = (name + " " + seen).slice(0, 160); }
    const verified = p.verification?.status === "verified";
    rows.push({
      key: p.id, kind: kind === "landmark" ? "place" : kind, is_place: kind !== "path" && Boolean(name), place_id: null, name, category: categories[p.category ?? ""] ?? "SERVICE", description: p.description || null,
      aliases: [...new Set(p.aliases.filter((alias) => alias.length > 1))].slice(0, 20), verified, geometry: shape, steps: p.pathKind === "steps", wheelchair: p.wheelchair === "yes" ? "yes" : "no", nodes: [], osmRef: p.osmRef ?? null,
      tags: { ...(name ? { name } : {}), verified, ...(p.category ? { category: p.category } : {}), ...(kind === "building" ? { building: "yes", ...(p.height ? { height: p.height } : {}), ...(p.levels ? { "building:levels": p.levels } : {}) } : {}),
        ...(kind === "path" ? { highway: p.pathKind === "steps" ? "steps" : p.pathKind === "road" ? "service" : "footway", pathKind: p.pathKind ?? "footway" } : {}) },
    });
  });
  return { rows, boundary, left };
}

const cell = (at: Coordinate) => Math.floor(at[0] / 0.0002) + ":" + Math.floor(at[1] / 0.0002);
/** Joins drawn paths to the campus network, so directions can use them. A path that touches nothing is still shown. */
export function connectPaths(rows: SyncRow[], existing: ExistingPath[]) {
  const grid = new Map<string, { id: string; at: Coordinate }[]>();
  const add = (id: string, at: Coordinate) => { const key = cell(at), list = grid.get(key); if (list) list.push({ id, at }); else grid.set(key, [{ id, at }]); };
  const near = (at: Coordinate, reach: number) => {
    let best: { id: string; at: Coordinate; far: number } | null = null;
    const x = Math.floor(at[0] / 0.0002), y = Math.floor(at[1] / 0.0002), span = Math.ceil(reach / 22);
    for (let dx = -span; dx <= span; dx++) for (let dy = -span; dy <= span; dy++) for (const node of grid.get(x + dx + ":" + (y + dy)) ?? []) { const far = metres(at, node.at); if (far <= reach && (!best || far < best.far)) best = { ...node, far }; }
    return best as { id: string; at: Coordinate; far: number } | null;
  };
  for (const path of existing) path.node_ids.forEach((node, index) => { const at = path.geometry.coordinates[index]; if (node && at) add(node, at); });
  const paths = rows.filter((row): row is SyncRow & { geometry: { type: "LineString"; coordinates: Coordinate[] } } => row.kind === "path" && row.geometry.type === "LineString");
  let joined = 0;
  for (const row of paths) {
    const line: Coordinate[] = [], nodes: string[] = [];
    row.geometry.coordinates.forEach((at, index) => {
      const same = near(at, 2.5), id = same?.id ?? "mk/" + row.key + "/" + index;
      if (nodes.at(-1) === id) return;
      nodes.push(id); line.push(same?.at ?? at);
    });
    if (nodes.length < 2) { row.nodes = row.geometry.coordinates.map((_, index) => "mk/" + row.key + "/" + index); continue; }
    // An end drawn just short of a road is carried to it.
    const reach = (at: Coordinate, id: string) => (id.startsWith("mk/" + row.key) ? near(at, 18) : null);
    const first = reach(line[0]!, nodes[0]!), last = reach(line.at(-1)!, nodes.at(-1)!);
    if (first && !nodes.includes(first.id)) { nodes.unshift(first.id); line.unshift(first.at); }
    if (last && !nodes.includes(last.id)) { nodes.push(last.id); line.push(last.at); }
    line.forEach((at, index) => { if (nodes[index]!.startsWith("mk/" + row.key)) add(nodes[index]!, at); });
    if (nodes.some((id) => !id.startsWith("mk/" + row.key))) joined++;
    row.geometry.coordinates = line; row.nodes = nodes;
  }
  return { paths: paths.length, joined };
}

export type SyncCampus = { id: string; institution_id: string; name: string; status: string; map_revision: number };
const moved = () => new AppError(409, "CONFLICT", "This campus changed while you were working. Check again, then deploy.");

/** Without a stamp it only checks. With the stamp from that check it publishes exactly what was checked. */
export async function syncCampus(env: Bindings, campus: SyncCampus, actor: string, request: z.infer<typeof syncInput>, editor?: string) {
  if (campus.status !== "PUBLISHED") throw new AppError(422, "BAD_REQUEST", "Turn this campus on in the dashboard first.");
  const db = database(env), { rows, boundary, left } = readMapkap(request.dataset.features);
  const merge = request.mode === "changes";
  if (merge && (boundary || left.length || !rows.length)) throw new AppError(422, "BAD_REQUEST", "Review these edits in Deploy live before publishing.");
  const changing = rows.filter(row => row.kind === "path").map(row => "mapkap:" + row.key);
  const [existing, places] = await Promise.all([
    rows.some((row) => row.kind === "path") ? db.execute<ExistingPath>(sql`select node_ids,ST_AsGeoJSON(geom)::jsonb geometry from public.campus_paths where campus_id=${campus.id}::uuid and institution_id=${campus.institution_id}::uuid and not closed and (source_feature_id not like 'mapkap:%' or (${merge} and not exists(select from jsonb_array_elements_text(${JSON.stringify(changing)}::jsonb) as edits(key) where edits.key=source_feature_id))) order by id limit 6000`).then((result) => result.rows) : [],
    db.execute<{ id: string; name: string; status: string; source_provider: string; source_feature_id: string | null; verified: boolean; aliases: string[] }>(sql`select id,name,status,source_provider,source_feature_id,verified_at is not null verified,search_aliases aliases from public.campus_places where campus_id=${campus.id}::uuid and university_id=${campus.institution_id}::uuid limit 5000`).then((result) => result.rows),
  ]);
  const network = connectPaths(rows, existing), used = new Set<string>(), plain = (value: string) => value.normalize("NFKC").toLowerCase().trim();
  const byKey = new Map(places.filter((place) => place.source_provider === "MAPKAP").map((place) => [place.source_feature_id, place])), byRef = new Map(places.map((place) => [place.source_provider === "OSM" ? place.source_feature_id : null, place]));
  const byName = new Map(places.map((place) => [plain(place.name), place])), byAlias = new Map(places.flatMap((place) => place.aliases.map((alias) => [plain(alias), place] as const)));
  let added = 0, updated = 0;
  const ready = rows.filter((row) => {
    if (!row.is_place || !row.name) return true;
    const named = byName.get(plain(row.name)), match = byKey.get(row.key) ?? named ?? (row.osmRef ? byRef.get(row.osmRef) : undefined) ?? byAlias.get(plain(row.name));
    if (merge && match && (match.status !== "PUBLISHED" || match.source_provider !== "MAPKAP" || match.source_feature_id !== row.key || (match.verified && !row.verified))) {
      left.push({ key: row.key, name: row.name, why: "Review the existing place and its position in Deploy live." });
      return false;
    }
    if (match && used.has(match.id)) { left.push({ key: row.key, name: row.name, why: "It matches a place that another item already updates." }); return false; }
    if (match && named && named.id !== match.id) { left.push({ key: row.key, name: row.name, why: "Another place on this campus already uses this name." }); return false; }
    if (match && match.source_provider !== "MAPKAP") {
      if (match.status === "ARCHIVED") { left.push({ key: row.key, name: row.name, why: "Staff removed this place from the app. Put it back in the dashboard first." }); return false; }
      if (match.verified && !row.verified) { left.push({ key: row.key, name: row.name, why: "The app already has a checked position for it. Mark yours verified to replace it.", fix: "verify" }); return false; }
    }
    if (match) { used.add(match.id); row.place_id = match.id; updated++; } else added++;
    return true;
  });
  const summary = { added, updated, paths: network.paths, joined: network.joined, buildings: ready.filter((row) => row.kind === "building").length, boundary: Boolean(boundary), left: left.length };
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([campus.id, campus.map_revision, ready, boundary, merge])));
  const stamp = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const kept = new Set(ready.filter((row) => row.is_place).map((row) => row.key)), removing = merge ? [] : places.filter((place) => place.source_provider === "MAPKAP" && place.status === "PUBLISHED" && !kept.has(place.source_feature_id ?? ""));
  if (!request.publish) return { published: false as const, stamp, ...summary, removing: removing.length, removingNames: removing.slice(0, 20).map((place) => place.name), leftOut: left.slice(0, 200), revision: campus.map_revision };
  if (request.publish.stamp !== stamp) throw moved();
  if (!ready.length && !boundary && !removing.length) throw new AppError(422, "BAD_REQUEST", "There is nothing to deploy yet.");
  if (merge && left.length) throw new AppError(422, "BAD_REQUEST", "Resolve conflicting places before publishing.");
  const publish = merge ? sql`app_private.merge_campus_edits` : sql`app_private.sync_campus_map`;
  const outline = boundary?.type === "Polygon" ? { type:"MultiPolygon", coordinates:[boundary.coordinates] } : boundary;
  const payload = ready.map(({ osmRef: _ref, ...row }) => row);
  const done = firstRow(await db.execute<{ result: { repeated: boolean; removedPlaces?: number; removedPaths?: number; revision: number } | null }>(sql`select ${publish}(${actor}::uuid,${campus.id}::uuid,${campus.map_revision},${"mapkap:" + stamp},${JSON.stringify(payload)}::jsonb,${outline ? JSON.stringify(outline) : null}::jsonb,${JSON.stringify(editor ? { ...summary, editor } : summary)}::jsonb) result`))?.result;
  if (!done) throw moved();
  return { published: true as const, ...summary, removing: done.removedPlaces ?? 0, leftOut: left.slice(0, 200), revision: done.revision };
}
