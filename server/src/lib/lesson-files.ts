import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "./database";
import { headerFromScan, listLast, mp4Layout, newScan, scanFragments, type ReadBytes, type Scan, type SeekHeader } from "./mp4-index";

/** Where a playable lesson is: its written header, then this part of the uploaded file. */
export type LessonFile = { header_key: string; header_bytes: number; body_from: number; body_to: number };
type Stored = { state: string; header_key: string | null; header_bytes: number | null; body_from: string | null; body_to: string | null };
type Work = { media_id: string; object_key: string; size_bytes: string; content_type: string; attempts: number };

export const lessonSize = (lesson: LessonFile) => lesson.header_bytes + lesson.body_to - lesson.body_from;
export function lessonFrom(row: Stored | undefined | null): LessonFile | null {
  return row?.state === "READY" && row.header_key && row.header_bytes
    ? { header_key: row.header_key, header_bytes: Number(row.header_bytes), body_from: Number(row.body_from), body_to: Number(row.body_to) } : null;
}
export async function lessonFile(env: Bindings, mediaId: string) {
  // Read through JSON, so a database without the table still plays the original file.
  const row = firstRow(await database(env).execute<Stored>(sql`select state,header_key,header_bytes,body_from,body_to from app_private.lesson_files where media_id=${mediaId}::uuid`).catch(() => ({ rows: [] })) as { rows: Stored[] });
  return row ? { known: true, lesson: lessonFrom(row) } : { known: false, lesson: null };
}

/** Reads one part of the playable file: from the header, from the upload, or across both. */
export async function lessonBody(bucket: R2Bucket, objectKey: string, lesson: LessonFile, offset: number, length: number) {
  const inHeader = Math.max(0, Math.min(length, lesson.header_bytes - offset)), inBody = length - inHeader;
  const at = lesson.body_from + Math.max(0, offset - lesson.header_bytes);
  const [head, body] = await Promise.all([
    inHeader ? bucket.get(lesson.header_key, { range: { offset, length: inHeader } }) : null,
    inBody ? bucket.get(objectKey, { range: { offset: at, length: inBody } }) : null,
  ]);
  if ((inHeader && !head) || (inBody && !body)) return null;
  if (!head) return body!.body;
  const first = new Uint8Array(await head.arrayBuffer());
  if (!body) return first;
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  void (async () => {
    const writer = writable.getWriter();
    await writer.write(first);
    writer.releaseLock();
    await body.body.pipeTo(writable);
  })().catch(() => writable.abort().catch(() => {}));
  return readable;
}

const progressKey = (id: string) => `lesson-index/${id}.part`;
/* Progress is one small object: how long the note is, the note, then the descriptions read so far. */
export function packScan(scan: Scan) {
  const note = new TextEncoder().encode(JSON.stringify({ next: scan.next, places: scan.places })), out = new Uint8Array(4 + note.length + scan.pieces.length);
  new DataView(out.buffer).setUint32(0, note.length); out.set(note, 4); out.set(scan.pieces, 4 + note.length);
  return out;
}
export function unpackScan(bytes: Uint8Array): Scan {
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0), note = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + length))) as { next: number; places: number[] };
  return { next: note.next, places: note.places, pieces: bytes.slice(4 + length), done: false };
}

/** Does a bounded amount of work on one file. Large files take several runs. */
async function step(env: Bindings, work: Work, reads: number): Promise<"done" | "more"> {
  const bucket = env.PRIVATE_BUCKET!, db = database(env), size = Number(work.size_bytes);
  const read: ReadBytes = async (offset, length) => {
    const part = await bucket.get(work.object_key, { range: { offset, length } });
    if (!part) throw new Error("FILE_MISSING");
    return new Uint8Array(await part.arrayBuffer());
  };
  const plain = () => db.execute(sql`update app_private.lesson_files set state='PLAIN',lease_until=null,last_error=null,updated_at=now() where media_id=${work.media_id}::uuid`);
  const ready = async (made: SeekHeader) => {
    const key = `lesson-index/${work.media_id}.head`;
    await bucket.put(key, made.header, { httpMetadata: { contentType: "application/octet-stream" }, customMetadata: { media: work.media_id } });
    await db.execute(sql`update app_private.lesson_files set state='READY',header_key=${key},header_bytes=${made.header.length},body_from=${made.from},body_to=${made.to},
      duration_seconds=${made.duration > 0 ? made.duration.toFixed(3) : null}::numeric,scanned_to=${size},lease_until=null,last_error=null,updated_at=now() where media_id=${work.media_id}::uuid`);
  };
  const saved = await bucket.get(progressKey(work.media_id));
  let scan = saved ? unpackScan(new Uint8Array(await saved.arrayBuffer())) : newScan();
  if (!saved) {
    const layout = /mp4/.test(work.content_type) ? mp4Layout(await read(0, Math.min(size, 65536)), size) : "other";
    if (layout === "last") { const made = await listLast(read, size); await (made ? ready(made) : plain()); return "done"; }
    if (layout !== "fragmented") { await plain(); return "done"; }
  }
  scan = await scanFragments(scan, read, size, reads);
  if (!scan.done) {
    await bucket.put(progressKey(work.media_id), packScan(scan));
    await db.execute(sql`update app_private.lesson_files set scanned_to=${scan.next},lease_until=null,updated_at=now() where media_id=${work.media_id}::uuid`);
    return "more";
  }
  const made = headerFromScan(scan, size);
  await (made ? ready(made) : plain());
  if (saved) await bucket.delete(progressKey(work.media_id));
  return "done";
}

/** Lessons uploaded before this existed join the line by themselves. */
export const queueLessons = sql`insert into app_private.lesson_files(media_id) select m.id from public.media_objects m
  where m.kind='resource' and m.content_type in ('video/mp4','audio/mp4') and m.deleted_at is null and m.object_key not like 'bunny:%'
    and not exists(select 1 from app_private.lesson_files f where f.media_id=m.id) order by m.created_at desc limit 20 on conflict do nothing`;

/** Prepares one named file, or the oldest one waiting. Safe to run at the same time elsewhere. */
export async function prepareLessons(env: Bindings, mediaId: string | null = null, reads = 3): Promise<boolean> {
  if (!env.PRIVATE_BUCKET) return false;
  const db = database(env);
  if (mediaId) await db.execute(sql`insert into app_private.lesson_files(media_id) values(${mediaId}::uuid) on conflict do nothing`);
  const work = firstRow(await db.execute<Work>(sql`
    with next as (select f.media_id from app_private.lesson_files f join public.media_objects m on m.id=f.media_id and m.deleted_at is null
      where f.state='WAITING' and (${mediaId}::uuid is null or f.media_id=${mediaId}::uuid) and (f.lease_until is null or f.lease_until<=now())
      order by f.created_at limit 1 for update of f skip locked)
    update app_private.lesson_files f set lease_until=now()+interval '2 minutes',attempts=f.attempts+1 from next,public.media_objects m
    where f.media_id=next.media_id and m.id=f.media_id returning f.media_id,m.object_key,m.size_bytes,m.content_type,f.attempts`));
  if (!work) return false;
  try {
    return await step(env, work, reads) === "more";
  } catch (error) {
    const message = (error instanceof Error ? error.message : "Unknown failure").slice(0, 200);
    // Each run that moves forward counts too, so the limit has to leave room for a very large file.
    await db.execute(sql`update app_private.lesson_files set last_error=${message},state=case when attempts>=240 or ${/^(MP4_|FILE_MISSING)/.test(message)} then 'FAILED' else state end,
      lease_until=now()+interval '1 minute',updated_at=now() where media_id=${work.media_id}::uuid`);
    throw error;
  }
}

/** Phones ask for a lesson in many small parts. A person's right to it is read again after a minute, not for every part. */
type Playing<M> = { until: number; media: M; lesson: LessonFile | null };
const playing = new Map<string, Playing<unknown>>();
export function playingLesson<M>(token: string): Playing<M> | null {
  const saved = playing.get(token);
  if (!saved || saved.until <= Date.now()) { playing.delete(token); return null; }
  return saved as Playing<M>;
}
export function rememberPlaying<M>(token: string, media: M, lesson: LessonFile | null, expiresAt: number) {
  if (playing.size >= 400) playing.delete(playing.keys().next().value!);
  playing.set(token, { until: Math.min(Date.now() + 60_000, expiresAt), media, lesson });
}
