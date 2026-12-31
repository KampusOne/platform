import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { currentDatabase } from "./helpers/current-database";
import { testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { app } from "../src/app";
import { restingPlaces } from "../src/noah/model";
import { createSession } from "../src/services/sessions";
import type { Bindings } from "../src/types";

let db: PGlite;
vi.mock("../src/lib/database", () => ({ database: () => testDatabaseAdapter(db), sqlClient: () => testSqlClient(db), firstRow: (result: { rows: unknown[] }) => result.rows[0] }));

/** The talk of 30 December 2026 between the owner and Noah, with the answers he should have got. */
const id = (n: number) => "93000000-0000-4000-8000-" + String(n).padStart(12, "0");
const owner = id(11), student = id(12), other = id(13), persona = id(31), campaign = id(32), paper = id(14);
const people: [string, string, string][] = [[owner, "gideon", "Gideon Test"], [student, "cranos", "Onos Shadow"], [other, "ada", "Ada Obi"], [paper, "kampusone_newsletter", "KampusOne Newsletter"]];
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
  school = (await rows<{ id: string }>("select id from public.universities where name='University of Benin'"))[0]?.id ?? school;
  await db.query("insert into public.universities(id,name,slug,updated_at) values($1,'University of Benin','university-of-benin',now()) on conflict do nothing", [school]);
  for (const [person, username, name] of people) {
    await db.query("insert into public.users(id,email,password_hash,email_verified_at,updated_at) values($1,$2,'test-only',now(),now())", [person, username + "@example.invalid"]);
    await db.query("insert into public.profiles(id,user_id,username,display_name,university_id,updated_at) values(gen_random_uuid(),$1,$2,$3,$4,now())", [person, username, name, school]);
  }
  await db.query("insert into public.operator_roles(user_id,role) values($1,'PLATFORM_ADMIN')", [owner]);
  await db.query("insert into public.content_sources(id,university_id,name,verified) values($1,$2,'Students',true)", [id(21), school]);
  // Two people were in the app today. Ada came yesterday.
  for (const [person, minutes, ago, platform] of [[student, 4, 0, "android"], [other, 3, 30 * 60, "web"], [owner, 1, 0, "android"]] as const) await db.query("insert into app_private.foreground_usage_samples(id,user_id,institution_id,platform,screen,started_at,ended_at,seconds) select gen_random_uuid(),$1,$2,$3,'feed',now()-make_interval(mins=>$4+n),now()-make_interval(mins=>$4+n-1),60 from generate_series(1,$5::int) n", [person, school, platform, ago, minutes]);
  Object.assign(env, { NEWSLETTER_AUTHOR_ID: paper, RESEND_FROM_EMAIL: "KampusOne <hello@example.invalid>" });
  await db.query("insert into app_private.managed_publishers(user_id,institution_id,active,all_universities,reviewed_by,reason) values($1,$2,true,true,$3,$4) on conflict do nothing", [paper, school, owner, "The official newsletter account of the app"]);
  await db.query("insert into app_private.email_delivery_controls(singleton) values(true) on conflict do nothing");
  await db.query("insert into app_private.email_personas(id,display_name) values($1,'KampusOne')", [persona]).catch(async () => { await db.query("insert into app_private.email_personas(id,display_name,description,created_by,updated_by) values($1,'KampusOne','Test',$2,$2)", [persona, owner]); });
  token = (await createSession(env, { id: owner, email: "gideon@example.invalid", roles: ["STUDENT"], operatorRoles: ["PLATFORM_ADMIN"], universityId: school })).accessToken;
  // The owner signs in during setup. A second person signs in twice. Resumes and failed attempts do not count.
  await db.query(`insert into app_private.audit_events(actor_user_id,university_id,action,target_type,outcome)
    values ($1,$3,'auth.signin','session','succeeded'),($1,$3,'auth.signin','session','succeeded'),
           ($2,$3,'auth.resume','session','succeeded'),($2,$3,'auth.signin','session','failed')`, [student, other, school]);
  vi.stubGlobal("fetch", async () => Response.json({ ok: true }));
}, 120_000);
beforeEach(() => { steps = "gone"; asked.length = 0; thread = null; restingPlaces().clear(); });
afterAll(async () => { vi.unstubAllGlobals(); await db?.close(); });

describe("the morning of 30 December, without a model", () => {
  it("names the people who logged in, also when he asks in two steps", async () => {
    const first = (await say("How many users signed in today")).text;
    expect(first).toMatch(/^2 people signed in today:\n/); expect(first).toContain("Onos Shadow (@cranos), UNIBEN"); expect(first).toMatch(/on Android/);
    for (const follow of ["Who and what school", "What are their names", "names", "Logged in too?"]) expect((await say(follow)).text, follow).toContain("Onos Shadow (@cranos), UNIBEN");
    expect((await say("who logged in yesterday")).text).toMatch(/yesterday/);
    expect(asked).toHaveLength(0);
    // The old questions about the size of the crowd stay what they were.
    expect((await say("how many users do we have")).text).toMatch(/4 active users/);
  });
  it("reports distinct recent visitors and separates logins from screen views", async () => {
    await db.query("insert into app_private.website_visits(visitor,path) values (repeat('a',24),'/'),(repeat('a',24),'/team')");
    const daily = await say("daily report");
    // Who used the app and who signed in are two counts, and the first one is the same as in the list of names.
    expect(daily.text).toContain("2 people used the app, 5 minutes together."); expect(daily.text).toContain("2 people signed in.");
    expect(daily.text).toContain("1 person visited the website, 2 page views. 1 in the last 5 minutes.");
    expect((await say("weekly report")).text).not.toContain("last 5 minutes");
    expect(asked).toHaveLength(0);
  });
  it("keeps the campus, time and metric across follow ups and refreshes only on request", async () => {
    const uni = id(2);
    await db.query("insert into public.universities(id,name,slug,updated_at) values($1,'Example Institute','example-institute',now())", [uni]);
    await db.query("update public.profiles set university_id=$1 where user_id=$2", [uni, other]);
    const event = (person: string, campus: string) => db.query("insert into app_private.audit_events(actor_user_id,university_id,action,target_type,outcome) values($1,$2,'auth.signin','session','succeeded')", [person, campus]);
    try {
      await event(other, uni);
      const first = await say("How many ppl logged in at UNIBEN today");
      expect(first.text).toMatch(/^2 people signed in at UNIBEN today/);
      await event(paper, school);
      for (const follow of ["Who and what school", "Their devices", "What are their names"]) {
        const answer = await say(follow);
        expect(answer.text).toMatch(/^2 people signed in at UNIBEN today/);
        expect(answer.text).not.toMatch(/Ada Obi|KampusOne Newsletter/);
      }
      expect((await say("Check again")).text).toMatch(/^3 people signed in at UNIBEN today/);
      expect((await say("What about yesterday?")).text).toMatch(/^Nobody signed in at UNIBEN yesterday/);
      expect((await say("Their names")).text).toMatch(/^Nobody signed in at UNIBEN yesterday/);
      expect((await say("Who used the app today?")).text).toMatch(/^2 people used the app today/);
      expect((await say("Signed up too?")).text).toMatch(/^4 people joined today/);
      expect((await say("Their names")).text).toContain("Ada Obi");
      expect(asked).toHaveLength(0);
    } finally {
      await db.query("update public.profiles set university_id=$1 where user_id=$2", [school,other]);
    }
  });
  it("audits the feed, says how, and takes down what it listed by number", async () => {
    const threat = await post(41, "If adeze catch you in school I'm going to kill you, you are mad and stupid", "If adeze catch you in school I'm going to kill you, you are mad and stupid"), scam = await post(42, "Send your OTP and double your money today", "Send your OTP and double your money today"), fine = await post(43, "Library opens at 8", "The library opens at eight on Monday.");
    const answer = (await say("Audit the feeds and check for offensive post")).text;
    expect(answer).toMatch(/^I checked \d+ public texts from the last 7 days/); expect(answer).toMatch(/word checks only/); expect(answer).toMatch(/2 matches need review from this scan \(2 newly flagged\)/);
    expect(answer).toContain(link(threat)); expect(answer).toContain(link(scam)); expect(answer).not.toContain(link(fine));
    const repeated = (await say("Check again")).text;
    expect(repeated).toMatch(/2 matches need review from this scan \(0 newly flagged\)/);
    const number = /^(\d)\. .*going to kill you.*$/m.exec(repeated)![1];
    expect((await say("take down " + number)).text).toMatch(/^It is down: the post by Onos Shadow/);
    expect((await rows<{ status: string }>("select status::text from public.feed_posts where id=$1", [threat]))[0]!.status).toBe("ARCHIVED"); expect((await rows<{ status: string }>("select status::text from public.feed_posts where id=$1", [scam]))[0]!.status).toBe("PUBLISHED");
    expect((await say("Check again")).text).not.toMatch(/going to kill you/);
  });
  it("keeps a scoped audit separate from unrelated pending cases", async () => {
    await db.query("update public.feed_posts set updated_at=now()-interval '6 days',published_at=now()-interval '6 days',created_at=now()-interval '6 days' where id=$1", [id(42)]);
    const recent = await post(47, "Exam scam", "Double your money on the exam today.");
    const result = await say("Audit the feed at UNIBEN for the last 2 days");
    expect(result.text).toContain("last 2 days at University of Benin");
    expect(result.text).toContain(link(recent));
    expect(result.text).not.toContain(link(id(42)));
    expect((await say("Check again")).text).toContain("last 2 days at University of Benin");
  });
  it("gives his opinion on a post, and takes it down when he says so", async () => {
    const bad = await post(44, "You are mad and stupid, all of you in 200 level", "You are mad and stupid, all of you in 200 level"), good = await post(45, "Free tutorial on Kirchhoff tonight", "Free tutorial on Kirchhoff tonight");
    expect((await say(link(bad) + ". How about this post")).text).toMatch(/It insults or attacks a person, so it breaks our rules\. Write “take it down”/);
    expect((await say("take it down")).text).toMatch(/^It is down/);
    expect((await say(link(good) + " is this one offensive?")).text).toMatch(/No forbidden word is in it\. What it means I could not check/);
    expect((await rows<{ status: string }>("select status::text from public.feed_posts where id=$1", [good]))[0]!.status).toBe("PUBLISHED");
  });
  it("puts what the newsletter account posted into an email, with his title and a button to the newsletter", async () => {
    expect((await say("Send the KampusOne newsletter post to everyone by email")).text).toMatch(/^Nothing went out on the newsletter account since yesterday/);
    for (const [n, title, text] of [[51, "TETFund ranks second in ICPC scorecard", "TETFund ranks second in ICPC scorecard\n\nThe fund placed second among 388 agencies. Tribune reports."], [52, "Universities told to turn research into jobs", "Universities told to turn research into jobs\n\nThe President spoke in Benue. Tribune reports."]] as const) { await post(n, title, text); await db.query("update public.feed_posts set author_user_id=$2 where id=$1", [id(n), paper]); }
    const ready = await say("Send the KampusOne newsletter postbto everyone in their email \nTitled Campus headlines for today and button that redirects to the app newsletter page");
    expect(ready.text).toMatch(/^It is ready for \d (?:person|people): “Campus headlines for today”, with the 2 stories from the newsletter account and a button that opens the newsletter in the app\./); expect(ready.actions).toHaveLength(1); expect(asked).toHaveLength(0);
    const mail = (await rows<{ subject: string; body: string; design: { button: { url: string; label: string } } }>("select subject,body,design from app_private.email_campaigns order by created_at desc limit 1"))[0]!;
    expect(mail.subject).toBe("Campus headlines for today"); expect(mail.design.button.url).toBe("https://kampusone.app/s/profile/" + paper); expect(mail.body).toContain("## TETFund ranks second in ICPC scorecard\nThe fund placed second among 388 agencies. Tribune reports.\n[Read it in the app](" + link(id(51)) + ")");
    expect(mail.body.match(/TETFund/g)).toHaveLength(1);
  });
  it("pins selected published posts to the list shown and checks they are still live", async () => {
    const one = await post(53, "Library hours extended", "The reading rooms now stay open later.");
    const two = await post(54, "Bursary deadline extended", "Applications close on the last Friday.");
    await db.query("update public.feed_posts set author_user_id=$1,published_at=now() where id in ($2,$3)", [paper, one, two]);
    const published = (await say("What did you post on the newsletter account today?")).text;
    expect(published).toContain("1. Library hours extended");
    expect(published).toContain("2. Bursary deadline extended");
    expect((await say("Email both?")).actions).toHaveLength(0);
    const invalid = await say("Email only 1 and 12 to everyone");
    expect(invalid.actions).toHaveLength(0);
    const fresh = await post(55, "New scholarship", "Applications are now open.");
    await db.query("update public.feed_posts set author_user_id=$1,published_at=now() where id=$2", [paper, fresh]);
    const ready = await say("Email only 2 to everyone");
    expect(ready.actions).toHaveLength(1);
    expect(ready.text).toContain("Bursary deadline extended");
    expect(ready.text).not.toContain("Library hours");
    const selected = await say('“Library hours extended” and “Bursary deadline extended” these ones specifically');
    expect(selected.actions).toHaveLength(0);
    expect(selected.text).not.toContain("New scholarship");
    await db.query("update public.feed_posts set status='ARCHIVED' where id=$1", [two]);
    const stale = await say("Email both to everyone");
    expect(stale.actions).toHaveLength(0);
    expect(stale.text).toContain("unavailable");
    expect((await say("Send it")).text).toContain("older draft");
    expect(asked).toHaveLength(0);
  });
  it("says where the news comes from, looks when he asks, and understands no wam", async () => {
    expect((await say("Where do you get news from")).text).toMatch(/^From the campus and education pages of Punch, .* and BusinessDay/);
    expect((await say("Is there any now")).text).toMatch(/newspapers now|reading them already/); expect((await say("No wam bro")).text).toMatch(/^(?:Good|Alright|I am here)\.$/);
    expect(asked.length).toBeLessThanOrEqual(1);
  });
});
describe("the same morning, with a model", () => {
  it("goes on when a model writes a call that is no valid JSON", async () => {
    const run = env.AI!.run, seen: unknown[] = []; let turn = 0;
    env.AI!.run = (async (_model: string, input: { messages: { role: string; content: string; tool_calls?: { function: { arguments: string } }[] }[] }) => {
      for (const message of input.messages) for (const call of message.tool_calls ?? []) JSON.parse(call.function.arguments);
      seen.push(input.messages.at(-1)!.content);
      return turn++ === 0 ? { choices: [{ message: { content: null, tool_calls: [{ id: "a", type: "function", function: { name: "campus_news", arguments: '{"days": 2, "topic": ' } }] } }], usage: {} } : { choices: [{ message: { content: "I tried again." } }], usage: {} };
    }) as typeof run;
    try { expect((await say("tell me something about research money in Nigeria, long story short please")).text).toBe("I tried again."); expect(String(seen[1])).toMatch(/were not valid JSON, so nothing happened/); } finally { env.AI!.run = run; }
  });
  it("knows what went out on the newsletter account, and never speaks of a person who must press Confirm", async () => {
    steps = ["Prepared takedown. The person must press Confirm."];
    expect((await say("Like the one you posted on KampusOne newsletter account, what do you think of it?")).text).toBe("Prepared takedown. Press Confirm or write “send it”.");
    expect(String(asked[0]!.input.messages[0]!.content)).toMatch(/What went out on the KampusOne newsletter account lately[\s\S]*TETFund ranks second/);
  });
  it("offers only the quick way to take a post down when he pasted its link", async () => {
    const one = await post(46, "Handout for sale", "Handout for sale"); steps = ["ok"];
    await say(link(one) + "\n\nTake down this post \n\nWrite in details that it's offensive and doesn't go well with our guidlines");
    const names = asked[0]!.input.tools!.map((entry) => entry.function.name); expect(names).toContain("take_down"); expect(names).not.toContain("prepare_takedown");
  });
});
