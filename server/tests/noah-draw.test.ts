import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { currentDatabase } from "./helpers/current-database";
import { testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { app } from "../src/app";
import { neuronsOf } from "../src/lib/ai-allowance";
import { PAINTER } from "../src/noah/draw";
import { restingPlaces } from "../src/noah/model";
import { postSlack } from "../src/noah/slack";
import { answerBlocks } from "../src/noah/slack-answer";
import { choose } from "../src/noah/toolbox";
import { createSession } from "../src/services/sessions";
import type { Bindings } from "../src/types";

let db: PGlite;
vi.mock("../src/lib/database", () => ({ database: () => testDatabaseAdapter(db), sqlClient: () => testSqlClient(db), firstRow: (result: { rows: unknown[] }) => result.rows[0] }));

const owner = "94000000-0000-4000-8000-000000000011", school = "94000000-0000-4000-8000-000000000001";
type Input = { messages?: { role: string; content: unknown }[]; tools?: { function: { name: string } }[]; prompt?: string };
type Step = string | [string, object];
let steps: Step[] = [], painted: string[] = [], thought: Input[] = [], painter: () => unknown = () => ({ image: "" });
const kept = new Map<string, { bytes: Uint8Array; type?: string }>();
/** The first bytes of a JPEG and enough of the rest to look like a picture. */
const jpeg = btoa(String.fromCharCode(0xff, 0xd8, ...Array.from({ length: 3000 }, (_, i) => i % 251)));
const env = {
  ENVIRONMENT: "local", ALLOWED_ORIGINS: "https://app.example.invalid", MINIMUM_APP_VERSION: "1", MAINTENANCE_MODE: "false", ACADEMIC_CORE_ENABLED: "true", SOCIAL_FEED_ENABLED: "true", MARKETPLACE_ENABLED: "true", PHASE_2_SCHEMA_READY: "true", PHASE_3_SCHEMA_READY: "true",
  UNIFIED_SCHEMA_READY: "true", PAYMENTS_ENABLED: "false", AI_ASSISTANT_ENABLED: "true", JWT_SECRET: "test-only-signing-key-not-for-deployment-12345678", OTP_PEPPER: "test-only-pepper", KYC_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), PUBLIC_API_ORIGIN: "https://api.example.invalid",
  MEDIA_BUCKET: { put: async (key: string, bytes: Uint8Array, options: { httpMetadata?: { contentType?: string } }) => { kept.set(key, { bytes, ...(options.httpMetadata?.contentType ? { type: options.httpMetadata.contentType } : {}) }); }, delete: async (key: string) => { kept.delete(key); } },
  AI: { run: async (model: string, input: Input) => {
    if (model === PAINTER) { painted.push(input.prompt!); return painter(); }
    thought.push(structuredClone(input)); const next = steps.shift() ?? "Nothing more to say.";
    return { choices: [{ message: typeof next === "string" ? { content: next } : { content: null, tool_calls: [{ id: "a", type: "function", function: { name: next[0], arguments: JSON.stringify(next[1]) } }] } }], usage: { prompt_tokens: 3000, completion_tokens: 100 } };
  } },
} as unknown as Bindings;
let token = "";
const jobs: Promise<unknown>[] = [], context = { waitUntil: (job: Promise<unknown>) => { jobs.push(job); }, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
async function say(message: string) {
  const response = await app.request("https://api.example.invalid/v1/admin/noah/chat", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ threadId: null, message }) }, env, context);
  await Promise.all(jobs.splice(0)); const json = await response.json() as { threadId: string; answer: { text: string; pictures?: { url: string; words: string }[] } };
  expect(response.status, JSON.stringify(json)).toBe(200); return { ...json.answer, thread: json.threadId };
}
const lastTool = () => String(thought.at(-1)!.messages!.filter((message) => message.role === "tool").at(-1)?.content);
const scene = { scene: "Nigerian students walk under tall trees on a green campus at sunset, warm light, soft painted style", title: "Campus at sunset" };

beforeAll(async () => {
  db = await currentDatabase();
  await db.query("insert into public.universities(id,name,slug,updated_at) values($1,'Test University','test-university',now()) on conflict do nothing", [school]);
  await db.query("insert into public.users(id,email,password_hash,email_verified_at,updated_at) values($1,'gideon@example.invalid','test-only',now(),now())", [owner]);
  await db.query("insert into public.profiles(id,user_id,username,display_name,university_id,updated_at) values(gen_random_uuid(),$1,'gideon','Gideon Test',$2,now())", [owner, school]);
  await db.query("insert into public.operator_roles(user_id,role) values($1,'PLATFORM_ADMIN')", [owner]);
  token = (await createSession(env, { id: owner, email: "gideon@example.invalid", roles: ["STUDENT"], operatorRoles: ["PLATFORM_ADMIN"], universityId: school })).accessToken;
  vi.stubGlobal("fetch", async () => Response.json({ ok: true }));
}, 120_000);
beforeEach(() => { steps = []; painted = []; thought = []; painter = () => ({ image: jpeg }); restingPlaces().clear(); });
afterAll(async () => { vi.unstubAllGlobals(); await db?.close(); });

describe("Noah draws", () => {
  it("knows that he can, when he is asked like this morning", async () => {
    steps = ["Yes. Tell me what you want to see."];
    expect((await say("Can you generate image casually like here")).text).toBe("Yes. Tell me what you want to see.");
    expect(thought[0]!.tools!.map((entry) => entry.function.name)).toContain("draw_picture"); expect(String(thought[0]!.messages![0]!.content)).toMatch(/You can draw: draw_picture/);
    expect(choose("how is sales doing today")).not.toContain("drawing");
  });
  it("shows the picture under his answer, keeps it, and remembers it", async () => {
    steps = [["draw_picture", scene], "Here is your campus at sunset."];
    const answer = await say("Draw me our campus at sunset"); expect(answer.text).toBe("Here is your campus at sunset.");
    expect(answer.pictures).toEqual([{ url: expect.stringMatching(/^https:\/\/api\.example\.invalid\/v1\/media\/[0-9a-f-]{36}$/), words: "Campus at sunset" }]);
    expect(painted).toHaveLength(1); expect(painted[0]).toContain(scene.scene); expect(painted[0]).toContain("Editorial illustration"); expect(painted[0]).toMatch(/No text, no letters, no logo\.$/); expect(neuronsOf(PAINTER, {}, { image: jpeg })).toBe(58);
    const id = answer.pictures![0]!.url.split("/").at(-1), row = (await db.query<{ kind: string; content_type: string; object_key: string; size_bytes: string }>("select kind,content_type,object_key,size_bytes from public.media_objects where id=$1", [id])).rows[0]!;
    expect(row).toMatchObject({ kind: "post", content_type: "image/jpeg" }); expect(kept.get(row.object_key)).toMatchObject({ type: "image/jpeg" }); expect(kept.get(row.object_key)!.bytes.byteLength).toBe(3002); expect(Number(row.size_bytes)).toBe(3002);
    const saved = (await db.query<{ data: { pictures?: unknown } }>("select data from app_private.noah_messages where thread_id=$1 and role='assistant'", [answer.thread])).rows[0]!;
    expect(saved.data.pictures).toEqual(answer.pictures);
  });
  it("does not draw what it should not, and says plainly why nothing came", async () => {
    steps = [["draw_picture", { scene: "A naked woman on a beach", title: "Beach" }], "That is nothing I draw."]; expect((await say("draw something hot")).pictures).toBeUndefined(); expect(painted).toHaveLength(0); expect(lastTool()).toMatch(/nothing you draw/);
    painter = () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); };
    steps = [["draw_picture", scene], "Not right now."]; expect((await say("draw the campus again")).pictures).toBeUndefined(); expect(lastTool()).toMatch(/free AI allowance of today is used up/);
    painter = () => ({ image: "" }); steps = [["draw_picture", scene], "Not right now."]; await say("draw the campus again"); expect(lastTool()).toMatch(/did not answer/);
    painter = () => ({ image: btoa("x".repeat(3000)) }); steps = [["draw_picture", scene], "Not right now."]; await say("draw the campus again"); expect(lastTool()).toMatch(/no picture/);
  });
  it("stops at twelve pictures a day, because students share the allowance", async () => {
    await db.query("insert into public.media_objects(id,owner_user_id,kind,object_key,content_type,size_bytes,original_name) select gen_random_uuid(),$1,'post','drawn/'||n,'image/jpeg',10,'noah-drawing.jpg' from generate_series(1,12) n", [owner]);
    steps = [["draw_picture", scene], "Tomorrow again."]; expect((await say("draw one more")).pictures).toBeUndefined(); expect(painted).toHaveLength(0); expect(lastTool()).toMatch(/12 pictures in the last 24 hours/);
  });
  it("shows it on Slack, or at least a link to it", async () => {
    const blocks = answerBlocks({ text: "Here it is.", charts: [], actions: [], sources: [], pictures: [{ url: "https://api.example.invalid/v1/media/1", words: "Campus at sunset" }] });
    expect(blocks[1]).toEqual({ type: "image", image_url: "https://api.example.invalid/v1/media/1", alt_text: "Campus at sunset" });
    const sent: { blocks?: { type: string; text?: { text: string } }[] }[] = [], before = globalThis.fetch;
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => { sent.push(JSON.parse(String(init.body))); return Response.json(sent.length === 1 ? { ok: false, error: "invalid_blocks" } : { ok: true, ts: "1" }); });
    try { expect((await postSlack("xoxb-test", { channel: "D1", text: "Here it is.", blocks })).ok).toBe(true); } finally { vi.stubGlobal("fetch", before); }
    expect(sent[1]!.blocks!.map((block) => block.type)).toEqual(["section", "section"]); expect(sent[1]!.blocks![1]!.text!.text).toBe("<https://api.example.invalid/v1/media/1|Open the picture>");
  });
});
