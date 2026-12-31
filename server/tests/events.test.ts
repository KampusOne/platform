import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { Hono, type Context, type Next } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase, testDatabaseAdapter } from "./helpers/database";
import { eventRoutes } from "../src/routes/events";
import { feedSocialRoutes } from "../src/routes/feed-social";
import { AppError } from "../src/lib/errors";
const uuid = () => crypto.randomUUID();
const owner = uuid(),
  student = uuid(),
  outsider = uuid(),
  second = uuid(),
  campus = uuid(),
  other = uuid(),
  photo = uuid();
let db: PGlite;
vi.mock("../src/lib/database", () => ({
  database: () => testDatabaseAdapter(db),
  firstRow: (r: { rows: unknown[] }) => r.rows[0],
}));
vi.mock("../src/middleware/auth", () => ({
  requireAuth: async (c: Context, next: Next) => (c.req.header("x-user") ? next() : c.json({}, 401)),
  currentUser: (c: Context) => ({
    id: c.req.header("x-user"),
    universityId: c.req.header("x-user") === outsider ? other : campus,
    roles: ["STUDENT"],
  }),
}));
vi.mock("../src/services/profile-post-notifications", () => ({ notifyProfilePostPublished: async () => {} }));
vi.mock("../src/services/post-mentions", () => ({ notifyPostMentions: async () => {} }));
const app = new Hono().route("/events", eventRoutes).route("/feed", feedSocialRoutes);
app.onError((e, c) => c.json({ error: e.message }, e instanceof AppError ? e.status : 500));
beforeAll(async () => {
  db = await createTestDatabase();
  for (const [i, key] of [campus, other].entries())
    await db.query("insert into public.universities(id,name,slug,updated_at) values($1,$2,$3,now())", [
      key,
      "Event campus " + i,
      "event-campus-" + i,
    ]);
  for (const [i, user] of [owner, student, outsider, second].entries()) {
    await db.query(
      "insert into public.users(id,email,password_hash,updated_at) values($1,$2,'test-only',now())",
      [user, "event" + i + "@example.invalid"],
    );
    await db.query(
      "insert into public.profiles(id,user_id,university_id,username,display_name,updated_at) values(gen_random_uuid(),$1,$2,$3,$4,now())",
      [user, user === outsider ? other : campus, "eventuser" + i, "Event student " + i],
    );
  }
  await db.query(
    "insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values($1,$2,$3,'post',$4,'image/jpeg',100,'photo')",
    [photo, owner, campus, "test/" + photo],
  );
  for (const migration of ["20261217183000_campus_tools.sql", "20261217224005_events.sql", "20261219170000_event_wishlist.sql"])
    await db.exec(
      readFileSync(new URL("../../database/neon/migrations/" + migration, import.meta.url), "utf8"),
    );
  await db.exec("alter table app_private.campus_events add column ended_at timestamptz");
}, 60000);
afterAll(async () => db?.close());

async function send(actor: string, path: string, body?: unknown, status: number | number[] = 200) {
  const response = await app.request(
    path,
    {
      headers: { "x-user": actor, "content-type": "application/json" },
      method: body ? "POST" : "GET",
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    {
      ENVIRONMENT: "staging",
      UNIFIED_SCHEMA_READY: "true",
      PUBLIC_API_ORIGIN: "https://api.example.invalid",
    },
  );
  const result = (await response.json()) as any;
  expect([status].flat(), path + " " + JSON.stringify(result).slice(0, 180)).toContain(response.status);
  return result;
}
const announcement = () => ({
  requestId: uuid(),
  kind: "announcement",
  title: "Stage show",
  description: "Jazz and soul.",
  venue: "Auditorium",
  startsAt: new Date(Date.now() + 86400000).toISOString(),
  mediaIds: [],
});
it("keeps event publication, photos, likes, requests and history campus scoped", async () => {
  expect((await app.request("/events")).status).toBe(401);
  const event = { ...announcement(), mediaIds: [photo], registrationUrl: "https://example.org/rsvp" };
  await send(student, "/events", event, 400);
  await send(owner, "/events", { ...event, mediaIds: [photo, photo] }, 400);
  await send(owner, "/events", { ...event, startsAt: new Date(0).toISOString() }, 400);
  await send(owner, "/events", { ...event, registrationUrl: "javascript:alert(1)" }, 400);
  await send(owner, "/events", { ...event, price: 1000 }, 400);
  const { id } = await send(owner, "/events", event, 201);
  expect((await send(owner, "/events", event)).id).toBe(id);
  await send(owner, "/events", { ...event, venue: "Changed" }, 409);
  const path = "/events/" + id;
  expect((await send(student, path)).event).toMatchObject({
    photos: ["https://api.example.invalid/v1/media/" + photo],
    price: null,
    collection_id: null,
  });
  expect((await send(outsider, "/events")).events).toHaveLength(0);
  await send(outsider, path, undefined, 404);
  await send(outsider, path + "/like", { liked: true }, 404);
  for (let i = 0; i < 2; i++)
    expect(await send(student, path + "/like", { liked: true })).toMatchObject({ likes: 1, liked: true });
  expect((await send(owner, path)).event).toMatchObject({ likes: 1, liked: false });
  expect((await send(student, "/events?q=AUDITORIUM")).events.map((e: any) => e.id)).toEqual([id]);
  expect(await send(student, path + "/like", { liked: false })).toMatchObject({ likes: 0, liked: false });
  const saved = "/events?view=wishlist";
  await send(outsider, path + "/wishlist", { wishlisted: true }, 404);
  for (const wishlisted of [true, true, false, true]) {
    expect(await send(student, path + "/wishlist", {wishlisted})).toMatchObject({wishlisted});
    expect((await send(student, saved)).events.map((e: any) => e.id)).toEqual(wishlisted ? [id] : []);
  }
  expect((await send(owner, saved)).events).toHaveLength(0);
  expect((await send(student, path)).event).toMatchObject({ liked: false, wishlisted: true });
  await db.query("insert into public.user_blocks(blocker_id,blocked_id) values($1,$2)", [owner, student]);
  await send(student, path, undefined, 404);
  await send(student, path + "/like", { liked: true }, 404);
  expect((await send(student, saved)).events).toHaveLength(0);
  await db.exec("delete from public.user_blocks");
  await db.query("update app_private.campus_events set starts_at=now()-interval '1 day' where id=$1", [id]);
  expect((await send(student, saved)).events).toHaveLength(0);
  await send(student, path + "/wishlist", {wishlisted:true}, 404);
  expect((await send(owner, "/events?view=history")).events.map((e: any) => e.id)).toEqual([id]);
  expect((await send(student, "/events?view=history")).events).toHaveLength(0);
  expect((await send(owner, "/events")).events).toHaveLength(0);
});
it("creates exactly one collection and ranks only verified payments alongside likes", async () => {
  const event = { ...announcement(), kind: "ticketed", price: 1500 };
  await send(owner, "/events", { ...event, price: 90 }, 400);
  const rows = await Promise.all([1, 2].map(() => send(owner, "/events", event, [200, 201])));
  const id = rows[0].id,
    path = "/events/" + id;
  expect(rows[1].id).toBe(id);
  const { collection_id: collection } = (await send(owner, path)).event;
  expect((await db.query("select id from app_private.collections")).rows).toEqual([{ id: collection }]);
  await send(owner, "/events", { ...event, price: 1700 }, 409);
  const other = (await send(owner, "/events", announcement(), 201)).id;
  await send(student, "/events/" + other + "/like", { liked: true });
  await db.query(
    "insert into app_private.contribution_orders(reference,collection_id,payer,amount,answers,provider_mode) values('REF',$1,$2,150000,'[\"Alex\"]','test')",
    [collection, student],
  );
  expect((await send(student, path)).event).toMatchObject({
    sold: 0,
    pending: true,
    ticket_no: null,
    payable_kobo: null,
  });
  expect((await send(second, path)).event).toMatchObject({ pending: false, ticket_no: null });
  expect((await send(second, "/events")).popular[0].id).toBe(other);
  await db.query(
    "insert into app_private.contribution_receipts(reference,payment_id,collection_id,receipt_no,provider_paid_at,fee_kobo,beneficiary,debit_clearing_kobo,credit_payable_kobo) values('REF','TX',$1,1,now(),500,$2,150000,150000)",
    [collection, owner],
  );
  expect((await send(student, "/events?view=tickets")).events[0]).toMatchObject({
    id,
    sold: 1,
    pending: false,
    ticket_no: 1,
    payable_kobo: null,
  });
  expect((await send(second, "/events?view=tickets")).events).toHaveLength(0);
  expect((await send(second, "/events")).popular[0]).toMatchObject({
    id,
    sold: 1,
    pending: false,
    ticket_no: null,
    payable_kobo: null,
  });
  expect((await send(owner, path)).event).toMatchObject({ sold: 1, payable_kobo: "150000" });
});
it("does not allow retries or quotes to widen campus-only posts", async () => {
  const post = { body: "Campus students only", requestId: uuid() };
  const { id } = await send(owner, "/feed/campus-post", post, 201);
  expect((await send(owner, "/feed/campus-post", post)).id).toBe(id);
  await send(owner, "/feed", post, 409);
  const quote = await send(
    student,
    "/feed",
    { body: "Local reply", quotedPostId: id, requestId: uuid() },
    201,
  );
  for (const key of [id, quote.id]) {
    const stored = await db.query(
      "select audience->>'visibility' as scope from public.feed_posts where id=$1",
      [key],
    );
    expect(stored.rows).toEqual([{ scope: "CAMPUS" }]);
    await send(outsider, "/feed/" + key, undefined, 404);
  }
});
