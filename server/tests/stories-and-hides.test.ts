import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testDatabaseAdapter } from "./helpers/database";
import { storyRoutes } from "../src/routes/stories";
import { messageRoutes } from "../src/routes/messages";
import { AppError } from "../src/lib/errors";
import type { Bindings, Variables } from "../src/types";

let db: PGlite;
vi.mock("../src/lib/database", () => ({
  database: () => testDatabaseAdapter(db),
  firstRow: (value: { rows: unknown[] }) => value.rows[0],
}));
vi.mock("../src/middleware/auth", () => ({
  requireAuth: async (_c: unknown, next: () => Promise<void>) => next(),
  currentUser: (c: { get: (key: string) => unknown }) => c.get("user"),
}));
const campus = crypto.randomUUID(),
  other = crypto.randomUUID();
const author = crypto.randomUUID(),
  reader = crypto.randomUUID(),
  outsider = crypto.randomUUID(),
  visitor = crypto.randomUUID();
const thread = crypto.randomUUID(),
  photo = crypto.randomUUID();
const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
app.use("*", async (c, next) => {
  const id = c.req.header("X-Test-User") ?? author;
  c.set("user", {
    id,
    email: "student@example.invalid",
    roles: ["STUDENT"],
    operatorRoles: [],
    universityId: id === visitor ? other : campus,
  });
  await next();
});
app.route("/v1/messages", messageRoutes);
app.route("/v1/stories", storyRoutes);
app.onError((error, c) => c.json({ error: error.message }, error instanceof AppError ? error.status : 500));
const movie = new DataView(new ArrayBuffer(36));
for (const [offset, value] of [
  [0, 36],
  [4, 0x6d6f6f76],
  [8, 28],
  [12, 0x6d766864],
  [28, 1000],
  [32, 60000],
] as const)
  movie.setUint32(offset, value);
const env = {
  JWT_SECRET: "fixture-only-0123456789abcdef-0123456789abcdef",
  PRIVATE_BUCKET: {
    get: async (key: string, options?: { range?: { offset: number; length: number } }) => {
      if (key !== "private/video") return { body: "private-image" };
      const { offset, length } = options?.range ?? { offset: 0, length: 36 };
      const body = movie.buffer.slice(offset, offset + length);
      return { body, arrayBuffer: async () => body };
    },
  },
} as unknown as Bindings;
const request = (path: string, user = author, data?: unknown, method = data ? "POST" : "GET") =>
  app.request(
    path,
    {
      method,
      headers: { "Content-Type": "application/json", "X-Test-User": user },
      ...(data ? { body: JSON.stringify(data) } : {}),
    },
    env,
  );

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create schema app_private;
    create table universities(id uuid primary key);
    create table users(id uuid primary key,status text default 'ACTIVE');
    create table profiles(user_id uuid primary key,university_id uuid,display_name text default 'Student',profile_image_url text,deleted_at timestamptz);
    create table profile_follows(follower_id uuid,followed_id uuid);
    create table user_blocks(blocker_id uuid,blocked_id uuid);
    create table media_objects(id uuid primary key,owner_user_id uuid,institution_id uuid,kind text,content_type text,size_bytes int,object_key text,original_name text,deleted_at timestamptz);
    create table agent_profiles(user_id uuid,agent_type text,status text);
    create table direct_threads(id uuid primary key,initiator_id uuid,recipient_id uuid,institution_id uuid,status text,updated_at timestamptz default now(),suspended_until timestamptz);
    create table direct_messages(id uuid primary key,thread_id uuid,sender_id uuid,body text,media_id uuid,
      created_at timestamptz default now(),read_at timestamptz,reply_to_message_id uuid,forwarded_from_message_id uuid,unsent_by uuid,unsent_at timestamptz);
    create table direct_message_pins(thread_id uuid,message_id uuid,created_at timestamptz default now());
    create table direct_message_reactions(message_id uuid,user_id uuid,reaction text);
    create table app_private.direct_thread_activity(id uuid,thread_id uuid,message_id uuid,created_at timestamptz,summary text);
  `);
  await db.exec(
    readFileSync(
      new URL("../../database/neon/migrations/20261217224002_stories_and_direct_hides.sql", import.meta.url),
      "utf8",
    ),
  );
  await db.exec(
    readFileSync(new URL("../../database/neon/migrations/20261218150003_stories.sql", import.meta.url), "utf8"),
  );
  await db.exec(
    readFileSync(new URL("../../database/neon/migrations/20261219031500_story_replies.sql", import.meta.url), "utf8"),
  );
  await db.exec(
    readFileSync(new URL("../../database/neon/migrations/20261219160000_story_presentation.sql", import.meta.url), "utf8"),
  );
  await db.query("insert into universities values ($1),($2)", [campus, other]);
  for (const user of [author, reader, outsider, visitor]) {
    await db.query("insert into users(id) values ($1)", [user]);
    await db.query("insert into profiles(user_id,university_id) values ($1,$2)", [
      user,
      user === visitor ? other : campus,
    ]);
  }
  await db.query(
    "insert into direct_threads(id,initiator_id,recipient_id,institution_id,status) values ($1,$2,$3,$4,'ACCEPTED')",
    [thread, author, reader, campus],
  );
  await db.query(
    "insert into media_objects values ($1,$2,$3,'message','image/jpeg',20,'private/photo',null,null)",
    [photo, author, campus],
  );
});

afterAll(async () => {
  await db?.close();
});

describe("direct stories", () => {
  it("saves only known palette and track IDs, and treats sound changes as a new intent", async () => {
    const id = crypto.randomUUID();
    const data = { id, kind: "STORY", body: "On campus", palette: "mint", soundtrack: "dawn" };
    expect((await request("/v1/stories", author, { ...data, soundtrack: "https://example.com" })).status).toBe(400);
    expect((await request("/v1/stories", author, data)).status).toBe(201);
    expect(await (await request("/v1/stories/" + id, reader)).json()).toMatchObject({ palette: "mint", soundtrack: "dawn" });
    expect((await request("/v1/stories", author, { ...data, soundtrack: "walk" })).status).toBe(409);
    await request("/v1/stories/" + id, author, undefined, "DELETE");
  });

  it("returns the same white canvas and typography to both accounts, refuses untrusted styles and replay drift", async () => {
    const id = crypto.randomUUID(), path = "/v1/stories/" + id;
    const presentation = {background:"paper",face:"script",ink:"black",size:"medium",position:"middle",plate:false};
    const data = { id, kind: "STORY", body: "🎓", palette: "paper", presentation };
    for (const invalid of [{...presentation,face:"bogus"},{...presentation,url:"https://example.com"}])
      expect((await request("/v1/stories",author,{...data,presentation:invalid})).status).toBe(400);
    expect((await request("/v1/stories",author,data)).status).toBe(201);
    expect((await request("/v1/stories",author,data)).status).toBe(201);
    for(const person of [author,reader]) expect(await (await request(path,person)).json()).toMatchObject({presentation,replies:true});
    expect((await request("/v1/stories",author,{...data,presentation:{...presentation,background:"glow"}})).status).toBe(409);
    await request(path,author,undefined,"DELETE");
  });

  it("preserves the chosen gradient, music and positioned caption with private media after a retry", async () => {
    const id = crypto.randomUUID(), path = "/v1/stories/" + id;
    const presentation = {background:"glow",face:"serif",ink:"blue",size:"small",position:"top",plate:true};
    const data = {id,kind:"STORY",body:"On campus",mediaId:photo,soundtrack:"drift",presentation};
    for (let attempt=0;attempt<2;attempt++) expect((await request("/v1/stories",author,data)).status).toBe(201);
    const story = await (await request(path,reader)).json() as {photoUrl:string};
    expect(story).toMatchObject({body:data.body,soundtrack:"drift",presentation});
    expect(story.photoUrl).toContain(path+"/photo?access=");
    expect((await request(path,outsider)).status).toBe(404);
    expect((await request(path,visitor)).status).toBe(404);
    expect((await request(path,author,undefined,"DELETE")).status).toBe(200);
    expect((await request(story.photoUrl)).status).toBe(404);
  });

  it("paginates viewers and likes independently, including tied view times", async () => {
    const id = crypto.randomUUID(), path = "/v1/stories/" + id;
    await request("/v1/stories", author, { id, kind: "STORY", body: "After class" });
    await db.query(`
      with members as (
        insert into users(id) select gen_random_uuid() from generate_series(1, 53) returning id
      ), students as (
        insert into profiles(user_id,university_id) select id,$2 from members returning user_id
      )
      insert into app_private.story_views(story_id,institution_id,viewer_id,liked)
        select $1,$2,user_id,row_number() over () <= 51 from students`, [id,campus]);
    for (const [query,remaining] of [["",3], ["likes=1",1]] as const) {
      const page = await (await request(path + "/viewers?" + query)).json() as {people:{viewer_id:string}[];nextCursor:string};
      expect(page).toMatchObject({views:53, likes:51});
      expect(page.people).toHaveLength(50);
      const suffix = "/viewers?" + query + "&cursor=" + encodeURIComponent(page.nextCursor);
      const tail = await (await request(path + suffix)).json() as typeof page;
      expect(tail.nextCursor).toBeNull();
      expect(tail.people).toHaveLength(remaining);
      expect(new Set([...page.people, ...tail.people].map(p => p.viewer_id)).size).toBe(50 + remaining);
      expect((await request(path + suffix,reader)).status).toBe(404);
    }
    expect((await request(path + "/viewers?cursor=bad")).status).toBe(400);
    await request(path,author,undefined,"DELETE");
  });

  it("rejects empty content and other people's files", async () => {
    const data = { id: crypto.randomUUID(), kind: "STORY", body: "" };
    expect((await request("/v1/stories", reader, data)).status).toBe(400);
    expect((await request("/v1/stories", reader, { ...data, mediaId: photo })).status).toBe(409);
  });

  it("checks audience and both campuses, including previously issued photo links, until the exact 24-hour cutoff", async () => {
    const id = crypto.randomUUID(),
      path = "/v1/stories/" + id;
    const data = { id, kind: "MILESTONE", body: "Final exam done", mediaId: photo };
    for (let replay = 0; replay < 2; replay++)
      expect((await request("/v1/stories", author, data)).status).toBe(201);
    expect(
      (
        await db.query(
          "select expires_at-created_at=interval '24 hours' as valid from app_private.stories where id=$1",
          [id],
        )
      ).rows,
    ).toEqual([{ valid: true }]);
    expect((await request(path, outsider)).status).toBe(404);
    expect((await request(path + "/view", outsider, {}, "PUT")).status).toBe(404);
    expect((await request(path + "/view", author, {}, "PUT")).status).toBe(404);
    expect((await request(path + "/view", reader, { liked: true }, "PUT")).status).toBe(200);
    expect((await request(path + "/view", reader, {}, "PUT")).status).toBe(200);
    expect((await request(path + "/viewers", reader)).status).toBe(404);
    expect(await (await request(path + "/viewers", author)).json()).toMatchObject({
      views: 1,
      likes: 1,
      people: [{ viewer_id: reader, liked: true }],
    });
    expect(await (await request("/v1/stories?preview=1", reader)).json()).toMatchObject({
      stories: [{ id, liked: true, seen: true, previewUrl: expect.stringContaining("/photo?access=") }],
    });
    expect((await request(path + "/view", reader, { liked: false }, "PUT")).status).toBe(200);
    expect(await (await request(path + "/viewers", author)).json()).toMatchObject({ views: 1, likes: 0 });
    await db.query("insert into profile_follows values ($1,$2),($2,$1),($1,$3),($3,$1)", [
      author,
      outsider,
      visitor,
    ]);
    expect((await request(path, outsider)).status).toBe(200);
    expect((await request(path, visitor)).status).toBe(404);
    expect((await request(path, reader, undefined, "DELETE")).status).toBe(404);
    const response = await request(path, reader);
    const { photoUrl } = (await response.json()) as { photoUrl: string };
    expect((await request(photoUrl)).status).toBe(200);
    expect((await request(path + "/photo?access=invalid")).status).toBe(404);
    for (const pair of [
      [reader, author],
      [author, reader],
    ]) {
      await db.query("insert into user_blocks values ($1,$2)", pair);
      expect((await request(path, reader)).status).toBe(404);
      expect((await request(path + "/view", reader, { liked: true }, "PUT")).status).toBe(404);
      expect(await (await request(path + "/viewers", author)).json()).toMatchObject({
        views: 0,
        likes: 0,
        people: [],
      });
      expect((await request(photoUrl)).status).toBe(404);
      await db.exec("delete from user_blocks");
    }
    await db.query(
      "update app_private.stories set created_at=now()-interval '24 hours',expires_at=now() where id=$1",
      [id],
    );
    expect((await request(path, reader)).status).toBe(404);
    expect((await request(photoUrl)).status).toBe(404);
    expect((await request(path + "/view", reader, {}, "PUT")).status).toBe(404);
    expect((await request(path + "/viewers", author)).status).toBe(404);
    expect(await (await request("/v1/stories", reader)).json()).toMatchObject({ stories: [] });
  });

  it("checks the stored MP4 duration and serves private byte ranges only for an eligible viewer", async () => {
    const mediaId = crypto.randomUUID(),
      id = crypto.randomUUID();
    await db.query(
      "insert into media_objects values ($1,$2,$3,'message','video/mp4',36,'private/video',null,null)",
      [mediaId, author, campus],
    );
    const payload = { id, kind: "STORY", body: "", mediaId, video: true };
    movie.setUint32(32, 60001);
    expect((await request("/v1/stories", author, payload)).status).toBe(400);
    movie.setUint32(32, 60000);
    expect((await request("/v1/stories", author, payload)).status).toBe(201);
    expect(await (await request("/v1/stories", reader)).json()).toMatchObject({ stories: [] });
    const list = (await (await request("/v1/stories?preview=1", reader)).json()) as {
      stories: { duration_ms: number; previewUrl: string }[];
    };
    expect(list.stories[0]?.duration_ms).toEqual(60000);
    const response = await app.request(list.stories[0]!.previewUrl, { headers: { Range: "bytes=32-35" } }, env);
    expect(response.status).toEqual(206);
    expect(response.headers.get("Content-Range")).toEqual("bytes 32-35/36");
    expect(new DataView(await response.arrayBuffer()).getUint32(0)).toEqual(60000);
    await request("/v1/stories/" + id, author, undefined, "DELETE");
    expect((await request(list.stories[0]!.previewUrl)).status).toBe(404);
  });

  it("lets only the author remove a story early", async () => {
    const id = crypto.randomUUID();
    expect((await request("/v1/stories", author, { id, kind: "STORY", body: "Hello" })).status).toBe(201);
    expect(await (await request("/v1/stories?preview=1", author)).json()).toMatchObject({
      stories: [{ ownText: "Hello" }],
    });
    expect(await (await request("/v1/stories?preview=1", reader)).json()).toMatchObject({
      stories: [{ ownText: null }],
    });
    expect((await request("/v1/stories/" + id, author, undefined, "DELETE")).status).toBe(200);
    expect((await request("/v1/stories/" + id, reader)).status).toBe(404);
  });
});

describe("delete for me", () => {
  it("keeps peer history intact, removes pins, replies and unread counts, and revives a chat only for fresh messages", async () => {
    const first = crypto.randomUUID(),
      second = crypto.randomUUID();
    const inbox = "/v1/messages/inbox",
      chat = "/v1/messages/threads/" + thread,
      hide = "/v1/messages/hide";
    await db.query(
      "insert into direct_messages(id,thread_id,sender_id,body,reply_to_message_id) values ($1,$2,$3,'Private',null),($4,$2,$3,'Reply',$1)",
      [first, thread, author, second],
    );
    await db.query("insert into direct_message_pins(thread_id,message_id) values ($1,$2)", [thread, first]);
    expect((await request(hide, outsider, { threadIds: [thread] })).status).toBe(404);
    expect(
      (await request(hide, reader, { threadId: thread, messageIds: [first, crypto.randomUUID()] })).status,
    ).toBe(404);
    expect(await (await request(inbox, reader)).json()).toMatchObject({ unreadCount: 2 });
    expect(await (await request(hide, reader, { threadId: thread, messageIds: [first] })).json()).toMatchObject({
      hidden: 1,
      unreadCount: 1,
    });
    expect(await (await request(chat, reader)).json()).toMatchObject({
      pinnedMessage: null,
      messages: [{ id: second, reply_body: null }],
    });
    expect(await (await request(chat, author)).json()).toMatchObject({ pinnedMessage: { id: first } });
    expect((await request("/v1/messages/shared/" + first, reader)).status).toBe(404);
    expect((await request(hide, reader, { threadIds: [thread] })).status).toBe(200);
    expect(await (await request(inbox, reader)).json()).toMatchObject({ unreadCount: 0, threads: [] });
    expect(((await (await request(chat, author)).json()) as { messages: unknown[] }).messages).toHaveLength(2);
    await db.query("insert into direct_messages(id,thread_id,sender_id,body) values ($1,$2,$3,'New')", [
      crypto.randomUUID(),
      thread,
      author,
    ]);
    expect(await (await request(inbox, reader)).json()).toMatchObject({
      unreadCount: 1,
      threads: [{ last_message: "New" }],
    });
    expect(await (await request(chat, reader)).json()).toMatchObject({ messages: [{ body: "New" }] });
  });
});
