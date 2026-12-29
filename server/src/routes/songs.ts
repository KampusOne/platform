import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { SignJWT, jwtVerify } from "jose";
import { z } from "@kampusone/contracts";
import { resolveAdminScope } from "../lib/admin-access";
import { recordAudit } from "../lib/audit";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { byteRange } from "../lib/http-range";
import { id, input } from "../lib/input";
import { currentUser, requireAuth } from "../middleware/auth";
import type { Bindings, Variables } from "../types";

type App = { Bindings: Bindings; Variables: Variables };
/** Students choose from these. Mounted under /v1/stories/songs. */
export const songRoutes = new Hono<App>();
/** Staff add licensed songs here. Mounted under /v1/admin/songs. */
export const songAdminRoutes = new Hono<App>();
const gone = () => new AppError(404, "NOT_FOUND", "This song is no longer available.");
const key = (env: Bindings) => {
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Songs are not available here.");
  return new TextEncoder().encode(env.JWT_SECRET);
};
/** A paused, removed or out-of-licence song stops playing everywhere, including on stories already posted. */
export const playable = sql`g.status='ACTIVE' and (g.licence_ends_on is null or g.licence_ends_on>=(now() at time zone 'Africa/Lagos')::date)`;

export async function songUrl(env: Bindings, requestUrl: string, song: string) {
  const access = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setAudience("kampusone-song").setSubject(song).setExpirationTime("2h").sign(key(env));
  return (env.PUBLIC_API_ORIGIN ?? new URL(requestUrl).origin).replace(/\/$/, "") + "/v1/stories/songs/" + song + "/audio?access=" + encodeURIComponent(access);
}

songRoutes.get("/", requireAuth, async (c) => {
  const user = currentUser(c), q = (c.req.query("q") ?? "").trim().slice(0, 60);
  const rows = await database(c.env).execute<{ id: string }>(sql`select g.id,g.title,g.artist,g.mood,g.duration_ms "durationMs" from app_private.songs g
    where ${playable} and (cardinality(g.institution_ids)=0 or ${user.universityId}::uuid=any(g.institution_ids)) and (${q}='' or strpos(lower(concat_ws(' ',g.title,g.artist,g.mood)),lower(${q}))>0) order by g.created_at desc,g.title limit 100`);
  c.header("Cache-Control", "private, no-store");
  return c.json({ songs: await Promise.all(rows.rows.map(async (song) => ({ ...song, url: await songUrl(c.env, c.req.url, song.id) }))) });
});
songRoutes.get("/:id/audio", async (c) => {
  const song = id(c.req.param("id")), token = await jwtVerify(c.req.query("access") ?? "", key(c.env), { algorithms: ["HS256"], audience: "kampusone-song" }).catch(() => null);
  if (token?.payload.sub !== song) throw gone();
  const file = firstRow(await database(c.env).execute<{ object_key: string; content_type: string; size_bytes: number }>(sql`select m.object_key,m.content_type,m.size_bytes from app_private.songs g join public.media_objects m on m.id=g.media_id and m.deleted_at is null where g.id=${song}::uuid and ${playable}`));
  if (!file || !c.env.PRIVATE_BUCKET) throw gone();
  const size = Number(file.size_bytes), range = c.req.header("Range"), part = range ? byteRange(range, size) : null;
  if (range && !part) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
  const object = await c.env.PRIVATE_BUCKET.get(file.object_key, part ? { range: part } : undefined);
  if (!object) throw gone();
  return new Response(object.body, { status: part ? 206 : 200, headers: {
    "Accept-Ranges": "bytes", "Content-Type": file.content_type, "Content-Length": String(part ? part.length : size), "Cache-Control": "private, max-age=7200", "X-Content-Type-Options": "nosniff",
    ...(part ? { "Content-Range": `bytes ${part.offset}-${part.offset + part.length - 1}/${size}` } : {}),
  } });
});

const details = {
  title: z.string().trim().min(1).max(120), artist: z.string().trim().min(1).max(120), mood: z.string().trim().min(2).max(30).default("Campus"),
  licence: z.string().trim().min(5).max(600), licenceEndsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null), schoolIds: z.array(z.string().uuid()).max(100).default([]),
};
songAdminRoutes.get("/", async (c) => {
  await resolveAdminScope(c.env, currentUser(c), undefined, "content.view");
  const rows = await database(c.env).execute<{ id: string; playable: boolean }>(sql`select g.id,g.title,g.artist,g.mood,g.duration_ms "durationMs",g.licence,g.licence_ends_on::text "licenceEndsOn",g.institution_ids "schoolIds",g.status,g.revision,g.created_at "createdAt",${playable} playable,
      (select count(*)::int from app_private.stories s where s.song_id=g.id) uses,p.display_name "addedBy" from app_private.songs g left join public.profiles p on p.user_id=g.created_by where g.status<>'REMOVED' order by g.created_at desc limit 500`);
  return c.json({ songs: await Promise.all(rows.rows.map(async (song) => ({ ...song, url: song.playable ? await songUrl(c.env, c.req.url, song.id) : null }))) });
});
songAdminRoutes.post("/", async (c) => {
  const user = currentUser(c);
  if (await resolveAdminScope(c.env, user, undefined, "content.manage") !== null) throw new AppError(403, "FORBIDDEN", "Songs are shared by every school, so they need all-school access.");
  const song = await input(c, z.object({ ...details, mediaId: z.string().uuid(), durationMs: z.number().int().min(5000).max(900000), rightsConfirmed: z.literal(true) }).strict() as z.ZodType<{ title: string; artist: string; mood: string; licence: string; licenceEndsOn: string | null; schoolIds: string[]; mediaId: string; durationMs: number }>);
  const saved = firstRow(await database(c.env).execute<{ id: string }>(sql`insert into app_private.songs(title,artist,mood,media_id,duration_ms,licence,licence_ends_on,institution_ids,created_by)
    select ${song.title},${song.artist},${song.mood},m.id,${song.durationMs},${song.licence},${song.licenceEndsOn}::date,${sql.param(song.schoolIds)}::uuid[],${user.id}::uuid from public.media_objects m
    where m.id=${song.mediaId}::uuid and m.owner_user_id=${user.id}::uuid and m.kind='resource' and m.deleted_at is null and m.content_type in ('audio/mpeg','audio/mp4','audio/wav') on conflict(media_id) do nothing returning id`));
  if (!saved) throw new AppError(409, "CONFLICT", "Upload an MP3, M4A or WAV file first, then save the song once.");
  await recordAudit(c.env, { actorUserId: user.id, action: "song.added", targetType: "song", targetId: saved.id, requestId: c.get("requestId"), metadata: { title: song.title, artist: song.artist, licence: song.licence } });
  return c.json(saved, 201);
});
songAdminRoutes.patch("/:id", async (c) => {
  const user = currentUser(c), target = id(c.req.param("id"));
  if (await resolveAdminScope(c.env, user, undefined, "content.manage") !== null) throw new AppError(403, "FORBIDDEN", "Songs are shared by every school, so they need all-school access.");
  const song = await input(c, z.object({ ...details, status: z.enum(["ACTIVE", "PAUSED", "REMOVED"]), revision: z.number().int().positive() }).strict() as z.ZodType<{ title: string; artist: string; mood: string; licence: string; licenceEndsOn: string | null; schoolIds: string[]; status: string; revision: number }>);
  const saved = firstRow(await database(c.env).execute(sql`update app_private.songs set title=${song.title},artist=${song.artist},mood=${song.mood},licence=${song.licence},licence_ends_on=${song.licenceEndsOn}::date,institution_ids=${sql.param(song.schoolIds)}::uuid[],status=${song.status},revision=revision+1,updated_at=now()
    where id=${target}::uuid and revision=${song.revision} and status<>'REMOVED' returning id,revision`));
  if (!saved) throw new AppError(409, "CONFLICT", "This song changed. Reload the list and try again.");
  await recordAudit(c.env, { actorUserId: user.id, action: "song.updated", targetType: "song", targetId: target, requestId: c.get("requestId"), metadata: { status: song.status, title: song.title } });
  return c.json(saved);
});
