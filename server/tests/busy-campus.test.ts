import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { currentDatabase } from "./helpers/current-database";
import { testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { app } from "../src/app";
import { countReaders } from "../src/lib/year";
import { runSchedule } from "../src/services/schedule";
import { createSession } from "../src/services/sessions";
import type { Bindings } from "../src/types";

let db: PGlite;
vi.mock("../src/lib/database", () => ({ database: () => testDatabaseAdapter(db), sqlClient: () => testSqlClient(db), firstRow: (result: { rows: unknown[] }) => result.rows[0] }));

const id = (n: number) => "92000000-0000-4000-8000-" + String(n).padStart(12, "0");
const north = id(1), south = id(2), me = id(11), friend = id(12), stranger = id(13), blocked = id(14), far = id(15);
const people = [me, friend, stranger, blocked, far], home = new Map([[me, north], [friend, north], [stranger, north], [blocked, north], [far, south]]);
const env = {
  ENVIRONMENT: "local", ALLOWED_ORIGINS: "https://app.example.invalid", MINIMUM_APP_VERSION: "1", MAINTENANCE_MODE: "false", ACADEMIC_CORE_ENABLED: "true", SOCIAL_FEED_ENABLED: "true", MARKETPLACE_ENABLED: "true",
  PHASE_2_SCHEMA_READY: "true", PHASE_3_SCHEMA_READY: "true", UNIFIED_SCHEMA_READY: "true", PAYMENTS_ENABLED: "false", AI_ASSISTANT_ENABLED: "false", FEED_DISCOVERY_V2: "true", FEED_REACH: "true",
  JWT_SECRET: "test-only-signing-key-not-for-deployment-12345678", OTP_PEPPER: "test-only-pepper", KYC_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), PUBLIC_API_ORIGIN: "https://api.example.invalid",
} as unknown as Bindings;
const tokens = new Map<string, string>(), jobs: Promise<unknown>[] = [];
const context = { waitUntil: (job: Promise<unknown>) => { jobs.push(job); }, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
async function call(method: string, path: string, body?: unknown, who = me) {
  const response = await app.request("https://api.example.invalid" + path, { method, headers: { Authorization: "Bearer " + tokens.get(who), "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env, context);
  const json = await response.json() as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  while (jobs.length) await Promise.all(jobs.splice(0));
  return { status: response.status, json };
}
const rows = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) => (await db.query<T>(text, values)).rows;
async function post(n: number, author: string, minutes: number, open = false) {
  const school = home.get(author)!;
  await db.query("insert into public.feed_posts(id,source_id,university_id,author_user_id,category,title,summary,body,audience,status,published_at,updated_at) values($1,$2,$3,$4,'UPDATE','Post','Post',$5,$6,'PUBLISHED',now()-make_interval(mins=>$7),now())",
    [id(n), school === north ? id(21) : id(22), school, author, "Post number " + n, JSON.stringify(open ? { visibility: "PUBLIC" } : {}), minutes]);
  return id(n);
}
const listed = (json: { posts: { id: string }[] }) => json.posts.map((item) => item.id);

beforeAll(async () => {
  db = await currentDatabase();
  for (const [school, name] of [[north, "North"], [south, "South"]]) await db.query("insert into public.universities(id,name,slug,updated_at) values($1,$2,$3,now())", [school, name + " University", name!.toLowerCase() + "-university"]);
  for (const [index, person] of people.entries()) {
    const email = "busy" + index + "@example.invalid", school = home.get(person)!;
    await db.query("insert into public.users(id,email,password_hash,email_verified_at,updated_at) values($1,$2,'test-only',now(),now())", [person, email]);
    await db.query("insert into public.profiles(id,user_id,username,display_name,university_id,updated_at) values(gen_random_uuid(),$1,$2,$3,$4,now())", [person, "busy" + index, "Person " + index, school]);
    tokens.set(person, (await createSession(env, { id: person, email, roles: ["STUDENT"], operatorRoles: [], universityId: school })).accessToken);
  }
  for (const [source, school] of [[id(21), north], [id(22), south]]) await db.query("insert into public.content_sources(id,university_id,name,verified) values($1,$2,'Students',true)", [source, school]);
  await db.query("insert into public.profile_follows(follower_id,followed_id) values($1,$2),($1,$3)", [me, friend, far]);
  await db.query("insert into public.user_blocks(blocker_id,blocked_id) values($1,$2)", [blocked, me]);
}, 120_000);
afterAll(async () => { await db?.close(); });

describe("reads that must stay quick on a full campus", () => {
  it("lists what is on this campus and what is public, each post once, and pages without gaps", async () => {
    const own = await post(101, stranger, 10, true), campus = await post(102, friend, 20), open = await post(103, far, 30, true), closed = await post(104, far, 40), hidden = await post(105, blocked, 50, true);
    const all = await call("GET", "/v1/student/feed?limit=20");
    expect(all.status).toBe(200);
    expect(listed(all.json)).toEqual([own, campus, open]);
    expect(listed(all.json)).not.toContain(closed); expect(listed(all.json)).not.toContain(hidden);
    expect(listed((await call("GET", "/v1/student/feed?limit=20&q=number%20103")).json)).toEqual([open]);
    expect(listed((await call("GET", "/v1/student/feed?limit=20&author=" + friend)).json)).toEqual([campus]);
    const older: string[] = []; for (let n = 0; n < 14; n++) older.push(await post(140 + n, n % 2 ? friend : far, 100 + n, true));
    const first = await call("GET", "/v1/student/feed?limit=10"), second = await call("GET", "/v1/student/feed?limit=10&cursor=" + encodeURIComponent(first.json.nextCursor));
    expect([...listed(first.json), ...listed(second.json)]).toEqual([own, campus, open, ...older]);
    expect(listed(first.json)).toHaveLength(10); expect(second.json.nextCursor).toBeNull();
  });

  it("answers Following with the people somebody follows and with what they passed on", async () => {
    const passed = await post(111, stranger, 5), more = await post(112, friend, 6);
    expect((await call("GET", "/v1/student/feed?limit=20&following=1", undefined, stranger)).json).toMatchObject({ posts: [], following: true });
    await db.query("insert into public.feed_reposts(post_id,institution_id,user_id) values($1,$2,$3),($1,$2,$4)", [passed, north, friend, stranger]);
    const page = await call("GET", "/v1/student/feed?limit=20&following=1");
    expect(page.json.following).toBe(true);
    // Their own posts, the one a friend passed on, and the public one from the other campus. Nothing from strangers.
    expect(listed(page.json)).toEqual([passed, more, id(102), id(103), ...Array.from({ length: 14 }, (_, n) => id(140 + n))]);
    expect(page.json.posts[0].repost_by).toMatchObject({ user_id: friend });
    const first = await call("GET", "/v1/student/feed?limit=10&following=1"), rest = await call("GET", "/v1/student/feed?limit=10&following=1&cursor=" + encodeURIComponent(first.json.nextCursor));
    expect([...listed(first.json), ...listed(rest.json)]).toEqual(listed(page.json));
    expect((await call("GET", "/v1/student/feed?limit=20")).json.following).toBeUndefined();
  });

  it("opens comments with their pictures, and only for a post this student may see", async () => {
    const picture = id(301);
    await db.query("insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values($1,$2,$3,'post',$4,'image/png',10,'Picture')", [picture, friend, north, "post/" + picture]);
    for (const [n, author, media, parent, minutes] of [[201, friend, picture, null, 9], [202, stranger, null, null, 8], [203, me, null, id(201), 7]] as const)
      await db.query("insert into public.feed_comments(id,post_id,institution_id,author_user_id,body,client_request_id,media_object_id,parent_comment_id,created_at) values($1,$2,$3,$4,$5,gen_random_uuid(),$6,$7,now()-make_interval(mins=>$8))", [id(n), id(101), north, author, "Comment " + n, media, parent, minutes]);
    const list = await call("GET", "/v1/student/feed/" + id(101) + "/comments");
    expect(list.json.comments.map((comment: { id: string; image_url: string | null; reply_count: number; picture_id?: string }) => [comment.id, comment.image_url, comment.reply_count, "picture_id" in comment])).toEqual([
      [id(201), "https://api.example.invalid/v1/media/" + picture, 1, false], [id(202), null, 0, false]]);
    const below = await call("GET", "/v1/student/feed/" + id(101) + "/comments?parentCommentId=" + id(201));
    expect(below.json.comments.map((comment: { id: string }) => comment.id)).toEqual([id(203)]);
    expect((await call("GET", "/v1/student/feed/" + id(104) + "/comments")).status).toBe(404);
    expect((await call("GET", "/v1/student/feed/" + id(101) + "/comments?parentCommentId=" + id(999))).status).toBe(404);
  });

  it("counts a view once for each person and answers with the new number", async () => {
    expect((await call("PUT", "/v1/student/feed/" + id(101) + "/view", {})).json).toEqual({ view_count: 1 });
    expect((await call("PUT", "/v1/student/feed/" + id(101) + "/view", {})).json).toEqual({ view_count: 1 });
    expect((await call("PUT", "/v1/student/feed/" + id(101) + "/view", {}, friend)).json).toEqual({ view_count: 2 });
    expect((await call("PUT", "/v1/student/feed/" + id(104) + "/view", {})).status).toBe(404);
    await db.query("update app_private.request_rate_limits set attempts=1800 where scope='FEED_VIEW'");
    expect((await call("PUT", "/v1/student/feed/" + id(101) + "/view", {})).status).toBe(429);
    await db.query("delete from app_private.request_rate_limits where scope='FEED_VIEW'");
  });

  it("finds words by their beginning, and takes quotes and minus as they are written", async () => {
    const hall = await post(121, friend, 1); await db.query("update public.feed_posts set body='The library closes at ten tonight' where id=$1", [hall]);
    const quiet = await post(122, friend, 2); await db.query("update public.feed_posts set body='Library cards are free tonight' where id=$1", [quiet]);
    const search = async (words: string) => (await call("GET", "/v1/discovery/search?tab=LATEST&q=" + encodeURIComponent(words))).json.results.map((item: { id: string }) => item.id);
    expect(await search("libr")).toEqual([hall, quiet]);
    expect(await search("libr ton")).toEqual([hall, quiet]);
    expect(await search("library -cards")).toEqual([hall]);
    expect(await search("\"cards are free\"")).toEqual([quiet]);
    expect(await search("brary")).toEqual([]);
    expect(await search("' or 1=1 --")).toEqual([]);
  });

  it("compares a summary with a number that is counted once a day", async () => {
    const year = Number(new Intl.DateTimeFormat("en", { timeZone: "Africa/Lagos", year: "numeric" }).format(new Date()));
    const of = async () => (await rows<{ s: Record<string, unknown> }>("select app_private.year_summary($1,$2) s", [me, year]))[0]!.s;
    const before = await of(); await countReaders(env, year);
    expect(await rows("select readers,readers_year from app_private.year_counting")).toEqual([{ readers: 2, readers_year: year }]);
    expect(await of()).toEqual(before);
    // The number is kept until tomorrow, even when somebody new reads today.
    await db.query("insert into public.feed_post_views(post_id,institution_id,user_id) values($1,$2,$3)", [id(101), north, stranger]); await countReaders(env, year);
    expect((await rows<{ readers: number }>("select readers from app_private.year_counting"))[0]!.readers).toBe(2);
  });

  it("clears counters and renewals nobody needs, and keeps when somebody signed in", async () => {
    await db.query("insert into app_private.email_rate_windows(kind,window_start,attempts) values('minute',now()-interval '3 days',0),('minute',now()-interval '1 hour',0),('day',now()-interval '3 days',4)");
    const family = id(401);
    for (const [n, age] of [[1, 90], [2, 80], [3, 70]] as const) await db.query("insert into public.refresh_tokens(id,user_id,token_hash,family_id,created_at,expires_at,revoked_at) values($1,$2,$3,$4,now()-make_interval(days=>$5),now()-make_interval(days=>$5-30),now())", [id(410 + n), friend, "old-" + n, family, age]);
    const active = (await rows<{ n: number }>("select count(*)::int n from public.refresh_tokens where revoked_at is null"))[0]!.n;
    // 02:45 UTC is when the five-minute run tidies up.
    await runSchedule("*/5 * * * *", Date.UTC(2026, 11, 30, 2, 45), env);
    expect(await rows("select last_error from app_private.job_health where job='upkeep.tidy' and failures>0")).toEqual([]);
    expect((await rows("select kind from app_private.email_rate_windows order by kind")).map((row) => row.kind)).toEqual(["day", "minute"]);
    expect((await rows("select id from public.refresh_tokens where family_id=$1", [family])).map((row) => row.id)).toEqual([id(411)]);
    expect((await rows<{ n: number }>("select count(*)::int n from public.refresh_tokens where revoked_at is null"))[0]!.n).toBe(active);
  });
});
