import { createHmac } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { currentDatabase } from "./helpers/current-database";
import { testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { app } from "../src/app";
import { sweepContent, wordFinding } from "../src/noah/moderation";
import { reportFault } from "../src/services/kira-voice";
import { createSession } from "../src/services/sessions";
import type { Bindings } from "../src/types";

let db: PGlite;
vi.mock("../src/lib/database", () => ({ database: () => testDatabaseAdapter(db), sqlClient: () => testSqlClient(db), firstRow: (result: { rows: unknown[] }) => result.rows[0] }));

const id = (n: number) => "91000000-0000-4000-8000-" + String(n).padStart(12, "0");
const north = id(1), south = id(2), owner = id(11), editor = id(12), author = id(13), reader = id(14), newsletter = id(15);
const people = [owner, editor, author, reader, newsletter], home = new Map([[owner, north], [editor, north], [author, north], [reader, south], [newsletter, north]]);
const signing = "a".repeat(32), replies: (string | [string, object][])[] = [], outside: { url: string; body: string }[] = [];
const files = new Map<string, Uint8Array>();
const env = {
  ENVIRONMENT: "local", ALLOWED_ORIGINS: "https://app.example.invalid,https://kampusone.app", MINIMUM_APP_VERSION: "1", MAINTENANCE_MODE: "false", ACADEMIC_CORE_ENABLED: "true", SOCIAL_FEED_ENABLED: "true", MARKETPLACE_ENABLED: "true",
  PHASE_2_SCHEMA_READY: "true", PHASE_3_SCHEMA_READY: "true", UNIFIED_SCHEMA_READY: "true", PAYMENTS_ENABLED: "false", AI_ASSISTANT_ENABLED: "true", FEED_DISCOVERY_V2: "true", FEED_REVIEW_ENABLED: "true",
  JWT_SECRET: "test-only-signing-key-not-for-deployment-12345678", OTP_PEPPER: "test-only-pepper", KYC_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), PUBLIC_API_ORIGIN: "https://api.example.invalid",
  MEDIA_BUCKET: { get: async (key: string) => { const body = files.get(key); return body ? { body: new Blob([body as BlobPart]).stream(), size: body.length, httpEtag: '"x"' } : null; } },
  AI: { run: async () => { const next = replies.shift() ?? "Nothing more to say."; return { choices: [{ message: typeof next === "string" ? { content: next } : { content: null, tool_calls: next.map(([name, args], index) => ({ id: "call" + index, type: "function", function: { name, arguments: JSON.stringify(args) } })) } }] }; } },
} as unknown as Bindings;
const tokens = new Map<string, string>(), jobs: Promise<unknown>[] = [];
const context = { waitUntil: (job: Promise<unknown>) => { jobs.push(job); }, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

async function call(method: string, path: string, body?: unknown, who: string | null = owner, headers: Record<string, string> = {}) {
  const response = await app.request("https://api.example.invalid" + path, {
    method, headers: { ...(who ? { Authorization: "Bearer " + tokens.get(who) } : {}), "Content-Type": "application/json", ...headers }, ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  }, env, context);
  const text = await response.text();
  await Promise.all(jobs.splice(0));
  let json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: response.status, json };
}
const rows = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) => (await db.query<T>(text, values)).rows;
async function post(n: number, title: string, body: string, picture?: string) {
  await db.query("insert into public.feed_posts(id,source_id,university_id,author_user_id,category,title,summary,body,audience,status,published_at,image_url,updated_at) values($1,$7,$2,$3,'UPDATE',$4,$4,$5,'{\"visibility\":\"PUBLIC\"}','PUBLISHED',now()-interval '1 minute',$6,now())", [id(n), north, author, title, body, picture ?? null, id(21)]);
  return id(n);
}

beforeAll(async () => {
  db = await currentDatabase();
  for (const [school, name] of [[north, "North"], [south, "South"]]) await db.query("insert into public.universities(id,name,slug,updated_at) values($1,$2,$3,now())", [school, name + " University", name!.toLowerCase() + "-university"]);
  for (const [index, person] of people.entries()) {
    const email = "noah" + index + "@example.invalid", school = home.get(person)!;
    await db.query("insert into public.users(id,email,password_hash,email_verified_at,updated_at) values($1,$2,'test-only',now(),now())", [person, email]);
    await db.query("insert into public.profiles(id,user_id,username,display_name,university_id,updated_at) values(gen_random_uuid(),$1,$2,$3,$4,now())", [person, "noah" + index, "Person " + index, school]);
    tokens.set(person, (await createSession(env, { id: person, email, roles: ["STUDENT"], operatorRoles: [], universityId: school })).accessToken);
  }
  await db.query("insert into public.operator_roles(user_id,role) values($1,'PLATFORM_ADMIN')", [owner]);
  await db.query("insert into app_private.staff_access(user_id,permissions,university_ids,updated_by) values($1,array['overview.view','content.view','content.manage'],array[$2::uuid],$3)", [editor, north, owner]);
  await db.query("insert into public.content_sources(id,university_id,name,verified) values($1,$2,'Students',true)", [id(21), north]);
  await db.query("insert into app_private.managed_publishers(user_id,institution_id,all_universities,reviewed_by,reason) values($1,$2,true,$3,'Official newsletter account')", [newsletter, north, owner]);
  vi.stubGlobal("fetch", async (input: unknown, init?: { body?: string }) => {
    const url = String((input as { url?: string })?.url ?? input); outside.push({ url, body: init?.body ?? "" });
    if (url.endsWith("auth.test")) return Response.json({ ok: true, team_id: "T1", team: "Test team", user_id: "UNOAH" });
    return Response.json({ ok: true, ts: "1.1", channel: { id: "D1" } });
  });
}, 120_000);
beforeEach(() => { replies.length = 0; outside.length = 0; });
afterAll(async () => { vi.unstubAllGlobals(); await db?.close(); });

describe("staff work through the dashboard, Noah and Slack", () => {
  it("opens nothing to students or strangers", async () => {
    for (const path of ["/v1/admin/moderation", "/v1/admin/noah/settings", "/v1/admin/settings/delivery_fee", "/v1/admin/insights", "/v1/admin/desk/people", "/v1/admin/map-editors", "/v1/admin/songs"]) {
      expect((await call("GET", path, undefined, reader)).status, path).toBe(403);
      expect((await call("GET", path, undefined, null)).status, path).toBe(401);
    }
  });

  it("separates recent website traffic, successful sign ins and school scoped metrics", async () => {
    await db.query(`insert into app_private.website_visits(visitor,path,created_at) values
      (repeat('a',24), '/', now()),(repeat('a',24), '/team', now()),(repeat('b',24), '/', now()-interval '8 minutes')`);
    await db.query(`insert into app_private.audit_events(actor_user_id, university_id, action, target_type, target_id, outcome)
      values ($1,$2,'auth.signin','session','second','succeeded')`, [reader,south]);
    const path = "/v1/admin/insights?period=today";
    const all = await call("GET", path);
    expect(all.status, JSON.stringify(all.json)).toBe(200);
    expect(all.json.website.recentVisitors).toBe(1);
    expect(all.json.activity.signedIn).toBe(5);
    expect(all.json.activity.signInTimeline.length).toBeGreaterThan(0);
    const selected = await call("GET", path + "&universityId=" + south);
    expect(selected.json.website).toBeNull();
    expect(selected.json.activity.signedIn).toBe(1);
    const limited = await call("GET", path + "&universityId=" + north, undefined, editor);
    expect(limited.json.activity).toBeNull();
    expect(limited.json.money).toBeNull();
  });

  it("keeps tags on people and the owner's own list", async () => {
    const tag = (person: string, value: object, who = owner) => call("PUT", `/v1/admin/desk/people/${person}/tags`, value, who);
    expect((await tag(author, { tag: "Ambassador", on: true }, reader)).status).toBe(403);
    // This staff member may look after content, not after people.
    expect((await tag(author, { tag: "Ambassador", on: true }, editor)).status).toBe(403);
    expect((await tag(author, { tag: "#Ambassador", on: true })).json).toEqual({ tags: ["Ambassador"] });
    expect((await tag(reader, { tag: "ambassador", on: true })).json).toEqual({ tags: ["Ambassador"] });
    expect((await call("GET", "/v1/admin/desk/tags")).json).toEqual({ tags: [{ tag: "Ambassador", people: 2 }] });
    const listed = (await call("GET", "/v1/admin/desk/people?tag=AMBASSADOR&sort=name")).json as { total: number; rows: { id: string }[] };
    expect(listed.total).toBe(2); expect(listed.rows.map((row) => row.id)).toEqual([author, reader]);
    expect((await call("GET", "/v1/admin/desk/people/" + author)).json.tags).toEqual(["Ambassador"]);
    expect((await tag(author, { tag: "ambassador", on: false })).json).toEqual({ tags: [] });
    expect(await rows("select action from app_private.audit_events where target_id=$1 and action like 'user.tag.%' order by action", [author])).toEqual([{ action: "user.tag.added" }, { action: "user.tag.removed" }]);
    expect((await call("GET", "/v1/admin/noah/list", undefined, editor)).status).toBe(403);
    expect((await call("POST", "/v1/admin/noah/list", { words: "Call the print shop" })).status).toBe(201);
    const list = (await call("GET", "/v1/admin/noah/list")).json.items as { id: string; words: string }[];
    expect(list.map((item) => item.words)).toEqual(["Call the print shop"]);
    expect((await call("POST", "/v1/admin/noah/list/" + list[0]!.id, { state: "DONE" })).json).toEqual({ items: [] });
  });

  it("opens an old chat with everything that was prepared in it", async () => {
    const thread = (await rows<{ id: string }>("insert into app_private.noah_threads(owner,channel) values($1,'ADMIN') returning id", [owner]))[0]!.id;
    const old = (await rows<{ id: string }>("insert into app_private.noah_actions(thread_id,requested_by,kind,title,preview,payload,status,created_at,expires_at) values($1,$2,'notice','Old notice','{\"lines\":[]}','{}','CANCELLED',now()-interval '60 days',now()-interval '59 days') returning id", [thread, owner]))[0]!.id;
    await db.query("insert into app_private.noah_messages(thread_id,role,content,data) values($1,'assistant','Ready.',$2)", [thread, JSON.stringify({ actions: [{ id: old, title: "Old notice" }] })]);
    await db.query("insert into app_private.noah_actions(requested_by,kind,title,preview,payload,status,expires_at) select $1,'notice','Newer','{\"lines\":[]}','{}','CANCELLED',now() from generate_series(1,105)", [owner]);
    const opened = (await call("GET", "/v1/admin/noah/threads/" + thread)).json as { actions: { id: string; preview: object }[] };
    expect(opened.actions).toHaveLength(1); expect(opened.actions[0]).toMatchObject({ id: old, preview: { lines: [] } });
    await db.query("delete from app_private.noah_actions where title in ('Newer','Old notice')");
  });

  it("takes a song by what is inside, and names what is wrong with the others", async () => {
    const kept: { key: string; type: string }[] = [], store = { ...env, PRIVATE_BUCKET: { put: async (key: string, _body: unknown, options: { httpMetadata: { contentType: string } }) => { kept.push({ key, type: options.httpMetadata.contentType }); }, delete: async () => undefined } } as unknown as Bindings;
    const send = (bytes: Uint8Array, name: string, who = owner) => app.request(`https://api.example.invalid/v1/media?kind=resource&use=song&name=${encodeURIComponent(name)}`, { method: "POST", headers: { Authorization: "Bearer " + tokens.get(who), "Content-Type": "audio/mpeg" }, body: bytes as BodyInit }, store, context);
    const letters = (value: string) => [...value].map((letter) => letter.charCodeAt(0)), box = (name: string, ...inner: number[][]) => { const body = inner.flat(); return [0, 0, (body.length + 8) >> 8, (body.length + 8) & 255, ...letters(name), ...body]; };
    const song = new Uint8Array([...box("ftyp", letters("isom"), [0, 0, 0, 0]), ...box("moov", box("trak", box("mdia", box("hdlr", [0, 0, 0, 0, 0, 0, 0, 0], letters("soun")))))]);
    // A sound file from a converter: called MP3, an MP4 inside.
    const taken = await send(song, "Spirit.mp3");
    expect(taken.status, await taken.clone().text()).toBe(201); expect(await taken.json()).toMatchObject({ kind: "resource", content_type: "audio/mp4" }); expect(kept[0]!.type).toBe("audio/mp4");
    const refused = await send(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, ...letters("\u0001webm        ")]), "Spirit.mp3");
    expect(refused.status).toBe(400); expect((await refused.json() as { error: { message: string } }).error.message).toMatch(/really a WebM file, although its name ends in \.mp3/);
    expect((await send(song, "Spirit.mp3", reader)).status).toBe(403); expect(kept).toHaveLength(1);
  });

  it("tells the owner once when Google refuses the natural voice", async () => {
    await reportFault(env, "Google refused the expressive voice (403). PERMISSION_DENIED: billing is off.");
    await reportFault(env, "Google refused the expressive voice (403). PERMISSION_DENIED: billing is off.");
    const alerts = await rows<{ title: string; body: string; path: string }>("select title,body,path from app_private.noah_alerts where dedupe_key like 'voice:%'");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ title: "Google refuses Kira’s natural voice", path: "/admin/controls/kira" });
    expect(alerts[0]!.body).toMatch(/billing is off/);
  });
  it("tells threats and insults from ordinary campus words", async () => {
    expect(wordFinding("I will kill you if you come to my hostel")).toMatchObject({ label: "THREAT", severity: 3 });
    expect(wordFinding("Useless girl, everybody should avoid her")).toMatchObject({ label: "HARASSMENT" });
    for (const fine of ["The kill switch on the lathe is red", "Assignment 3: class analysis of Shitta street traffic", "Scunthorpe United won", "Sex education seminar at the Faculty of Medicine", "Needle prick injuries: what nurses should do", "I have seen shege this semester", "Who has the CSC 201 past questions?"]) expect(wordFinding(fine), fine).toBeNull();
    await post(101, "Football on Friday", "I will kill you if you come to my hostel."); await post(102, "CSC 201", "Who has the past questions for CSC 201?");
    expect(await sweepContent({ ...env, AI: undefined } as Bindings)).toMatchObject({ flagged: 1 });
    expect((await call("GET", "/v1/admin/moderation", undefined, editor)).json.items.map((item: { content_id: string }) => item.content_id)).toEqual([id(101)]);
  });

  it("takes a post and its picture down with a reason, and puts both back", async () => {
    const picture = id(201); files.set("pictures/one", new Uint8Array([1, 2, 3]));
    await db.query("insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values($1,$2,$3,'post','pictures/one','image/png',3,'one.png')", [picture, author, north]);
    const target = await post(103, "Hostel notice", "Read this", "https://api.example.invalid/v1/media/" + picture), change = (action: string, who = editor) => call("POST", "/v1/admin/moderation/decide", { items: [{ kind: "POST", id: target }], action, reason: "This breaks the hostel rules." }, who);
    expect((await call("GET", "/v1/media/" + picture, undefined, null)).status).toBe(200);
    expect((await change("REMOVE", reader)).status).toBe(403);
    expect((await change("REMOVE")).json).toMatchObject({ changed: 1 });
    expect((await call("GET", "/v1/media/" + picture, undefined, null)).status).toBe(404);
    expect((await rows("select body from public.in_app_notifications where user_id=$1", [author])).some((notice) => String(notice.body).includes("This breaks the hostel rules."))).toBe(true);
    const shown = (await call("GET", "/v1/admin/moderation?state=REMOVED", undefined, editor)).json.items[0].files[0].url as string;
    expect(shown).toContain("access="); expect((await call("GET", shown.replace("https://api.example.invalid", ""), undefined, null)).status).toBe(200);
    expect((await change("REMOVE")).status).toBe(409);
    expect((await change("RESTORE")).json).toMatchObject({ changed: 1 });
    expect((await call("GET", "/v1/media/" + picture, undefined, null)).status).toBe(200);
  });

  it("saves a setting once, for owners only, and refuses an old copy", async () => {
    const before = (await call("GET", "/v1/admin/settings/delivery_fee")).json, value = { ...before.value, minimumKobo: 90_000 }, change = { value, revision: before.revision, reason: "Fuel costs more now" };
    expect((await call("PUT", "/v1/admin/settings/delivery_fee", change, editor)).status).toBe(403);
    expect((await call("PUT", "/v1/admin/settings/delivery_fee", change)).status).toBe(200);
    expect((await call("PUT", "/v1/admin/settings/delivery_fee", change)).status).toBe(409);
    expect((await call("GET", "/v1/admin/settings/delivery_fee")).json.value.minimumKobo).toBe(90_000);
  });

  it("prepares what Noah was asked to do, and does it once after a person confirms", async () => {
    const target = await post(104, "Bad post", "Something rude");
    replies.push([["prepare_takedown", { items: [{ kind: "POST", id: target }], reason: "This is rude to other students." }]], "Ready. Confirm when you are.");
    const asked = await call("POST", "/v1/admin/noah/chat", { message: "Find the rude post from today and get it ready for removal" }), action = asked.json.answer.actions[0].id as string;
    expect((await rows("select status from public.feed_posts where id=$1", [target]))[0]!.status).toBe("PUBLISHED");
    expect((await call("POST", "/v1/admin/noah/actions/" + action + "/confirm", undefined, reader)).status).toBe(403);
    const [one, two] = await Promise.all([call("POST", "/v1/admin/noah/actions/" + action + "/confirm"), call("POST", "/v1/admin/noah/actions/" + action + "/confirm")]);
    expect([one.status, two.status]).toEqual([200, 200]);
    expect((await rows("select status from public.feed_posts where id=$1", [target]))[0]!.status).not.toBe("PUBLISHED");
    expect(await rows("select 1 from app_private.audit_events where action='noah.action.confirmed' and target_id=$1", [action])).toHaveLength(1);
  });

  it("posts news to the chosen schools only, and once for each request", async () => {
    expect((await call("PUT", "/v1/admin/settings/newsletter", { value: { publisherId: newsletter }, revision: 0, reason: "Official account" })).status).toBe(200);
    const news = { requestId: id(301), items: [{ title: "NELFUND opens the second batch", body: "Students who missed the first batch can apply again from Monday.", campuses: [south] }] };
    const [first, again] = [await call("POST", "/v1/admin/newsletter/publish", news), await call("POST", "/v1/admin/newsletter/publish", news)];
    expect([first.status, again.status].every((status) => status < 300), JSON.stringify([first.json, again.json])).toBe(true);
    expect(await rows("select university_id from public.feed_posts where author_user_id=$1", [newsletter])).toEqual([{ university_id: south }]);
    expect((await call("POST", "/v1/admin/newsletter/publish", { ...news, requestId: id(302) }, reader)).status).toBe(403);
  });

  it("listens to Slack only when Slack signed the request and the person is linked", async () => {
    const send = (body: string, secret = signing, at = Math.floor(Date.now() / 1000)) => call("POST", "/v1/slack/events", body, null, { "X-Slack-Request-Timestamp": String(at), "X-Slack-Signature": "v0=" + createHmac("sha256", secret).update("v0:" + at + ":" + body).digest("hex") });
    const event = (text: string, key: string) => JSON.stringify({ type: "event_callback", event_id: key, team_id: "T1", event: { type: "message", channel_type: "im", user: "U1", channel: "D1", text, ts: "1.0" } });
    const said = () => outside.filter((sent) => sent.url.endsWith("chat.postMessage")).map((sent) => String(JSON.parse(sent.body).text));
    expect((await call("POST", "/v1/admin/noah/slack", { token: "xoxb-" + "1".repeat(30), signing })).status).toBe(200);
    expect(JSON.stringify((await call("GET", "/v1/admin/noah/settings")).json)).not.toContain("xoxb-");
    expect((await send(event("hello", "E1"), "b".repeat(32))).status).toBe(401);
    expect((await send(event("hello", "E1"), signing, Math.floor(Date.now() / 1000) - 900)).status).toBe(401);
    expect((await send(event("How are sales?", "E2"))).status).toBe(200); expect(replies).toHaveLength(0); expect(said().join(" ")).toMatch(/link/i);
    const code = (await call("POST", "/v1/admin/noah/slack/code")).json.code as string; outside.length = 0;
    await send(event("link " + code, "E3")); replies.push("Sales are steady."); outside.length = 0;
    // A plain number needs no model. A question that needs thinking goes to it.
    await send(event("How are sales?", "E4")); expect(said().at(-1)).toMatch(/No payment has come in yet/); expect(replies).toHaveLength(1); outside.length = 0;
    await send(event("Explain why sales are what they are", "E5")); expect(said().at(-1)).toContain("Sales are steady."); outside.length = 0;
    await send(event("Explain why sales are what they are", "E5")); expect(said()).toEqual([]);
  });

  it("counts website visits without an address and leaves robots out", async () => {
    const visit = (agent: string) => call("POST", "/v1/website/visits", { path: "/blog", referrer: "https://www.google.com/", width: 390 }, null, { "User-Agent": agent, "CF-Connecting-IP": "203.0.113.9" });
    expect((await visit("Mozilla/5.0 (Linux; Android 14)")).status).toBe(204); expect((await visit("Googlebot/2.1")).status).toBe(204);
    const stored = await rows("select * from app_private.website_visits"); expect(stored).toHaveLength(1); expect(stored[0]).toMatchObject({ path: "/blog", source: "Google", device: "phone" }); expect(JSON.stringify(stored)).not.toContain("203.0.113.9");
  });

  it("keeps a map link to its schools and ends it at once", async () => {
    const made = (await call("POST", "/v1/admin/map-editors", { label: "South mapping team", canDeploy: false, schoolIds: [south], days: 7 })).json, as = { Authorization: "Bearer " + String(made.link).split("key=")[1] };
    const campus = async (school: string) => call("POST", "/v1/map-editor/campuses", { universityId: school, name: "Main campus", latitude: 6.5, longitude: 5.6 }, null, as);
    expect((await call("GET", "/v1/map-editor/me", undefined, null, as)).status).toBe(200);
    expect((await campus(north)).status).toBeGreaterThanOrEqual(403);
    expect(JSON.stringify(await rows("select * from app_private.map_editors"))).not.toContain(as.Authorization.slice(7));
    expect((await call("DELETE", "/v1/admin/map-editors/" + made.id)).status).toBe(200); expect((await call("GET", "/v1/map-editor/me", undefined, null, as)).status).toBe(401);
  });

  it("gives a free plan that ends when staff say so", async () => {
    const plan = (tier: string | null, who = owner) => call("POST", "/v1/admin/desk/people/" + reader + "/plan", { tier, days: 30, reason: "Prize winner" }, who), live = async () => (await call("GET", "/v1/ai/status", undefined, reader)).json.subscription;
    expect((await plan("pro", editor)).status).toBe(403); expect((await plan("pro")).status).toBe(200); expect(await live()).toMatchObject({ paidTier: "pro" });
    expect((await plan(null)).status).toBe(200); expect((await live()).paidTier).not.toBe("pro");
  });
});
