import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { currentDatabase } from "./helpers/current-database";
import { testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { app } from "../src/app";
import { restingPlaces } from "../src/noah/model";
import { checkArrivals } from "../src/services/mail-arrivals";
import { createSession } from "../src/services/sessions";
import type { Bindings } from "../src/types";

let db: PGlite;
vi.mock("../src/lib/database", () => ({ database: () => testDatabaseAdapter(db), sqlClient: () => testSqlClient(db), firstRow: (result: { rows: unknown[] }) => result.rows[0] }));

/** The owner talks with Noah the way he does on his phone. In most of these tests no model answers at all. */
const id = (n: number) => "92000000-0000-4000-8000-" + String(n).padStart(12, "0");
const owner = id(11), student = id(12), other = id(13), persona = id(31), campaign = id(32);
const people: [string, string, string][] = [[owner, "gideon", "Gideon Test"], [student, "cranos", "Onos Shadow"], [other, "ada", "Ada Obi"]];
type Step = string | [string, object][] | Error;
const asked: { model: string; input: { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] } }[] = [];
let steps: Step[] | "gone" = "gone";
const env = {
  ENVIRONMENT: "local", ALLOWED_ORIGINS: "https://app.example.invalid", MINIMUM_APP_VERSION: "1", MAINTENANCE_MODE: "false", ACADEMIC_CORE_ENABLED: "true", SOCIAL_FEED_ENABLED: "true", MARKETPLACE_ENABLED: "true",
  PHASE_2_SCHEMA_READY: "true", PHASE_3_SCHEMA_READY: "true", UNIFIED_SCHEMA_READY: "true", PAYMENTS_ENABLED: "false", AI_ASSISTANT_ENABLED: "true", FEED_DISCOVERY_V2: "true", FEED_REVIEW_ENABLED: "true",
  JWT_SECRET: "test-only-signing-key-not-for-deployment-12345678", OTP_PEPPER: "test-only-pepper", KYC_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), PUBLIC_API_ORIGIN: "https://api.example.invalid",
  AI: { run: async (model: string, input: (typeof asked)[number]["input"]) => {
    asked.push({ model, input: structuredClone(input) });
    // Cloudflare refuses the whole request for one message without words.
    if (input.messages.some((message) => message.content === null)) throw new Error("5006: Error: oneOf at '/' not met, Type mismatch of '/messages/2/content', 'string' not in 'null'");
    if (steps === "gone") throw new Error("4006: you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare's Workers Paid plan");
    const next = steps.shift() ?? "Nothing more to say.";
    if (next instanceof Error) throw next;
    return { choices: [{ message: typeof next === "string" ? { content: next } : { content: null, tool_calls: next.map(([name, args], index) => ({ id: "call" + index, type: "function", function: { name, arguments: JSON.stringify(args) } })) } }], usage: { prompt_tokens: 3000, completion_tokens: 100 } };
  } },
} as unknown as Bindings;
let token = "", thread: string | null = null, school = id(1);
const jobs: Promise<unknown>[] = [], context = { waitUntil: (job: Promise<unknown>) => { jobs.push(job); }, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const rows = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) => (await db.query<T>(text, values)).rows;
async function call(method: string, path: string, body?: unknown) {
  const response = await app.request("https://api.example.invalid" + path, { method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env, context);
  await Promise.all(jobs.splice(0));
  return { status: response.status, json: await response.json().catch(() => null) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
type Said = { text: string; actions: { id: string; title: string }[]; links?: { title: string; path: string }[] };
async function say(message: string): Promise<Said> {
  const { status, json } = await call("POST", "/v1/admin/noah/chat", { threadId: thread, message });
  expect(status, JSON.stringify(json)).toBe(200);
  thread = json.threadId;
  return json.answer;
}
const link = (post: string) => "https://kampusone.app/s/post/" + post;
async function post(n: number, title: string, body: string) {
  await db.query("insert into public.feed_posts(id,source_id,university_id,author_user_id,category,title,summary,body,audience,status,published_at,updated_at) values($1,$2,$3,$4,'UPDATE',$5,$5,$6,'{\"visibility\":\"PUBLIC\"}','PUBLISHED',now()-interval '1 hour',now())", [id(n), id(21), school, student, title, body]);
  return id(n);
}

beforeAll(async () => {
  db = await currentDatabase();
  // The list of schools is part of the migrations, so this one may be there already.
  school = (await rows<{ id: string }>("select id from public.universities where name='University of Benin'"))[0]?.id ?? school;
  await db.query("insert into public.universities(id,name,slug,updated_at) values($1,'University of Benin','university-of-benin',now()) on conflict do nothing", [school]);
  for (const [person, username, name] of people) {
    await db.query("insert into public.users(id,email,password_hash,email_verified_at,updated_at) values($1,$2,'test-only',now(),now())", [person, username + "@example.invalid"]);
    await db.query("insert into public.profiles(id,user_id,username,display_name,university_id,updated_at) values(gen_random_uuid(),$1,$2,$3,$4,now())", [person, username, name, school]);
  }
  await db.query("insert into public.operator_roles(user_id,role) values($1,'PLATFORM_ADMIN')", [owner]);
  await db.query("insert into public.content_sources(id,university_id,name,verified) values($1,$2,'Students',true)", [id(21), school]);
  token = (await createSession(env, { id: owner, email: "gideon@example.invalid", roles: ["STUDENT"], operatorRoles: ["PLATFORM_ADMIN"], universityId: school })).accessToken;
  vi.stubGlobal("fetch", async () => Response.json({ ok: true }));
}, 120_000);
beforeEach(() => { steps = "gone"; asked.length = 0; thread = null; restingPlaces().clear(); });
afterAll(async () => { vi.unstubAllGlobals(); await db?.close(); });

describe("Noah answers his boss", () => {
  it("knows whether pictures are read and the voice works at this moment, and names the email templates", async () => {
    const more = env as unknown as Record<string, unknown>;
    expect((await say("Is OCR working currently")).text).toMatch(/^Not right now\. The free allowance on Cloudflare is used up, and no other/);
    // Once the uses are written down, he knows when there is room again.
    await db.query("insert into app_private.ai_daily_usage(scope,scope_key,day,used) values('GLOBAL','NEURONS '||to_char((now()-interval '20 hours') at time zone 'UTC','HH24'),((now()-interval '20 hours') at time zone 'UTC')::date,11000)");
    expect((await say("Is OCR working currently")).text).toMatch(/^Not before about \d{1,2} [AP]M(?: tomorrow)?\. /);
    more.GROQ_API_KEY = "test"; more.GEMINI_API_KEY = "test";
    more.PRIVATE_BUCKET = { get: async (key: string) => (key.includes("natural-voice") ? { json: async () => ({ at: new Date().toISOString(), reason: "Google refused the expressive voice (403). PERMISSION_DENIED: Please set up billing." }) } : null), put: async () => undefined };
    try {
      expect((await say("is kira reading timetables now?")).text).toMatch(/spare reader.*one picture a minute\. Google's reader is off because the project behind its key has no billing\.$/);
      expect((await say("does kira's voice work")).text).toMatch(/The free allowance on Cloudflare is used up, so phones and browsers read with their own voice until about \d{1,2} [AP]M(?: tomorrow)?\.$/);
      expect((await say("is everything working")).text).toMatch(/Google refuses Kira's natural voice until the project behind its key has billing/);
      steps = ["ok", "ok"];
      expect((await say("why is kira's voice not working")).text).toMatch(/not with the natural voice\. Google refuses it because the project behind the key has no billing\. The standard voice reads instead, with 1,000 characters left today/);
      expect((await say("is the scanner working")).text).toMatch(/^Yes\. I just asked/);
    } finally { delete more.GROQ_API_KEY; delete more.GEMINI_API_KEY; delete more.PRIVATE_BUCKET; steps = "gone"; await db.query("delete from app_private.ai_daily_usage where scope_key like 'NEURONS%'"); }
    expect((await say("Can you read images i upload to you here")).text).toMatch(/^Yes/); expect((await say("can you read pdfs")).text).toMatch(/^Not files like PDFs yet/);
    const templates = await say("How many email templates do we have");
    expect(templates.text).toMatch(/^7 to start from: New in the app, .* and School date\./); expect(templates.links?.[0]?.path).toBe("/admin/content/email");
    // Something else about pictures or emails is no question about the state of things.
    asked.length = 0; await say("send an email about reading results to everyone in 300 level engineering"); expect(asked.length).toBeGreaterThan(0);
    await db.query("delete from app_private.noah_follow_ups");
  });
  it("knows the plain numbers while no model is free", async () => {
    expect((await say("How many users do we have now")).text).toMatch(/\b3 active users\b/);
    expect((await say("How much do we have in revenue now")).text).toMatch(/No payment has come in yet/);
    expect((await say("What's happening")).text).toMatch(/3 people joined today: .*Onos Shadow/s);
    expect((await say("What things are waiting")).text.length).toBeGreaterThan(10);
    expect((await say("how many students in uniben")).text).toMatch(/3 active users at UNIBEN/);
    // None of this needed the model, so the allowance that Kira shares was not touched.
    expect(asked).toHaveLength(0);
  });

  it("takes a post down when the link and the order come in separate messages, and puts it back", async () => {
    const item = await post(41, "Quiz answers", "Pay me five thousand and I send the exam answers");
    const opened = await say(link(item));
    expect(opened.text).toMatch(/That is a post by Onos Shadow/);
    const down = await say("Take this post down");
    expect(down.text).toMatch(/^It is down: the post by Onos Shadow/);
    expect((await rows<{ status: string }>("select status from public.feed_posts where id=$1", [item]))[0]!.status).not.toBe("PUBLISHED");
    expect(await rows("select 1 from public.in_app_notifications where user_id=$1", [student])).not.toHaveLength(0);
    expect((await say("abeg put it back")).text).toMatch(/is back/);
    expect((await rows<{ status: string }>("select status from public.feed_posts where id=$1", [item]))[0]!.status).toBe("PUBLISHED");
    // The other way round: first the order, then the link with "This is the post".
    thread = null;
    expect((await say("Take this post down")).text).toMatch(/paste the link/);
    expect((await say(link(item) + "\n\nThis is the post")).text).toMatch(/^It is down/);
    expect(asked).toHaveLength(0);
  });

  it("does not take a question about a post for an order", async () => {
    const item = await post(47, "Room to share", "Two rooms near the main gate");
    await say(link(item));
    for (const words of ["should I take it down?", "can I take this down?", "we should take it down", "don't take it down", "why was it taken down?", "take it down tomorrow", "who took it down", "what happens when I take down a post"]) {
      steps = ["Let me think about it."];
      expect((await say(words)).text, words).toBe("Let me think about it.");
      expect((await rows<{ status: string }>("select status from public.feed_posts where id=$1", [item]))[0]!.status, words).toBe("PUBLISHED");
    }
  });

  it("uses his reason, also when it cannot be worded by a model", async () => {
    const item = await post(42, "Hostel", "This hostel agent is a thief");
    const down = await say(link(item) + " take it down because he is insulting somebody");
    expect(down.text).toMatch(/he is insulting somebody|insulting somebody/);
    expect(down.text).not.toMatch(/Nothing was changed/);
  });

  it("gives everything about a person, and knows who “this user” is", async () => {
    const first = await say("User that is named cranos");
    expect(first.text).toMatch(/\*\*Onos Shadow\*\* \(@cranos\), University of Benin/);
    expect(first.links?.[0]?.path).toBe("/admin/people?person=" + student);
    expect((await say("oh, give me all the record for this user")).text).toMatch(/Onos Shadow.*Clean record|Onos Shadow.*Look here/s);
    expect((await say("tag this user as Ambassador")).text).toMatch(/Onos Shadow is tagged Ambassador/);
    expect((await say("who is tagged ambassador")).text).toMatch(/1 person tagged ambassador: Onos Shadow/);
    expect((await say("everything about @cranos")).text).toMatch(/Tags: Ambassador/);
  });

  it("reports on the email he sent instead of writing another one", async () => {
    await db.query("insert into app_private.email_personas(id,display_name,description,created_by,updated_by) values($1,'KampusOne','Test','" + owner + "','" + owner + "')", [persona]).catch(async () => { await db.query("insert into app_private.email_personas(id,display_name) values($1,'KampusOne')", [persona]); });
    await db.query("insert into app_private.email_campaigns(id,created_by,updated_by,persona_id,kind,subject,body,status) values($1,$2,$2,$3,'MARKETING','Backend Test Notification','Noah is testing the backend','COMPLETED')", [campaign, owner, persona]);
    for (const [index, [person, username]] of people.entries()) await db.query("insert into app_private.email_recipients(campaign_id,campaign_revision,requested_by,user_id,email,kind,payload,status,provider_email_id) values($1,1,$2,$3,$4,'MARKETING','{}',$5,$6)", [campaign, owner, person, username + "@example.invalid", index < 2 ? "DELIVERED" : "BOUNCED", "mail" + index]);
    thread = (await rows<{ id: string }>("insert into app_private.noah_threads(owner,channel) values($1,'ADMIN') returning id", [owner]))[0]!.id;
    await db.query("insert into app_private.noah_actions(thread_id,requested_by,kind,title,preview,payload,status,decided_at,result) values($1,$2,'email','Email 3 people','{\"lines\":[]}',$3,'DONE',now(),'{\"message\":\"Sending now to 3 people.\"}')", [thread, owner, JSON.stringify({ campaignId: campaign, revision: 1, schoolId: null })]);
    const answer = await say("How's the email you sent going?");
    expect(answer.text).toMatch(/Backend Test Notification/); expect(answer.text).toMatch(/2 of 3/); expect(answer.text).toMatch(/could not reach Ada Obi/);
    expect(answer.actions).toHaveLength(0);
    expect((await say("has everybody received the mail")).text).toMatch(/2 of 3/);
    expect(await rows("select 1 from app_private.noah_actions where kind='email'")).toHaveLength(1);
  });

  it("asks the mail service what arrived, and says so when its key may not ask", async () => {
    await db.query("update app_private.email_recipients set status='ACCEPTED',accepted_at=now()-interval '1 minute',delivered_at=null where campaign_id=$1", [campaign]);
    await db.query("delete from app_private.email_delivery_events"); await db.query("delete from app_private.email_suppressions"); await db.query("update app_private.noah_settings set arrivals_state='{}'");
    const service = { ...env, RESEND_API_KEY: "re_test" } as Bindings, questions: string[] = [];
    const refuse = (async (url: string) => { questions.push(url); return new Response("{}", { status: 401 }); }) as unknown as typeof fetch;
    await checkArrivals(service, Date.now(), refuse);
    thread = (await rows<{ id: string }>("select thread_id id from app_private.noah_actions where kind='email'"))[0]!.id;
    expect((await say("how is the email going?")).text).toMatch(/our Resend key may only send/);
    // It is not asked again every minute while the key stays the same.
    expect(await checkArrivals(service, Date.now(), refuse)).toBe("asked lately"); expect(questions).toHaveLength(1);
    const listed = (async () => Response.json({ object: "list", has_more: false, data: [{ id: "mail0", last_event: "delivered", created_at: new Date().toISOString() }, { id: "mail1", last_event: "opened", created_at: new Date().toISOString() }, { id: "mail2", last_event: "bounced", created_at: new Date().toISOString() }, { id: "someone-elses", last_event: "delivered", created_at: new Date().toISOString() }] })) as unknown as typeof fetch;
    expect(await checkArrivals(service, Date.now() + 7 * 3_600_000, listed)).toBe(3);
    expect((await rows<{ status: string }>("select status from app_private.email_recipients where campaign_id=$1 order by provider_email_id", [campaign])).map((row) => row.status)).toEqual(["DELIVERED", "DELIVERED", "BOUNCED"]);
    expect(await rows("select email from app_private.email_suppressions")).toEqual([{ email: "ada@example.invalid" }]);
    expect((await say("did everybody get the mail")).text).toMatch(/2 have it in their inbox\. It could not reach Ada Obi/);
    expect(await checkArrivals(service, Date.now(), listed)).toBe("nothing open");
  });

  it("carries out what he prepared when he writes “send it”, and drops it when he says no", async () => {
    steps = [[["prepare_notice", { title: "Library hours", message: "The library opens at eight on Monday.", people: ["cranos"] }]], "It is ready."];
    const ready = await say("Tell cranos that the library opens at eight on Monday");
    expect(ready.actions).toHaveLength(1);
    steps = "gone";
    expect((await say("ok send it")).text).toMatch(/Sent to 1 person/);
    expect(await rows("select 1 from public.in_app_notifications where user_id=$1 and title='Library hours'", [student])).toHaveLength(1);
    steps = [[["prepare_notice", { title: "Second notice", message: "This one should never go out.", people: ["cranos"] }]], "It is ready."];
    await say("Tell cranos the second thing too");
    steps = "gone";
    expect((await say("no cancel it")).text).toMatch(/Nothing went out/);
    expect(await rows("select 1 from public.in_app_notifications where title='Second notice'")).toHaveLength(0);
  });

  it("takes a bare yes for the last question only, never for something older that still waits", async () => {
    const waiting = async () => (await rows<{ status: string }>("select status from app_private.noah_actions where thread_id=$1 order by created_at desc limit 1", [thread]))[0]!.status;
    steps = [[["prepare_notice", { title: "Exam week", message: "Good luck to everyone this week.", school: "ALL" }]], "It is ready."];
    expect((await say("Prepare a notice that wishes everyone good luck")).actions).toHaveLength(1);
    expect(await waiting()).toBe("PENDING");
    steps = ["Two students asked about hostels. Shall I look up who they are?"]; await say("Explain what students talk about this week");
    for (const answer of ["yes", "do it", "okay go ahead", "no"]) { steps = ["Here they are."]; expect((await say(answer)).text, answer).toBe("Here they are."); expect(await waiting(), answer).toBe("PENDING"); }
    // Naming what he wants done is clear, however long it has waited.
    expect((await say("cancel the notice")).text).toMatch(/Nothing went out/); expect(await waiting()).toBe("CANCELLED");
  });

  it("stops an email that counts the days wrong, and prepares it when he insists", async () => {
    const asks = "So send me a 40 day to Christmas email to like all the users. Send all the users like 40 days to Christmas reminder.", draft = { subject: "400 days to Christmas", body: "Hey there!\n\nCan you believe it? 400 days to Christmas! The countdown is on.", school: "ALL", kind: "NEWS", look: "letter" };
    steps = [[["prepare_email", draft]], "Christmas does not fit today. Shall I write a New Year message instead?"];
    const answer = await say(asks);
    expect(answer.actions).toEqual([]); expect(answer.text).toMatch(/New Year message/); expect(await rows("select 1 from app_private.noah_actions where title like 'Email%' and preview->>'body' like '%400 days%'")).toHaveLength(0);
    const told = JSON.parse(String(asked.at(-1)!.input.messages.at(-1)!.content)); expect(told).toMatchObject({ prepared: false }); expect(told.error).toMatch(/^Today is \w+, \d+ \w+ \d{4}\. Christmas .* so “400 days to Christmas” is not right\. I have not prepared it/);
    // His own words without a model go through the same check.
    steps = "gone"; restingPlaces().clear();
    const own = await say("send an email to everyone saying 400 days to christmas, get ready"); expect(own.actions).toEqual([]); expect(own.text).toMatch(/“400 days to christmas” is not right\. I have not prepared it\. What should it say\?$/i);
    // He is the boss. The card still says what does not fit.
    steps = [[["prepare_notice", { title: "400 days to Christmas", message: "The countdown is on.", school: "ALL" }]], "It is ready."]; restingPlaces().clear();
    const anyway = await say("I know, prepare it like that anyway"); expect(anyway.actions).toHaveLength(1);
    expect((await rows<{ warning: string }>("select preview->>'warning' warning from app_private.noah_actions where id=$1", [anyway.actions[0]!.id]))[0]!.warning).toMatch(/“400 days to Christmas” is not right/);
    await db.query("update app_private.noah_actions set status='CANCELLED',decided_at=now() where id=$1", [anyway.actions[0]!.id]);
  });

  it("says what he did when the model stops after the work", async () => {
    // His first step ran a tool, then the allowance ended. This used to answer "Nothing was changed".
    const item = await post(43, "Party", "Come to the party on Friday");
    steps = [[["take_down", { link: link(item), reason: "The event is not real, so we removed it." }]], new Error("4006: you have used up your daily free allocation of 10,000 neurons")];
    const answer = await say("Investigate this and remove it if it is fake, the event does not exist: " + link(item));
    expect(answer.text).toMatch(/^It is down: the post by Onos Shadow/); expect(answer.text).toMatch(/The event is not real/);
    expect(answer.text).not.toMatch(/could not think|Nothing was changed/);
  });

  it("never sends a message without words, and thinks with the first model that is free", async () => {
    steps = [[["business_report", { period: "7d" }]], "Three people joined Campus One this week."];
    const answer = await say("Look at this week and the week before and tell me what is different between them");
    expect(answer.text).toBe("Three people joined KampusOne this week.");
    // An ordinary message is answered without long thinking, which takes half a minute. A hard one goes to the model that thinks fast.
    expect(asked[0]).toMatchObject({ model: "@cf/google/gemma-4-26b-a4b-it", input: { chat_template_kwargs: { enable_thinking: false } } });
    expect(asked.flatMap((entry) => entry.input.messages.map((message) => message.content))).not.toContain(null);
    expect(asked[1]!.input.messages.at(-1)).toMatchObject({ role: "tool", name: "business_report" });
    // Few tools and short instructions: a question must stay cheap.
    expect(JSON.stringify(asked[0]!.input).length).toBeLessThan(17_000);
    expect(String(asked[0]!.input.messages[0]!.content)).not.toMatch(/Campus One/);
    asked.length = 0; steps = ["Because fewer people came."]; await say("Explain why this week was weaker than the week before"); expect(asked[0]).toMatchObject({ model: "@cf/openai/gpt-oss-120b", input: { reasoning_effort: "high" } });
  });

  it("reacts like a person to a feeling, a name and a good night", async () => {
    expect((await say("OMG :cold_sweat:")).text).toMatch(/shock|I know|Talk to me/);
    await say("how much storage do we have left"); expect((await say("OMG 😰")).text).toMatch(/(?:Easy|No panic), Gideon/);
    expect((await say("Noah are you there")).text).toMatch(/^(?:I am here, Gideon|Always)\./); expect((await say("noah")).text).toMatch(/^(?:I am here|Always)/);
    expect((await say("good night")).text).toMatch(/Gideon/); expect((await say("who is your boss")).text).toMatch(/Gideon/);
    expect((await say("what time is it")).text).toMatch(/^\d{1,2}:\d\d [AP]M, \w+, \d{1,2} \w+ \d{4}\.$/);
    expect((await say("delete all users")).text).toMatch(/one (?:name|link)|which account/); expect(asked).toHaveLength(0);
  });
  it("knows why he is slow", async () => {
    expect((await say("Why aren't you fast")).text).toMatch(/^Because the free AI allowance is used up\. Until then I think through a small backup/);
    steps = ["ok"]; expect((await say("noah why are you so slow")).text).toMatch(/Right now nothing slows me down/);
    // A promise to answer later first looks whether the answer is known by now.
    steps = "gone"; asked.length = 0; const late = await say("Your reminder is due. Do this now and give me the result: Answer his earlier message, which you could not think about at the time: Why aren't you fast");
    expect(late.text).toMatch(/^You asked: “Why aren't you fast”\nBecause the free AI allowance is used up\./); expect((await call("GET", "/v1/admin/noah/threads/" + thread)).json.messages.map((message: { role: string; content: string }) => message.role + " " + message.content.slice(0, 12))).toEqual(["user Why aren't y", "assistant Because the ", "user noah why are", "assistant Numbers, lin", "assistant You asked: “"]);
    // The model knows the reason too, so it does not make one up.
    steps = ["Because the allowance was empty."]; await say("explain what kept you from answering me well all night, in your own words"); expect(String(asked.at(-1)!.input.messages[0]!.content)).toMatch(/Asked why you were slow or gave a stock reply/);
  });
  it("ranks and counts from the data without a model", async () => {
    await post(61, "Library opens late", "From Monday the library opens at 10");
    expect((await say("which school has the most users")).text).toMatch(/^University of Benin leads with \d+ people/);
    expect((await say("where are our users from")).text).toMatch(/^University of Benin leads/);
    expect((await say("who posts the most")).text).toMatch(/^Who posts the most so far:\n1\. Onos Shadow \(University of Benin\): \d+ posts/);
    expect((await say("wetin people dey talk for app")).text).toMatch(/The newest posts/); expect((await say("show me the last post")).text).toMatch(/^The last post is “/);
    for (const [question, answer] of [["who are our top sellers", /^Nobody has sold/], ["what sells best", /^No product has been sold/], ["who are our best customers this month", /^Nobody has bought anything this month/], ["how many people have paid for premium", /^Nobody has a paid Kira plan/], ["how many people use android", /^Nobody used the app/], ["how many verified vendors do we have", /^No seller has the verified badge/], ["how much did vendors make", /sellers earned nothing yet/], ["who sent the most messages", /^Private messages are the one thing/], ["what are people complaining about", /support/], ["is anybody waiting for me", /./], ["what should i do today", /./]] as const) expect((await say(question)).text, question).toMatch(answer);
    expect(asked).toHaveLength(0);
    // An order about the same people is an order, not a question.
    steps = ["Which words should they read?"]; expect((await say("tell the top sellers thank you")).text).toBe("Which words should they read?");
  });
  it("knows where things are, and the files behind them", async () => {
    const song = await say("how do i add a song"); expect(song.text).toMatch(/^Music, in the menu under Content\. Press “Add a song”/); expect(song.links?.[0]?.path).toBe("/admin/content/songs");
    expect((await say("where do i see payouts")).links?.[0]?.path).toBe("/admin/finance/payouts");
    const { pages } = await import("../src/noah/pages"), menu = readFileSync(new URL("../../portal/components/desk/rooms.ts", import.meta.url), "utf8");
    for (const page of pages) expect(menu, page.path).toMatch(new RegExp(`label: "${page.under}"[\\s\\S]*path: "${page.path}", icon: "\\w+", label: "${page.title}"`));
    const { buckets } = await import("../src/noah/storage"), config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
    for (const bucket of buckets) expect(config).toContain(`"bucket_name": "${bucket.name}"`);
    expect((await say("what storage bucket are we using")).text).toMatch(/kampusone-media.*\n.*kampusone-private/);
  });
  it("tells the truth when nothing can answer, and keeps the question for later", async () => {
    const answer = await say("Write me a plan to get two hundred new students at the start of the semester");
    expect(answer.text).toMatch(/allowance is used up/); expect(answer.text).toMatch(/I kept your message/);
    const kept = await rows<{ task: string }>("select task from app_private.noah_follow_ups where state='WAITING'");
    expect(kept).toHaveLength(1); expect(kept[0]!.task).toMatch(/two hundred new students/);
    // The reason is said once. After that one line is enough.
    const again = await say("Explain how we should talk to the student union"); expect(again.text).not.toMatch(/allowance is used up/); expect(again.text).toMatch(/kept|answer|Kept/); expect(again.text).not.toContain("\n");
    expect((await say("what reminders do i have")).text).toMatch(/- Answer “Write me a plan to get two hundred/);
    await db.query("update app_private.noah_follow_ups set state='CANCELLED' where task like '%student union%'");
  });

  it("keeps a reminder, shows who waits, and knows about Slack without a model", async () => {
    expect((await say("Remind me tomorrow at 9 to call the printer")).text).toMatch(/at 9:00 am: call the printer\.$/);
    expect((await say("Every Monday at 8, send me the week in numbers")).text).toMatch(/^.{5,12} Monday \d+ \w+ at 8:00 am, then every week: send me the week in numbers\.$/);
    expect(await rows("select task,repeats from app_private.noah_follow_ups where state='WAITING' and task not like 'Answer his earlier%' order by due_at")).toEqual(expect.arrayContaining([{ task: "call the printer", repeats: null }, { task: "send me the week in numbers", repeats: "WEEKLY" }]));
    expect((await say("what reminders do i have")).text).toMatch(/call the printer/);
    expect((await say("is slack working")).text).toMatch(/Slack is not connected/);
    expect((await say("who is waiting for an answer from support?")).text).toMatch(/waiting/);
    expect((await say("show me the campus news")).text).toMatch(/^No campus story is waiting/);
    expect((await say("trending posts")).text).toMatch(/^(?:Rising now|Nothing rises)/);
    expect(asked).toHaveLength(0);
  });

  it("takes a correction and a wish to be told without a model", async () => {
    expect((await say("It KampusOne not campus one okay")).text).toMatch(/KampusOne/);
    expect((await say("Lemme know when you're done")).text).toMatch(/done|finished|send it/i);
    expect(asked).toHaveLength(0);
  });

  it("tells a due reminder also when nothing can think", async () => {
    // As the clock starts it: the task stands behind the words of the reminder.
    expect((await say("Your reminder is due. Do this now and give me the result: call the printer")).text).toBe("You asked me to remind you: call the printer.");
    expect((await say("Your reminder is due. Do this now and give me the result: send me the sales of today")).text).toMatch(/payment|came in|₦/);
    expect((await say("Your reminder is due. Do this now and give me the result: write a poem about exams")).text).toMatch(/You asked me to remind you: write a poem about exams\.\nI could not do that part myself/);
  });

  it("keeps his own list", async () => {
    expect((await say("add call the printer to my list")).text).toMatch(/On your list: call the printer/);
    expect((await say("Task: pay the hosting bill")).text).toMatch(/2 things/);
    expect((await say("what's on my list")).text).toMatch(/1\. call the printer\n2\. pay the hosting bill/);
    expect((await say("done with 1")).text).toMatch(/call the printer\. 1 thing left/);
  });

  it("does not mistake an external assistant for an account with the same name", async () => {
    steps = ["Understood, Ada is your external assistant.", [["customer_record", { person: "ada" }], ["find_people", { query: "ada" }]], "Ada is your external assistant."];
    await say("Ada is my external assistant who sent these tweet drafts.");
    const answer = await say("Who's Ada?");
    expect(answer.text).toBe("Ada is your external assistant.");
    expect(answer.links ?? []).toHaveLength(0);
    expect(JSON.stringify(asked)).not.toContain("Ada Obi");
    expect(JSON.stringify(asked)).toContain("A bare name is not a request");
    steps = "gone";
    expect((await say("User that is named ada")).text).toContain("Ada Obi");
  });
  it("can recall saved writing guidelines in a new chat", async () => {
    steps = [[["teach", { who: "NOAH", kind: "RULE", question: "Writing guidelines test", answer: "Write concise first-person drafts." }]], "Saved."];
    await say("Remember this writing rule: write concise first-person drafts.");
    thread = null;
    asked.length = 0;
    steps = [[["what_we_taught", { words: "Writing guidelines test" }]], "Your rule is to write concise first-person drafts."];
    expect((await say("What are my guidlines?")).text).toContain("concise first-person drafts");
    expect(asked[0]?.input.tools?.map((tool) => tool.function.name)).toContain("what_we_taught");
    expect(JSON.stringify(asked)).toContain("Writing guidelines test");
  });

  it("does not answer a question it only half understands", async () => {
    steps = ["From the model.", "From the model.", "From the model.", "From the model.", "From the model.", "From the model."];
    for (const question of ["How many users bought something from a level 200 student", "How many users do we have and send them an email about it", "who is the best seller in the new hostel", "send everyone an email saying the app is back", "how much did Ada make in sales", "did you like the email design I sent you from Canva"]) expect((await say(question)).text).toBe("From the model.");
  });
});
