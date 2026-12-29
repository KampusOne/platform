import { Hono } from "hono";
import { sql, type SQL } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { database, firstRow } from "../lib/database";
import { id, input } from "../lib/input";
import { AppError } from "../lib/errors";
import { sha256 } from "../lib/security";
import { currentUser, requireAuth } from "../middleware/auth";
import type { Bindings, Variables } from "../types";
import { circleRoutes } from "./circles";
import { contributionRoutes } from "./contribute";
import { padiMessageRoutes } from "./padi-messages";
export const campusRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
campusRoutes.use("/*", requireAuth, async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const u = currentUser(c);
  if (!u.universityId) throw new AppError(409, "CONFLICT", "Select a university first.");
  if (c.req.method !== "GET") {
    const category = c.req.path
      .replace(/\/[a-f0-9-]{36}/gi, "")
      .split("/")
      .slice(3)
      .join("_")
      .toUpperCase();
    const limit = category === "ROOMS" ? 12 : ["CIRCLES_POSTS", "PADI-MESSAGES_SEND", "PADI-MESSAGES_READ"].includes(category) ? 300 : 60;
    const rate = firstRow(
      await database(c.env).execute<{ allowed: boolean }>(
        sql`select app_private.consume_request_rate_limit(${"CAMPUS_" + category},${await sha256(u.id)},${limit},3600,3600) as allowed`,
      ),
    );
    if (!rate?.allowed) throw new AppError(429, "RATE_LIMITED", "Please wait before trying again.");
  }
  await next();
});
campusRoutes.route("/padi-messages", padiMessageRoutes);
campusRoutes.route("/circles", circleRoutes);
campusRoutes.route("/collections", contributionRoutes);
const intro = z
  .object({
    name: z.string().trim().min(1).max(100),
    age: z
      .string()
      .regex(/^[1-9]\d{0,2}$/)
      .refine((a) => +a <= 120),
    hobbies: z.string().trim().min(1).max(100),
    dislikes: z.string().trim().min(1).max(100),
  })
  .strict();
const photo = z
  .string()
  .max(156000)
  .transform((value) => value.replace(/[\r\n\t ]/g, ""))
  .pipe(
    z
      .string()
      .min(100)
      .max(150000)
      .regex(/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/),
  );
const visible = (me: string, target: SQL) =>
  sql`not exists(select 1 from public.user_blocks b where (b.blocker_id=${me}::uuid and b.blocked_id=${target}) or (b.blocked_id=${me}::uuid and b.blocker_id=${target}))`;
const fields = sql`r.id,r.owner,r.intro,r.area,r.description,r.price,p.profile_image_url avatar`;
const author = sql`from app_private.padi_rooms r join public.profiles p on p.user_id=r.owner and p.deleted_at is null and p.university_id=r.institution_id join public.users u on u.id=p.user_id and u.status::text='ACTIVE'`;
function missing(): never {
  throw new AppError(404, "NOT_FOUND", "This room or request is unavailable.");
}
campusRoutes.get("/rooms", async (c) => {
  const u = currentUser(c),
    db = database(c.env),
    offset = Math.max(0, Math.min(100000, parseInt(c.req.query("offset") || "0", 10) || 0));
  const [rooms, mine] = await Promise.all([
    db.execute(
      sql`select ${fields}, r.photos->>0 cover ${author} where r.institution_id=${u.universityId}::uuid and r.owner<>${u.id}::uuid and ${visible(u.id, sql`r.owner`)} order by r.created_at desc,r.id limit 10 offset ${offset}`,
    ),
    db.execute(
      sql`select ${fields},r.photos->>0 cover ${author} where r.institution_id=${u.universityId}::uuid and r.owner=${u.id}::uuid`,
    ),
  ]);
  return c.json({ rooms: rooms.rows, mine: firstRow(mine) });
});
campusRoutes.post("/rooms", async (c) => {
  const u = currentUser(c),
    d = await input(
      c,
      z
        .object({
          area: z.string().trim().min(2).max(80),
          description: z.string().trim().min(10).max(700),
          price: z.number().int().min(0).max(99999999),
          photos: z
            .array(photo)
            .length(5)
            .refine((p) => new Set(p).size === 5),
          intro,
        })
        .strict(),
    );
  const room = firstRow(
    await database(c.env).execute(
      sql`insert into app_private.padi_rooms(institution_id,owner,area,description,price,photos,intro) values (${u.universityId}::uuid,${u.id}::uuid,${d.area},${d.description},${d.price},${JSON.stringify(d.photos)}::jsonb,${JSON.stringify(d.intro)}::jsonb)
        on conflict(institution_id,owner) do update set area=padi_rooms.area
        where padi_rooms.area=excluded.area and padi_rooms.description=excluded.description
          and padi_rooms.price=excluded.price and padi_rooms.intro=excluded.intro and padi_rooms.photos=excluded.photos
        returning id`,
    ),
  );
  if (!room) throw new AppError(409, "CONFLICT", "You already have a room listed. Refresh to see it.");
  return c.json({ room }, 201);
});
campusRoutes.get("/rooms/:id", async (c) => {
  const u = currentUser(c),
    room = firstRow(
      await database(c.env).execute(
        sql`select ${fields},r.photos,q.status ${author} left join app_private.padi_requests q on q.room_id=r.id and q.user_id=${u.id}::uuid where r.id=${id(c.req.param("id"))}::uuid and r.institution_id=${u.universityId}::uuid and ${visible(u.id, sql`r.owner`)}`,
      ),
    );
  if (!room) missing();
  return c.json({ room });
});
campusRoutes.post("/rooms/:id/close", async (c) => {
  const u = currentUser(c);
  await database(c.env).execute(
    sql`delete from app_private.padi_rooms where id=${id(c.req.param("id"))}::uuid and owner=${u.id}::uuid and institution_id=${u.universityId}::uuid`,
  );
  return c.json({ closed: true });
});
campusRoutes.post("/rooms/:id/request", async (c) => {
  const u = currentUser(c),
    rid = id(c.req.param("id")),
    d = await input(c, z.object({ withdraw: z.boolean(), intro }).strict());
  const room = sql`r.id=${rid}::uuid and r.institution_id=${u.universityId}::uuid and r.owner<>${u.id}::uuid and ${visible(u.id, sql`r.owner`)}`;
  const result = await database(c.env).execute(
    d.withdraw
      ? sql`delete from app_private.padi_requests q using app_private.padi_rooms r where q.room_id=r.id and ${room} and q.user_id=${u.id}::uuid and q.status='pending' returning q.id`
      : sql`insert into app_private.padi_requests(room_id,user_id,intro) select r.id,${u.id}::uuid,${JSON.stringify(d.intro)}::jsonb ${author} where ${room} on conflict do nothing returning id`,
  );
  if (!firstRow(result)) missing();
  return c.json({ ok: true });
});
campusRoutes.get("/requests", async (c) => {
  const u = currentUser(c),
    requests = await database(c.env).execute(
      sql`select q.id,q.user_id,q.intro,q.status,p.profile_image_url avatar from app_private.padi_requests q join app_private.padi_rooms r on q.room_id=r.id join public.profiles p on p.user_id=q.user_id and p.deleted_at is null and p.university_id=r.institution_id where r.owner=${u.id}::uuid and r.institution_id=${u.universityId}::uuid and ${visible(u.id, sql`q.user_id`)} order by q.created_at desc limit 100`,
    );
  return c.json({ requests: requests.rows });
});
campusRoutes.post("/requests/:id", async (c) => {
  const u = currentUser(c),
    d = await input(c, z.object({ decision: z.enum(["decline", "accept"]) }));
  const result = await database(c.env).execute(
    sql`update app_private.padi_requests q set status=${d.decision === "accept" ? "accepted" : "declined"} from app_private.padi_rooms r where q.room_id=r.id and q.id=${id(c.req.param("id"))}::uuid and r.institution_id=${u.universityId}::uuid and r.owner=${u.id}::uuid and q.status='pending' and ${visible(u.id, sql`q.user_id`)} returning q.id`,
  );
  if (!firstRow(result)) missing();
  return c.json({ ok: true });
});
