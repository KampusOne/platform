import { byteRange } from "../lib/http-range";
import { movieDuration } from "../lib/story-video";
import { z } from "@kampusone/contracts";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { SignJWT, jwtVerify } from "jose";
import { hideFilesLater } from "../lib/content-files";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { id, input } from "../lib/input";
import { parseFeedCursor } from "../lib/feed-social";
import { unblockedAuthor } from "../lib/profile-safety";
import { currentUser, requireAuth } from "../middleware/auth";
import { playable, songRoutes, songUrl } from "./songs";
import type { AuthenticatedUser, Bindings, Variables } from "../types";

export const storyRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

storyRoutes.use("/*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await next();
});

storyRoutes.route("/songs", songRoutes);

function campus(user: AuthenticatedUser) {
  if (!user.universityId) throw new AppError(409, "CONFLICT", "Choose your university before using stories.");
  return user.universityId;
}

function unavailable() {
  return new AppError(404, "NOT_FOUND", "This story is no longer available.");
}

// Recheck both memberships, either direction of a block, and the relationship
// when listing, opening and serving an image (including a previously signed URL).
export function visibleStories(viewer: string, university: string) {
  return sql`
    from app_private.stories s
    join public.profiles author on author.user_id=s.author_id and author.university_id=s.institution_id and author.deleted_at is null
    join public.users owner on owner.id=s.author_id and owner.status='ACTIVE'
    join public.profiles viewer on viewer.user_id=${viewer}::uuid and viewer.university_id=s.institution_id and viewer.deleted_at is null
    join public.users account on account.id=viewer.user_id and account.status='ACTIVE'
    where s.institution_id=${university}::uuid and s.deleted_at is null and s.expires_at>now()
      and ${unblockedAuthor(viewer, sql`s.author_id`)}
      and (
        s.author_id=viewer.user_id
        or exists (
          select 1 from public.direct_threads t
          where t.institution_id=s.institution_id and t.status='ACCEPTED'
            and least(t.initiator_id,t.recipient_id)=least(viewer.user_id,s.author_id)
            and greatest(t.initiator_id,t.recipient_id)=greatest(viewer.user_id,s.author_id)
        )
        or (
          exists (select 1 from public.profile_follows where follower_id=viewer.user_id and followed_id=s.author_id)
          and exists (select 1 from public.profile_follows where followed_id=viewer.user_id and follower_id=s.author_id)
        )
      )
  `;
}

async function mediaUrl(env: Bindings, requestUrl: string, viewer: string, university: string, story: string) {
  const token = await new SignJWT({ university, story })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience("kampusone-story-photo")
    .setSubject(viewer)
    .setExpirationTime("2m")
    .sign(signingKey(env));
  const origin = (env.PUBLIC_API_ORIGIN ?? new URL(requestUrl).origin).replace(/\/$/, "");
  return `${origin}/v1/stories/${story}/photo?access=${encodeURIComponent(token)}`;
}

storyRoutes.get("/", requireAuth, async (c) => {
  const user = currentUser(c),
    university = campus(user);
  const preview = c.req.query("preview") === "1";
  const result = await database(c.env).execute<{ id: string; photo: boolean }>(sql`
    select s.id,s.author_id,s.kind,s.created_at,s.expires_at,author.display_name,author.profile_image_url,
      s.duration_ms,s.media_id is not null as photo,
      case when s.author_id=viewer.user_id and s.media_id is null then left(s.body,32) end as "ownText",
      case when s.author_id=viewer.user_id then to_jsonb(s)->'presentation' end as "ownStyle",
      case when s.author_id=viewer.user_id then s.palette end as "ownPalette",
      exists(select 1 from app_private.story_views v where v.story_id=s.id and v.viewer_id=viewer.user_id) as seen,
      exists(select 1 from app_private.story_views v where v.story_id=s.id and v.viewer_id=viewer.user_id and v.liked) as liked
    ${visibleStories(user.id, university)}
      and (${preview} or s.duration_ms is null)
    order by (s.author_id=${user.id}::uuid) desc,s.created_at desc,s.id desc limit 200
  `);
  // Only pre-sign a small initial window. Reading the underlying bytes always
  // rechecks membership and expiry. Other students' text stays out of the list.
  const stories = await Promise.all(
    result.rows.map(async (row, i) => ({
      ...row,
      ...(preview && row.photo && i < 12
        ? { previewUrl: await mediaUrl(c.env, c.req.url, user.id, university, row.id) }
        : {}),
    })),
  );
  return c.json({ stories, serverTime: Date.now() });
});

storyRoutes.post("/", requireAuth, async (c) => {
  const user = currentUser(c),
    university = campus(user);
  const data = await input(
    c,
    z
      .object({
        id: z.string().uuid(),
        kind: z.enum(["STORY", "MILESTONE"]),
        body: z.string().trim().max(400),
        mediaId: z.string().uuid().optional(),
        video: z.literal(true).optional(),
        palette: z.enum(["paper", "apricot", "mint", "sky"]).optional(),
        soundtrack: z.enum(["dawn", "walk", "drift"]).optional(),
        songId: z.string().uuid().optional(),
        songStartMs: z.number().int().min(0).max(900000).optional(),
        presentation: z.object({
          background: z.enum(["paper","ink","cream","apricot","mint","sky","rose","lagoon","sunset","ember","night","tropical","glow","orchid","ocean","lime"]),
          face: z.enum(["classic","bold","script","serif","mono"]),
          ink: z.enum(["auto","white","black","peach","gold","aqua","blue","pink"]),
          size: z.enum(["small","medium","large"]),
          position: z.enum(["top","middle","bottom"]),
          plate: z.boolean(),
          x: z.number().min(0).max(1).optional(),
          y: z.number().min(0).max(1).optional(),
          zoom: z.number().min(0.6).max(2.2).optional(),
        }).strict().optional(),
      })
      .strict()
      .refine((value) => Boolean(value.body || value.mediaId)),
  );
  const presentation = data.presentation ? JSON.stringify(data.presentation) : null;
  if (data.songId && !firstRow(await database(c.env).execute(sql`select 1 from app_private.songs g where g.id=${data.songId}::uuid and ${playable} and (cardinality(g.institution_ids)=0 or ${university}::uuid=any(g.institution_ids))`)))
    throw new AppError(409, "CONFLICT", "That song is no longer available. Choose another one.");
  let duration: number | null = null;
  if (data.video) {
    const media = firstRow(
      await database(c.env).execute<{ object_key: string; size_bytes: string }>(sql`
      select object_key,size_bytes from public.media_objects
      where id=${data.mediaId ?? null}::uuid and owner_user_id=${user.id}::uuid and institution_id=${university}::uuid
      and kind='message' and deleted_at is null and content_type='video/mp4' and size_bytes between 1 and 52428800`),
    );
    if (!media) throw new AppError(400, "BAD_REQUEST", "Choose a video in MP4 format up to 50 MB.");
    duration = await movieDuration(Number(media.size_bytes), async (offset, length) => {
      const part = await c.env.PRIVATE_BUCKET?.get(media.object_key, { range: { offset, length } });
      if (!part) throw unavailable();
      return part.arrayBuffer();
    });
    if (!duration || duration > 60000)
      throw new AppError(400, "BAD_REQUEST", "Trim your MP4 video to 60 seconds or less.");
  }
  // Client-generated IDs keep a lost-response retry from extending the expiry.
  const saved = firstRow(
    await database(c.env).execute(sql`
    insert into app_private.stories as stored (id,institution_id,author_id,kind,body,media_id,duration_ms,palette,soundtrack${presentation ? sql`,presentation` : sql``}${data.songId ? sql`,song_id,song_start_ms` : sql``})
    select ${data.id}::uuid,p.university_id,p.user_id,${data.kind},${data.body},${data.mediaId ?? null}::uuid,${duration}::int,
      ${data.palette ?? null},${data.songId ? null : data.soundtrack ?? null}${presentation ? sql`,${presentation}::jsonb` : sql``}${data.songId ? sql`,${data.songId}::uuid,${data.songStartMs ?? 0}::int` : sql``}
    from public.profiles p join public.users u on u.id=p.user_id and u.status='ACTIVE'
    where p.user_id=${user.id}::uuid and p.university_id=${university}::uuid and p.deleted_at is null
      and (${data.mediaId ?? null}::uuid is null or exists(
        select 1 from public.media_objects media
        where media.id=${data.mediaId ?? null}::uuid and media.owner_user_id=p.user_id
          and media.institution_id=p.university_id and media.kind='message' and media.deleted_at is null
          and ((${duration}::int is null and media.content_type in ('image/jpeg','image/png','image/webp') and media.size_bytes between 1 and 8388608)
            or (${duration}::int is not null and media.content_type='video/mp4' and media.size_bytes between 1 and 52428800))
      ))
      -- An AFTER INSERT trigger enforces the rolling per-plan story allowance.
    on conflict(id) do update set id=stored.id
      where stored.author_id=excluded.author_id and stored.institution_id=excluded.institution_id
        and stored.deleted_at is null and stored.expires_at>now()
        and stored.kind=excluded.kind and stored.body=excluded.body
        and stored.media_id is not distinct from excluded.media_id
        and stored.palette is not distinct from excluded.palette
        and stored.soundtrack is not distinct from excluded.soundtrack
        and (to_jsonb(stored)->'presentation') is not distinct from (to_jsonb(excluded)->'presentation')
        and (to_jsonb(stored)->>'song_id') is not distinct from (to_jsonb(excluded)->>'song_id')
    returning id,expires_at
  `),
  );
  if (!saved)
    throw new AppError(
      409,
      "CONFLICT",
      "Check the attachment and try again.",
    );
  return c.json({ story: saved }, 201);
});

storyRoutes.delete("/:id", requireAuth, async (c) => {
  const user = currentUser(c);
  const saved = firstRow(
    await database(c.env).execute(sql`
    update app_private.stories set deleted_at=coalesce(deleted_at,now())
    where id=${id(c.req.param("id"))}::uuid and author_id=${user.id}::uuid and institution_id=${campus(user)}::uuid
    returning id
  `),
  );
  if (!saved) throw unavailable();
  hideFilesLater(c, "STORY", String(saved.id));
  return c.json({ deleted: true });
});

function signingKey(env: Bindings) {
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
    throw new AppError(503, "PROVIDER_UNAVAILABLE", "Story photos are temporarily unavailable.");
  }
  return new TextEncoder().encode(env.JWT_SECRET);
}

storyRoutes.get("/:id", requireAuth, async (c) => {
  const user = currentUser(c),
    university = campus(user),
    story = id(c.req.param("id"));
  const row = firstRow(
    await database(c.env).execute<{ body: string; photo: boolean; palette: string | null; presentation: unknown; soundtrack: string | null; video: boolean; expires_at: string; song_id: string | null; song_start_ms: number | null }>(sql`
    select to_jsonb(s)->>'song_id' song_id,(to_jsonb(s)->>'song_start_ms')::int song_start_ms,s.body,s.palette,s.soundtrack,to_jsonb(s)->'presentation' as presentation,s.duration_ms is not null as video,s.expires_at,s.media_id is not null as photo
    ${visibleStories(user.id, university)} and s.id=${story}::uuid
  `),
  );
  if (!row) throw unavailable();
  const photoUrl = row.photo ? await mediaUrl(c.env, c.req.url, user.id, university, story) : null;
  const song = row.song_id ? firstRow(await database(c.env).execute<{ id: string; title: string; artist: string }>(sql`select g.id,g.title,g.artist from app_private.songs g where g.id=${row.song_id}::uuid and ${playable}`)) : undefined;
  return c.json({ song: song ? { ...song, startMs: row.song_start_ms ?? 0, url: await songUrl(c.env, c.req.url, song.id) } : null, body: row.body, photoUrl, replies: true, presentation: row.presentation, video: row.video, palette: row.palette, soundtrack: row.soundtrack, expiresAt: row.expires_at, serverTime: Date.now() });
});

// Loading or prefetching a story is not a view. Clients confirm display after
// image decode, video first frame, or text render. A late view cannot undo a like.
storyRoutes.put("/:id/view", requireAuth, async (c) => {
  const viewer = currentUser(c),
    story = id(c.req.param("id")),
    university = campus(viewer);
  const { liked } = await input(c, z.object({ liked: z.boolean().optional() }).strict());
  const result = firstRow(
    await database(c.env).execute(sql`
    insert into app_private.story_views as receipt(story_id,institution_id,viewer_id,liked)
      select s.id,s.institution_id,viewer.user_id,${liked ?? false}
      ${visibleStories(viewer.id, university)}
      and s.id=${story}::uuid and s.author_id<>viewer.user_id
    on conflict(story_id,viewer_id) do update set liked=coalesce(${liked ?? null}::boolean,receipt.liked)
    returning liked`),
  );
  if (!result) throw unavailable();
  return c.json(result);
});

storyRoutes.get("/:id/viewers", requireAuth, async (c) => {
  const owner = currentUser(c),
    story = id(c.req.param("id")),
    university = campus(owner);
  const likesOnly = c.req.query("likes") === "1";
  const cursor = parseFeedCursor(c.req.query("cursor"));
  const row = firstRow(
    await database(c.env).execute<{
      views: number; likes: number; people: Array<{viewer_id: string; cursor_at: string}>
    }>(sql`
    with mine as (
      select s.id ${visibleStories(owner.id, university)}
        and s.id=${story}::uuid and s.author_id=viewer.user_id
    ), engagement as (
      select v.viewer_id,v.viewed_at,v.liked,p.display_name,p.profile_image_url,
        to_char(v.viewed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at
      from app_private.story_views v join mine on mine.id=v.story_id
      join public.profiles p on p.user_id=v.viewer_id and p.university_id=v.institution_id and p.deleted_at is null
      join public.users u on u.id=p.user_id and u.status='ACTIVE'
      where v.institution_id=${university}::uuid and ${unblockedAuthor(owner.id, sql`v.viewer_id`)}
    )
    select (select count(*)::int from engagement) as views,
      (select count(*)::int from engagement where liked) as likes,
      (select coalesce(json_agg(x),'[]'::json) from
        (select * from engagement where (not ${likesOnly} or liked)
          and (${cursor?.at ?? null}::timestamptz is null or
            (viewed_at, viewer_id) < (${cursor?.at ?? null}::timestamptz, ${cursor?.id ?? null}::uuid))
          order by viewed_at desc,viewer_id desc limit 51) x) as people
    from mine`),
  );
  if (!row) throw unavailable();
  const people = row.people.slice(0, 50);
  const last = people[people.length - 1];
  const nextCursor = row.people.length > people.length && last ? last.cursor_at + "|" + last.viewer_id : null;
  return c.json({ ...row, people, nextCursor });
});

storyRoutes.get("/:id/photo", async (c) => {
  const story = id(c.req.param("id")),
    key = signingKey(c.env);
  const token = await jwtVerify(c.req.query("access") ?? "", key, {
    algorithms: ["HS256"],
    audience: "kampusone-story-photo",
  }).catch(() => null);
  const claims = token?.payload;
  if (!claims?.sub || claims.story !== story || typeof claims.university !== "string") throw unavailable();
  const photo = firstRow(
    await database(c.env).execute<{ object_key: string; content_type: string; size_bytes: number }>(sql`
    select media.object_key,media.content_type,media.size_bytes from public.media_objects media
    where media.deleted_at is null and media.kind='message'
      and media.content_type in ('image/jpeg','image/png','image/webp','video/mp4')
      and exists (
        select 1 ${visibleStories(claims.sub, claims.university)}
          and s.id=${story}::uuid and media.id=s.media_id
          and media.owner_user_id=s.author_id and media.institution_id=s.institution_id
      )
  `),
  );
  if (!photo) throw unavailable();
  if (!c.env.PRIVATE_BUCKET)
    throw new AppError(503, "PROVIDER_UNAVAILABLE", "Story photos are temporarily unavailable.");
  const range = c.req.header("Range"),
    size = Number(photo.size_bytes);
  const selected = range ? byteRange(range, size) : null;
  if (range && !selected)
    return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + size } });
  const object = await c.env.PRIVATE_BUCKET.get(photo.object_key, selected ? { range: selected } : undefined);
  if (!object) throw unavailable();
  return new Response(object.body, {
    status: selected ? 206 : 200,
    headers: {
      "Accept-Ranges": "bytes",
      ...(selected
        ? {
            "Content-Range": `bytes ${selected.offset}-${selected.offset + selected.length - 1}/${size}`,
            "Content-Length": String(selected.length),
          }
        : {}),
      "Cache-Control": "private, no-store",
      "Content-Type": photo.content_type,
      "X-Content-Type-Options": "nosniff",
    },
  });
});
