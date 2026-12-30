import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "../lib/database";

export type Place = { place: string; label: string; bytes: number; items: number | null; limit: number | null; note: string; measured: string };
const GB = 1024 ** 3;
/** The names stand in wrangler.jsonc too. A test keeps the two the same. */
export const buckets = [{ place: "r2:public", name: "kampusone-media", holds: "pictures and videos everyone sees" }, { place: "r2:private", name: "kampusone-private", holds: "lessons, documents and private files" }] as const;
/** What each plan includes without paying more. R2's 10 GB is shared by every bucket. */
const included = { files: 10 * GB, database: GB / 2 };

async function bucketSize(bucket: R2Bucket, pages: number) {
  let bytes = 0, items = 0, cursor: string | undefined, whole = false;
  for (let page = 0; page < pages; page++) {
    const list: Awaited<ReturnType<R2Bucket["list"]>> = await bucket.list({ limit: 1000, ...(cursor ? { cursor } : {}) });
    for (const file of list.objects) { bytes += file.size; items++; }
    if (!list.truncated) { whole = true; break; }
    cursor = list.cursor;
  }
  return { bytes, items, whole };
}
/** Adds up the files in each bucket and the size of the database. One request reads a thousand files, so this stays cheap. */
export async function measureStorage(env: Bindings) {
  const db = database(env), found: { place: string; label: string; bytes: number; items: number | null; limit: number | null; note: string }[] = [];
  for (const [place, label, bucket] of [["r2:public", "Pictures and videos everyone sees", env.MEDIA_BUCKET], ["r2:private", "Lessons, documents and private files", env.PRIVATE_BUCKET]] as const) {
    if (!bucket) continue;
    const size = await bucketSize(bucket, 12).catch(() => null);
    if (size) found.push({ place, label, bytes: size.bytes, items: size.items, limit: included.files, note: size.whole ? "" : "There are more than 12,000 files, so this is the first part." });
  }
  const own = (await db.execute<{ bytes: string }>(sql`select pg_database_size(current_database())::text bytes`)).rows[0];
  if (own) found.push({ place: "neon", label: "Database", bytes: Number(own.bytes), items: null, limit: included.database, note: "Neon counts history too, so its own page can show a little more." });
  const outside = (await db.execute<{ items: number; bytes: string }>(sql`select count(*)::int items,coalesce(sum(size_bytes),0)::text bytes from public.media_objects where object_key like 'bunny:%' and deleted_at is null`)).rows[0];
  if (outside?.items) found.push({ place: "bunny", label: "Videos kept with Bunny", bytes: Number(outside.bytes), items: outside.items, limit: null, note: "Bunny charges by use, so there is no fixed limit." });
  await db.execute(sql`insert into app_private.storage_usage(place,label,bytes,items,limit_bytes,note,measured_at) select x.place,x.label,x.bytes,x.items,x."limit",x.note,now() from jsonb_to_recordset(${JSON.stringify(found)}::jsonb) x(place text,label text,bytes bigint,items bigint,"limit" bigint,note text)
    on conflict(place) do update set label=excluded.label,bytes=excluded.bytes,items=excluded.items,limit_bytes=excluded.limit_bytes,note=excluded.note,measured_at=now()`);
}
export async function storageReport(env: Bindings, fresh = false) {
  const read = async () => (await database(env).execute<{ place: string; label: string; bytes: string; items: string | null; limit: string | null; note: string; measured: string; old: boolean }>(sql`select place,label,bytes::text,items::text,limit_bytes::text "limit",note,measured_at::text measured,measured_at<now()-interval '6 hours' old from app_private.storage_usage order by place`)).rows;
  let rows = await read();
  if (fresh || !rows.length || rows.some((row) => row.old)) { await measureStorage(env).catch((error) => { if (!rows.length) throw error; }); rows = await read(); }
  const places: Place[] = rows.map((row) => ({ place: row.place, label: row.label, bytes: Number(row.bytes), items: row.items === null ? null : Number(row.items), limit: row.limit === null ? null : Number(row.limit), note: row.note, measured: row.measured }));
  const files = places.filter((place) => place.place.startsWith("r2:")), used = files.reduce((sum, place) => sum + place.bytes, 0);
  return { places, files: files.length ? { used, limit: included.files, left: Math.max(0, included.files - used) } : null };
}
export const size = (bytes: number) => (bytes >= GB ? (bytes / GB).toFixed(2) + " GB" : bytes >= 1024 ** 2 ? (bytes / 1024 ** 2).toFixed(1) + " MB" : Math.ceil(bytes / 1024) + " KB");
