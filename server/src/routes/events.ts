import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { id, input } from "../lib/input";
import { unblockedAuthor } from "../lib/profile-safety";
import { sha256 } from "../lib/security";
import { currentUser, requireAuth } from "../middleware/auth";
import type { Bindings, Variables } from "../types";

export const eventRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const draft = {
  requestId: z.string().uuid(),
  title: z.string().trim().min(3).max(100),
  description: z.string().trim().min(1).max(5000),
  venue: z.string().trim().min(1).max(200),
  startsAt: z.iso.datetime({ offset: true }),
  mediaIds: z
    .array(z.string().uuid())
    .max(5)
    .refine((ids) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length),
};
const link = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  });
const eventInput = z.discriminatedUnion("kind", [
  z.object({ ...draft, kind: z.literal("announcement"), registrationUrl: link.optional() }).strict(),
  z.object({ ...draft, kind: z.literal("ticketed"), price: z.number().int().min(100).max(500000) }).strict(),
]);
const missing = () => new AppError(404, "NOT_FOUND", "This event is unavailable on your campus.");
const conflict = () => new AppError(409, "CONFLICT", "This request already belongs to another event.");
const mode = (env: Bindings) => (env.ENVIRONMENT === "production" ? "live" : "test");

eventRoutes.use("/*", requireAuth, async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const user = currentUser(c);
  if (!user.universityId) throw new AppError(409, "CONFLICT", "Choose a university to see events.");
  if (c.req.method === "POST") {
    const like = /\/(like|wishlist)$/.test(c.req.path);
    const allowed = firstRow(
      await database(c.env).execute<{ allowed: boolean }>(sql`
      select app_private.consume_request_rate_limit(${like ? "EVENT_LIKE" : "EVENT_CREATE"},
        ${await sha256(user.id)},${like ? 240 : 12},3600,3600) allowed`),
    );
    if (!allowed?.allowed) throw new AppError(429, "RATE_LIMITED", "Please wait before trying again.");
  }
  await next();
});

eventRoutes.post("/", async (c) => {
  const user = currentUser(c),
    data = await input(c, eventInput),
    db = database(c.env);
  const hash = await sha256(JSON.stringify(data));
  const previous = async () =>
    firstRow(
      await db.execute<{ id: string; request_hash: string }>(sql`
    select id,request_hash from app_private.campus_events
    where owner=${user.id}::uuid and institution_id=${user.universityId}::uuid and request_id=${data.requestId}::uuid`),
    );
  const prior = await previous();
  if (prior) {
    if (prior.request_hash !== hash) throw conflict();
    return c.json({ id: prior.id });
  }
  if (Date.parse(data.startsAt) <= Date.now())
    throw new AppError(400, "BAD_REQUEST", "Choose a future date and time.");
  if (data.mediaIds.length) {
    const images = await db.execute(sql`
      select id from public.media_objects
      where id in (${sql.join(
        data.mediaIds.map((item) => sql`${item}::uuid`),
        sql`,`,
      )})
        and owner_user_id=${user.id}::uuid and institution_id=${user.universityId}::uuid
        and kind='post' and content_type in ('image/jpeg','image/png','image/webp') and deleted_at is null`);
    if (images.rows.length !== data.mediaIds.length)
      throw new AppError(400, "BAD_REQUEST", "Choose photos uploaded by you on this campus.");
  }
  const origin = (c.env.PUBLIC_API_ORIGIN ?? new URL(c.req.url).origin).replace(/\/$/, "");
  const photos = data.mediaIds.map((mediaId) => origin + "/v1/media/" + mediaId.toLowerCase());
  const ticketed = data.kind === "ticketed";
  // The event reserves the request first. Only its winning insert can create a
  // ticket collection. Both records commit or roll back in the same statement.
  const created = firstRow(
    await db.execute<{ id: string }>(sql`
    with event as (
      insert into app_private.campus_events(institution_id,owner,request_id,request_hash,title,description,
        venue,starts_at,photos,registration_url,collection_id)
      values(${user.universityId}::uuid,${user.id}::uuid,${data.requestId}::uuid,${hash},${data.title},
        ${data.description},${data.venue},${data.startsAt}::timestamptz,${JSON.stringify(photos)}::jsonb,
        ${ticketed ? null : (data.registrationUrl ?? null)},${ticketed ? crypto.randomUUID() : null}::uuid)
      on conflict(owner,request_id) do nothing
      returning id,institution_id,owner,title,collection_id
    ), tickets as (
      insert into app_private.collections(id,institution_id,owner,request_id,title,price,fields)
      select collection_id,institution_id,owner,gen_random_uuid(),title,${ticketed ? data.price : null}::integer,
        '[{"label":"Ticket holder’s full name","type":"text","options":[]}]'::jsonb
      from event where collection_id is not null
    ) select id from event`),
  );
  if (created) return c.json(created, 201);
  const retry = await previous();
  if (retry?.request_hash !== hash) throw conflict();
  return c.json({ id: retry.id });
});

type User = ReturnType<typeof currentUser>;
const organisers = sql`
  from app_private.campus_events e
  join public.profiles p on p.user_id=e.owner and p.university_id=e.institution_id and p.deleted_at is null
  join public.users a on a.id=e.owner and a.deleted_at is null and a.status::text='ACTIVE'`;
const visible = (u: User) =>
  sql`e.institution_id=${u.universityId}::uuid and ${unblockedAuthor(u.id, sql`e.owner`)}`;

// Sales and payable amounts come exclusively from reconciled receipts in this
// environment. A pending order can only surface to its own payer.
function events(u: User, env: Bindings, detail = false) {
  return sql`
    select e.id,e.title,e.venue,e.starts_at,e.collection_id,
      ${detail ? sql`e.description,e.registration_url,e.photos` : sql`e.photos->>0 cover`},
      (e.starts_at<=now() or e.ended_at is not null) started, e.ended_at is not null ended, e.owner=${u.id}::uuid mine, p.display_name organiser,
      f.price,coalesce(f.closed,false) closed,likes.total likes,coalesce(likes.liked,false) liked,
      w.user_id is not null wishlisted, sales.sold, sales.ticket_no, mine.reference is not null and sales.ticket_no is null pending,
      case when e.owner=${u.id}::uuid and f.id is not null then sales.payable end payable_kobo
    ${organisers}
    left join app_private.campus_event_wishlist w on w.event_id=e.id and w.institution_id=e.institution_id and w.user_id=${u.id}::uuid
    left join app_private.collections f on f.id=e.collection_id and f.owner=e.owner and f.institution_id=e.institution_id
    left join app_private.contribution_orders mine on mine.collection_id=f.id and mine.payer=${u.id}::uuid
      and mine.provider_mode=${mode(env)}
    cross join lateral (
      select count(*)::int sold, coalesce(sum(r.credit_payable_kobo),0)::text payable,
        max(r.receipt_no) filter (where o.payer=${u.id}::uuid) ticket_no
      from app_private.contribution_receipts r join app_private.contribution_orders o
        on o.reference=r.reference and o.collection_id=r.collection_id and o.provider_mode=${mode(env)}
      where r.collection_id=f.id and r.beneficiary=e.owner
    ) sales
    cross join lateral (
      select count(*)::int total,bool_or(l.user_id=${u.id}::uuid) liked
      from app_private.campus_event_likes l where l.event_id=e.id and l.institution_id=e.institution_id
    ) likes
    where ${visible(u)} and (to_jsonb(e)->>'removed_at' is null or e.owner=${u.id}::uuid or mine.reference is not null)`;
}

eventRoutes.get("/", async (c) => {
  const user = currentUser(c),
    db = database(c.env),
    view = c.req.query("view") ?? "browse";
  if (!["browse", "popular", "mine", "history", "tickets", "wishlist"].includes(view))
    throw new AppError(400, "BAD_REQUEST", "Choose an event list.");
  const q = (c.req.query("q") ?? "").trim().slice(0, 80);
  const offset = Math.min(100000, Math.max(0, Number.parseInt(c.req.query("offset") || "0", 10) || 0));
  const scope =
    view === "wishlist" ? sql`w.user_id is not null and (e.starts_at>now() and e.ended_at is null)` : view === "tickets"
      ? sql`mine.reference is not null`
      : view === "history"
        ? sql`e.owner=${user.id}::uuid and (e.starts_at<=now() or e.ended_at is not null)`
        : view === "mine"
          ? sql`e.owner=${user.id}::uuid and (e.starts_at>now() and e.ended_at is null)`
          : sql`(e.starts_at>now() and e.ended_at is null)`;
  const base = sql`${events(user, c.env)} and ${scope}
    ${q ? sql`and strpos(lower(concat_ws(' ',e.title,e.venue,p.display_name)),lower(${q}::text))>0` : sql``}`;
  const popularity = sql`(sales.sold+likes.total) desc,sales.sold desc,e.starts_at,e.id`;
  const order =
    view === "popular"
      ? popularity
      : view === "history" || view === "tickets"
        ? sql`e.starts_at desc,e.id`
        : sql`e.starts_at,e.id`;
  const size = 20;
  const [page, popular] = await Promise.all([
    db.execute(sql`${base} order by ${order} limit ${size + 1} offset ${offset}`),
    view === "browse" && !q && !offset ? db.execute(sql`${base} order by ${popularity} limit 6`) : null,
  ]);
  return c.json({
    events: page.rows.slice(0, size),
    popular: popular?.rows ?? [],
    nextOffset: page.rows.length > size ? offset + size : null,
  });
});

eventRoutes.post("/:id/end", async (c) => {
  const user = currentUser(c);
  const event = firstRow(await database(c.env).execute(sql`
    with ended as (
      update app_private.campus_events set ended_at=coalesce(ended_at,now())
      where id=${id(c.req.param("id"))}::uuid and owner=${user.id}::uuid and institution_id=${user.universityId}::uuid
      returning id,collection_id,owner,institution_id
    ), stopped as (
      update app_private.collections f set closed=true from ended e
      where f.id=e.collection_id and f.owner=e.owner and f.institution_id=e.institution_id
    )
    select id from ended`));
  if (!event) throw missing();
  return c.json({ ended: true });
});

eventRoutes.get("/:id", async (c) => {
  const event = firstRow(
    await database(c.env).execute(sql`
    ${events(currentUser(c), c.env, true)} and e.id=${id(c.req.param("id"))}::uuid`),
  );
  if (!event) throw missing();
  return c.json({ event });
});

eventRoutes.post("/:id/like", async (c) => {
  const user = currentUser(c),
    key = id(c.req.param("id")),
    db = database(c.env);
  const { liked } = await input(c, z.object({ liked: z.boolean() }).strict());
  const result = firstRow(
    await db.execute(sql`
    with target as (select e.id,e.institution_id ${organisers} where ${visible(user)} and e.id=${key}::uuid),
    changed as (
      ${
        liked
          ? sql`insert into app_private.campus_event_likes(institution_id,event_id,user_id)
        select institution_id,id,${user.id}::uuid from target on conflict do nothing`
          : sql`delete from app_private.campus_event_likes l using target t where l.event_id=t.id
        and l.institution_id=t.institution_id and l.user_id=${user.id}::uuid`
      }
    ) select id from target`),
  );
  if (!result) throw missing();
  const stats = firstRow(
    await db.execute(sql`
    select count(*)::int likes,coalesce(bool_or(user_id=${user.id}::uuid),false) liked
    from app_private.campus_event_likes where institution_id=${user.universityId}::uuid and event_id=${key}::uuid`),
  );
  return c.json(stats);
});

eventRoutes.post("/:id/wishlist", async (c) => {
  const user = currentUser(c);
  const key = id(c.req.param("id"));
  const { wishlisted } = await input(c, z.object({ wishlisted: z.boolean() }).strict());
  const result = firstRow(await database(c.env).execute(sql`
    with target as (select e.id,e.institution_id ${organisers}
      where ${visible(user)} and e.id=${key}::uuid and ((e.starts_at>now() and e.ended_at is null) or not ${wishlisted}::boolean)),
    changed as (
      ${wishlisted
        ? sql`insert into app_private.campus_event_wishlist(institution_id,event_id,user_id)
              select institution_id,id,${user.id}::uuid from target on conflict do nothing`
        : sql`delete from app_private.campus_event_wishlist w using target t where w.event_id=t.id
              and w.institution_id=t.institution_id and w.user_id=${user.id}::uuid`}
    ) select id from target`));
  if (!result) throw missing();
  return c.json({ wishlisted });
});
