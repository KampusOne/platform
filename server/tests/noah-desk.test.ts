import { createHmac } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { currentDatabase } from "./helpers/current-database";
import { testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { app } from "../src/app";
import { sendAlerts } from "../src/noah/alerts";
import { NoahDesk } from "../src/noah/desk";
import { fit, restingPlaces, type ChatMessage } from "../src/noah/model";
import { LATER } from "../src/noah/reminders";
import { createSession } from "../src/services/sessions";
import type { Bindings } from "../src/types";

let db: PGlite;
vi.mock("../src/lib/database", () => ({ database: () => testDatabaseAdapter(db), sqlClient: () => testSqlClient(db), firstRow: (result: { rows: unknown[] }) => result.rows[0] }));

const id = (n: number) => "93000000-0000-4000-8000-" + String(n).padStart(12, "0"), owner = id(11);
const sent: { method: string; body: Record<string, unknown> }[] = [], questions: string[] = [], fetched: { url: string; key: string }[] = [];
/** What the backup was asked. */
const asked: { model: string; messages: ChatMessage[]; tools?: { function: { name: string } }[]; max_completion_tokens: number }[] = [];
let heardWords = "", seenWords = "";
let answer: (messages: ChatMessage[]) => string = () => "Fine.", groq: () => Response = () => new Response("{}", { status: 429, headers: { "Retry-After": "7" } }), slackDown = false;
const env = {
  ENVIRONMENT: "local", ALLOWED_ORIGINS: "https://app.example.invalid", MINIMUM_APP_VERSION: "1", MAINTENANCE_MODE: "false", PHASE_2_SCHEMA_READY: "true", PHASE_3_SCHEMA_READY: "true", UNIFIED_SCHEMA_READY: "true", AI_ASSISTANT_ENABLED: "true",
  JWT_SECRET: "test-only-signing-key-not-for-deployment-12345678", OTP_PEPPER: "test-only-pepper", KYC_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), PUBLIC_API_ORIGIN: "https://api.example.invalid", GROQ_API_KEY: "gsk_test",
  KIRA_WORKERS_TRANSCRIBE: "true",
  AI: { run: async (_model: string, input: { messages: ChatMessage[]; audio?: string }) => { if (input.audio) return { text: heardWords }; if (Array.isArray(input.messages.at(-1)!.content)) return { choices: [{ message: { content: seenWords } }] }; questions.push(input.messages.at(-1)!.content); return { choices: [{ message: { content: answer(input.messages) } }] }; } },
} as unknown as Bindings;
/** The storage of a Durable Object, and an alarm that the test rings itself. */
function desk() {
  const kept = new Map<string, unknown>();
  let alarm: number | null = null;
  const storage = {
    get: async (key: string) => structuredClone(kept.get(key)), put: async (key: string | Record<string, unknown>, value?: unknown) => { for (const [name, entry] of typeof key === "string" ? [[key, value] as const] : Object.entries(key)) kept.set(name, structuredClone(entry)); },
    delete: async (key: string) => kept.delete(key), deleteAll: async () => { kept.clear(); }, setAlarm: async (time: number) => { alarm = time; },
  };
  const made = new NoahDesk({ storage } as unknown as DurableObjectState, env);
  return { kept, alarm: () => alarm, start: (order: object) => made.fetch(new Request("https://desk.internal/start", { method: "POST", body: JSON.stringify(order) })), ring: async () => { alarm = null; await made.alarm(); }, async finish() { for (let turn = 0; alarm !== null && turn < 12; turn++) await this.ring(); } };
}
const rows = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) => (await db.query<T>(text, values)).rows;
const newThread = async () => (await rows<{ id: string }>("insert into app_private.noah_threads(owner,channel) values($1,'SLACK') returning id", [owner]))[0]!.id;
const posts = () => sent.filter((entry) => entry.method === "chat.postMessage").map((entry) => entry.body);

beforeAll(async () => {
  db = await currentDatabase();
  await db.query("insert into public.users(id,email,password_hash,email_verified_at,updated_at) values($1,'desk@example.invalid','test-only',now(),now())", [owner]);
  await db.query("insert into public.profiles(id,user_id,username,display_name,updated_at) values(gen_random_uuid(),$1,'gideon','Gideon Test',now())", [owner]);
  await db.query("insert into public.operator_roles(user_id,role) values($1,'PLATFORM_ADMIN')", [owner]);
  vi.stubGlobal("fetch", async (input: unknown, init?: { body?: string; headers?: Record<string, string> }) => {
    const url = String((input as { url?: string })?.url ?? input);
    if (url.startsWith("https://files.slack.com/")) { fetched.push({ url, key: init?.headers?.Authorization ?? "" }); return new Response(new Uint8Array(1200).fill(7), { headers: { "Content-Type": url.endsWith("png") ? "image/png" : "audio/mp4" } }); }
    if (url.includes("groq.com")) { asked.push(JSON.parse(init!.body!) as (typeof asked)[number]); return groq(); }
    const method = url.split("/").at(-1)!, body = init?.body?.startsWith("{") ? JSON.parse(init.body) as Record<string, unknown> : {};
    sent.push({ method, body });
    if (method === "auth.test") return Response.json({ ok: true, team_id: "T1", team: "Test team", user_id: "UNOAH" });
    if (slackDown) return Response.json({ ok: false, error: "internal_error" });
    return Response.json({ ok: true, ts: "9." + sent.length, channel: { id: "D1" } });
  });
  const token = (await createSession(env, { id: owner, email: "desk@example.invalid", roles: ["STUDENT"], operatorRoles: ["PLATFORM_ADMIN"], universityId: null })).accessToken;
  const response = await app.request("https://api.example.invalid/v1/admin/noah/slack", { method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify({ token: "xoxb-" + "1".repeat(30), signing: "a".repeat(32) }) }, env);
  expect(response.status).toBe(200);
  await db.query("insert into app_private.noah_slack_people(team_id,slack_user_id,user_id) values('T1','U1',$1)", [owner]);
}, 120_000);
beforeEach(() => { sent.length = 0; asked.length = 0; questions.length = 0; restingPlaces().clear(); slackDown = false; answer = () => "Fine."; groq = () => new Response("{}", { status: 429, headers: { "Retry-After": "7" } }); });
afterAll(async () => { vi.unstubAllGlobals(); await db?.close(); });

describe("the desk of Noah", () => {
  it("answers messages that arrive while he works, together and in order", async () => {
    const work = desk(), threadId = await newThread(), slack = (ts: string) => ({ channel: "D1", thread: null, ts });
    answer = (messages) => "Answer to: " + messages.at(-1)!.content.replace(/\n/g, " + ");
    expect(await (await work.start({ threadId, staffId: owner, question: "Explain what we should do first", about: null, slack: slack("1") })).json()).toEqual({ queued: false });
    expect(await (await work.start({ threadId, staffId: owner, question: "And explain what comes after it", about: null, slack: slack("2") })).json()).toEqual({ queued: true });
    expect(await (await work.start({ threadId, staffId: owner, question: "Keep it very short for the team", about: null, slack: slack("3") })).json()).toEqual({ queued: true });
    await work.finish();
    expect(posts().map((post) => post.text)).toEqual(["Answer to: Explain what we should do first", "Answer to: And explain what comes after it + Keep it very short for the team"]);
    // Every message loses its eyes, so none of them looks forgotten.
    expect(sent.filter((entry) => entry.method === "reactions.remove").map((entry) => entry.body.timestamp).sort()).toEqual(["1", "2", "3"]);
    expect(work.kept.size).toBe(0);
  });

  it("waits a moment for a free model instead of giving up", async () => {
    const work = desk(), threadId = await newThread();
    let busy = true;
    answer = () => { if (busy) throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); return "Never."; };
    await work.start({ threadId, staffId: owner, question: "Explain what we should do first", about: null, slack: { channel: "D1", thread: null, ts: "1" } });
    await work.ring();
    // All three places on the other account said: seven seconds.
    expect(posts()).toHaveLength(0); expect(work.alarm()! - Date.now()).toBeGreaterThan(5_000); expect(work.alarm()! - Date.now()).toBeLessThan(9_000);
    expect((await rows<{ working: { step: string } }>("select working from app_private.noah_threads where id=$1", [threadId]))[0]!.working.step).toMatch(/Waiting for a free moment/);
    busy = false; restingPlaces().clear();
    restingPlaces().set("cloudflare", Date.now() + 600_000);
    groq = () => Response.json({ choices: [{ message: { content: "Start with the timetable." } }] });
    await work.finish();
    expect(posts().map((post) => post.text)).toEqual(["Start with the timetable."]);
  });

  it("tells the truth in the end, once, when no model comes back", async () => {
    const work = desk(), threadId = await newThread();
    answer = () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); };
    groq = () => new Response("{}", { status: 429, headers: { "Retry-After": "3000" } });
    await work.start({ threadId, staffId: owner, question: "Explain what we should do first this year", about: null, slack: { channel: "D1", thread: null, ts: "1" } });
    await work.finish();
    expect(posts()).toHaveLength(1); expect(String(posts()[0]!.text)).toMatch(/allowance is used up.*I kept your message/s);
  });

  it("asks the backup in the talk that got a stock reply on 29 December, and it answers", async () => {
    const work = desk(), threadId = await newThread(), stock = "Today's free AI allowance is used up, and our backup is at its limit too, so I cannot work this one out right now. I can think freely again after 1 AM.\nNumbers, a post link to take down, a person's record, how an email is going and your list still work at once.";
    const talk: [string, string][] = [["user", "How many email templates do we have"], ["assistant", "I can prepare new ones for you anytime. " + "Each has a look, a banner and a button. ".repeat(40)], ["user", "Explain KampusOne and pitch it to me"], ["assistant", "KampusOne is one app for campus life: news, stories, groups, tutorials, products, support and Kira. " + "Students buy, sell, study and talk there. ".repeat(50)], ["user", "Tag Ada as ambassador and check the storage"], ["assistant", "Done."], ["user", "OMG :cold_sweat:"], ["assistant", stock]];
    for (const [role, content] of talk) await db.query("insert into app_private.noah_messages(thread_id,role,content,data) values($1,$2,$3,'{}')", [threadId, role, content]);
    answer = () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); };
    groq = () => Response.json({ choices: [{ message: { content: "Three things hold us back. The first is the price of data." } }] });
    await work.start({ threadId, staffId: owner, question: "Explain what holds back the posts, the news, the staff, the emails and the tags on people this month", about: null, slack: { channel: "D1", thread: null, ts: "1" } });
    await work.finish();
    expect(posts().map((post) => post.text)).toEqual(["Three things hold us back. The first is the price of data."]);
    expect(asked).toHaveLength(1);
    const body = asked[0]!, size = JSON.stringify(body.messages).length / 3.6 + JSON.stringify(body.tools).length / 3.6;
    expect(size).toBeLessThan(6_000); expect(body.max_completion_tokens).toBeGreaterThan(1_500);
    // The question, the last exchange and the way back to every other tool are there. The stock reply is not.
    expect(body.messages.at(-1)!.content).toMatch(/^Explain what holds back/); expect(JSON.stringify(body.messages)).toMatch(/Tag Ada as ambassador/); expect(JSON.stringify(body.messages)).not.toMatch(/allowance is used up/);
    expect(body.tools!.map((tool) => tool.function.name)).toContain("open_tools"); expect(body.tools!.length).toBeGreaterThanOrEqual(8);
  });

  it("still talks when the backup refuses his tools", async () => {
    const work = desk(), threadId = await newThread();
    answer = () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); };
    groq = () => asked.at(-1)!.tools?.length ? Response.json({ error: { message: "tools.0.function.parameters: invalid schema" } }, { status: 400 }) : Response.json({ choices: [{ message: { content: "I would start with the timetable." } }] });
    await work.start({ threadId, staffId: owner, question: "Explain what we should do first", about: null, slack: { channel: "D1", thread: null, ts: "1" } }); await work.finish();
    expect(posts().map((post) => post.text)).toEqual(["I would start with the timetable."]); expect(asked).toHaveLength(2);
    expect(asked[1]!.model).toBe(asked[0]!.model); expect(String(asked[1]!.messages[0]!.content)).toMatch(/you have no tools/);
  });

  it("keeps his promise quietly: he tries again until he can think, and only then writes", async () => {
    const work = desk(), threadId = await newThread(), task = LATER + "Explain what we should do first this year";
    await db.query("delete from app_private.noah_follow_ups"); await db.query("insert into app_private.noah_follow_ups(owner,thread_id,task,due_at,state,runs,last_run_at) values($1,$2,$3,now(),'DONE',1,now())", [owner, threadId, task]);
    answer = () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); }; groq = () => new Response("{}", { status: 429, headers: { "Retry-After": "3000" } });
    const order = { threadId, staffId: owner, question: "Your reminder is due. Do this now and give me the result: " + task, about: null, slack: { channel: "D1", thread: null }, reminder: true };
    await work.start(order); await work.finish();
    expect(posts()).toHaveLength(0); expect(await rows("select state,(due_at>now()+interval '50 minutes') later from app_private.noah_follow_ups")).toEqual([{ state: "WAITING", later: true }]);
    expect(await rows("select 1 from app_private.noah_messages where thread_id=$1", [threadId])).toHaveLength(0);
    answer = () => "Start with the timetable."; restingPlaces().clear();
    await db.query("update app_private.noah_follow_ups set state='DONE'"); await work.start(order); await work.finish();
    // Hours later he has to say what he answers, and the words of the clock are no message of the owner.
    expect(posts().map((post) => post.text)).toEqual(["You asked: “Explain what we should do first this year”\nStart with the timetable."]);
    expect(await rows("select role,content,data->>'followUp' late from app_private.noah_messages where thread_id=$1", [threadId])).toEqual([{ role: "assistant", content: "You asked: “Explain what we should do first this year”\nStart with the timetable.", late: "true" }]);
    expect(String(asked.at(-1)!.messages[0]!.content)).toMatch(/About yourself\n- You think with free open models/);
    // After forty tries he stops and says so instead of trying for ever.
    await db.query("update app_private.noah_follow_ups set state='DONE',runs=40"); answer = () => { throw new Error("4006: used up your daily free allocation"); }; restingPlaces().clear();
    await work.start(order); await work.finish(); expect(posts()).toHaveLength(2);
  });
});

describe("alerts", () => {
  const alert = (title: string, key: string) => db.query("insert into app_private.noah_alerts(kind,title,body,path,dedupe_key) values('PAYMENT',$1,'From the marketplace','/admin/finance',$2)", [title, key]);
  const state = async (key: string) => (await rows<{ slack_state: string }>("select slack_state from app_private.noah_alerts where dedupe_key=$1", [key]))[0]!.slack_state;
  it("reach the owner's own chat with Noah while no channel is chosen", async () => {
    await alert("₦2,000 from Ada", "test:1");
    await sendAlerts(env);
    expect(posts()).toHaveLength(1); expect(posts()[0]).toMatchObject({ channel: "D1", text: "₦2,000 from Ada" });
    expect(await state("test:1")).toBe("SENT");
  });
  it("wait for the next minute when Slack is away", async () => {
    slackDown = true;
    await alert("₦3,000 from Ada", "test:2");
    await sendAlerts(env);
    expect(await state("test:2")).toBe("WAITING");
    slackDown = false;
    await sendAlerts(env);
    expect(await state("test:2")).toBe("SENT");
  });
});

describe("what he sends in Slack besides words", () => {
  const slackEvent = async (event: object, key: string) => {
    const body = JSON.stringify({ type: "event_callback", event_id: key, team_id: "T1", event: { type: "message", subtype: "file_share", channel_type: "im", user: "U1", channel: "D1", ts: "5.0", ...event } }), at = String(Math.floor(Date.now() / 1000)), work: Promise<unknown>[] = [];
    const response = await app.request("https://api.example.invalid/v1/slack/events", { method: "POST", headers: { "Content-Type": "application/json", "X-Slack-Request-Timestamp": at, "X-Slack-Signature": "v0=" + createHmac("sha256", "a".repeat(32)).update("v0:" + at + ":" + body).digest("hex") }, body }, env, { waitUntil: (job: Promise<unknown>) => { work.push(job); }, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext);
    await Promise.all(work);
    return response.status;
  };
  it("writes a voice note down, shows what it heard and answers it", async () => {
    heardWords = "How many users do we have"; fetched.length = 0;
    expect(await slackEvent({ text: "", files: [{ mimetype: "audio/mp4", size: 2000, url_private_download: "https://files.slack.com/files-pri/T1-F1/download/audio_message.m4a" }] }, "V1")).toBe(200);
    expect(posts().map((post) => post.text)).toEqual(["I heard: “How many users do we have”", expect.stringMatching(/1 active user/)]);
    // The key goes to Slack's file address and nowhere else.
    expect(fetched).toEqual([{ url: "https://files.slack.com/files-pri/T1-F1/download/audio_message.m4a", key: "Bearer xoxb-" + "1".repeat(30) }]);
  });
  it("looks at a picture and remembers it for the next message", async () => {
    seenWords = "A payment screen of a bank with the words Transfer failed.";
    await slackEvent({ text: "", files: [{ mimetype: "image/png", size: 2000, url_private: "https://files.slack.com/files-pri/T1-F2/screen.png" }] }, "V2");
    expect(posts().map((post) => post.text)).toEqual(["A payment screen of a bank with the words Transfer failed.\nWhat should I do with it?"]);
    sent.length = 0; answer = (messages) => (messages.some((message) => message.content.includes("Transfer failed")) ? "It says the transfer failed." : "I do not know it.");
    await slackEvent({ subtype: undefined, text: "Explain what the problem in it could be" }, "V3");
    expect(posts().at(-1)!.text).toBe("It says the transfer failed.");
  });
  it("opens nothing from another address and says what it cannot open", async () => {
    fetched.length = 0;
    await slackEvent({ text: "", files: [{ mimetype: "image/png", size: 10, url_private: "https://files.slack.com.evil.example/x.png" }] }, "V4");
    await slackEvent({ text: "", files: [{ mimetype: "application/zip", size: 10, url_private: "https://files.slack.com/files-pri/T1-F3/a.zip" }] }, "V5");
    expect(fetched).toEqual([]); expect(posts()).toHaveLength(2);
    expect(String(posts()[0]!.text)).toMatch(/could not open that picture/); expect(String(posts()[1]!.text)).toMatch(/cannot open that kind of file/);
  });
});

it("makes a long talk fit into a small place without losing the question", () => {
  const talk: ChatMessage[] = [{ role: "system", content: "You are Noah." }, ...Array.from({ length: 12 }, (_, index): ChatMessage => ({ role: index % 2 ? "assistant" : "user", content: index + " " + "old words ".repeat(300) })), { role: "user", content: "How is Ada doing?" }, { role: "assistant", content: "", tool_calls: [{ id: "a", type: "function", function: { name: "customer_record", arguments: "{}" } }] }, { role: "tool", tool_call_id: "a", name: "customer_record", content: "x".repeat(12_000) }];
  const small = fit(talk, [], 1500)!;
  expect(JSON.stringify(small).length / 3.6).toBeLessThan(1500);
  expect(small[0]!.content).toBe("You are Noah."); expect(small[1]!.content).toBe("How is Ada doing?"); expect(small.at(-1)!.content).toMatch(/shortened/);
  // The original is untouched, so a larger place still gets everything.
  expect(talk).toHaveLength(16); expect(talk.at(-1)!.content).toHaveLength(12_000);
  expect(fit(talk, [], 100)).toBeNull();
});

it("answers a student in the owner's words from a Slack thread while no model is free, and still knows the numbers there", async () => {
  const student = id(12), request = id(31);
  await db.query("insert into public.users(id,email,password_hash,email_verified_at,updated_at) values($1,'anibe@example.invalid','test-only',now(),now())", [student]);
  await db.query("insert into public.profiles(id,user_id,username,display_name,updated_at) values(gen_random_uuid(),$1,'storm','Anibe Test',now())", [student]);
  await db.query("insert into public.support_requests(id,user_id,category,subject,body,last_message_at) values($1,$2,'ACCOUNT','Testing','Na ai be this?',now())", [request, student]);
  await db.query("insert into app_private.noah_support_threads(request_id,slack_channel,slack_ts,sent_to) values($1,'D1','77.7',0)", [request]);
  answer = () => { throw new Error("4006: you have used up your daily free allocation of 10,000 neurons"); };
  groq = () => new Response("{}", { status: 429, headers: { "Retry-After": "3000" } });
  const inThread = async (question: string) => { sent.length = 0; const work = desk(), threadId = await newThread(); await work.start({ threadId, staffId: owner, question, about: request, slack: { channel: "D1", thread: "77.7", ts: "1" } }); await work.finish(); return String(posts().at(-1)!.text); };
  expect(await inThread("Reply it say yes na ai and i dey here to help you okay")).toMatch(/Yes na ai and i dey here to help you/);
  expect((await rows<{ body: string }>("select body from public.support_request_messages where request_id=$1 and author_role='STAFF'", [request])).map((row) => row.body)).toEqual(["Yes na ai and i dey here to help you."]);
  expect(await inThread("How many users do we have")).toMatch(/2 active users/);
  expect(await inThread("I think he is only testing us")).toMatch(/Write “tell them: …”/);
});
