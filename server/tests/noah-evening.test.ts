import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { currentDatabase } from "./helpers/current-database";
import { testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { app } from "../src/app";
import { restingPlaces } from "../src/noah/model";
import { createSession } from "../src/services/sessions";
import type { Bindings } from "../src/types";

let db: PGlite;
vi.mock("../src/lib/database", () => ({ database: () => testDatabaseAdapter(db), sqlClient: () => testSqlClient(db), firstRow: (result: { rows: unknown[] }) => result.rows[0] }));

/** The evening of 30 December 2026: what the owner wrote to Noah, and the answers he should have got. */
const id = (n: number) => "94000000-0000-4000-8000-" + String(n).padStart(12, "0");
const owner = id(11), student = id(12), other = id(13), persona = id(31), paper = id(14);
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

const boosts = () => rows<{ post_id: string; target: number; status: string }>("select post_id,target,status from app_private.post_boosts order by starts_at");
const view = (post: string, person: string) => db.query("insert into public.feed_post_views(post_id,user_id,institution_id,first_viewed_at) values($1,$2,$3,now()) on conflict do nothing", [post, person, school]);

describe("the evening of 30 December, without a model", () => {
  it("drops the daily report at once, however he words it", async () => {
    const report = (await say("Drop today's report")).text;
    expect(report).toMatch(/^KampusOne on \w+ \d+ \w+, so far:\n/);
    expect(report).toContain("4 people joined: "); expect(report).toContain("4 in all.");
    // The same number as in the list of who used the app, and the whole day before beside it.
    expect(report).toContain("- 2 people used the app, 5 minutes together. Yesterday it was 1 in the whole day. 2 people signed in.");
    expect((await say("who used the app today")).text).toMatch(/^2 people used the app today/);
    expect(report).toContain("- No payment yet."); expect(report).not.toMatch(/undefined|NaN|null/);
    for (const words of ["send me the daily report", "Noah drop the report", "let me see today report", "report for today", "I want today's numbers"]) expect((await say(words)).text, words).toMatch(/^KampusOne on /);
    expect((await say("share yesterday's report")).text).toMatch(/Nobody did the day before/);
    expect((await say("weekly report")).text).toMatch(/^KampusOne, last 7 days:/);
    expect(asked).toHaveLength(0);
  });
  it("starts a boost when he orders one, and adds no likes", async () => {
    const first = await post(101, "Resumption moved to January", "Everybody should check the calendar.");
    await view(first, other);
    const answer = (await say(link(first) + "\nBost this post views to 40 views and 21 likes")).text;
    // Three people can see it besides its author, and one of them has.
    expect(await boosts()).toEqual([{ post_id: first, target: 2, status: "ON" }]);
    expect(answer).toMatch(/^The boost is running\. “Resumption moved to January”/); expect(answer).toContain("has 1 view"); expect(answer).toContain("so 40 is not possible yet"); expect(answer).toContain("Likes I never add");
    expect((await say("how is the boost going?")).text).toMatch(/“Resumption moved to January” by Onos Shadow: 0 of 2 people so far/);
    await view(first, owner);
    expect((await say("Is the boost working")).text).toContain("1 of 2 people so far");
    expect((await say("stop the boost")).text).toBe("Stopped. “Resumption moved to January” reached 1 of 2 people.");
    expect((await boosts())[0]!.status).toBe("STOPPED");
    expect((await say("stop the boost")).text).toBe("No boost is running at the moment.");
    expect(asked).toHaveLength(0);
  });
  it("understands the link first and the order after it", async () => {
    const second = await post(102, "Lost ID card at the library", "Ask at the desk.");
    expect((await say(link(second))).text).toContain("Lost ID card");
    expect((await say("boost it to 2 people for 5 days")).text).toContain("after 5 days");
    expect((await boosts()).at(-1)).toMatchObject({ post_id: second, target: 2, status: "ON" });
    // Asked about boosting, he changes nothing.
    steps = ["A boost shows a post to more real people."];
    await say("how do I boost a post?");
    expect(await boosts()).toHaveLength(2);
  });
  it("tells who the new people are, not only how they are called", async () => {
    await db.query("update public.profiles set current_level='200' where user_id=$1", [other]);
    expect((await say("Any new users")).text).toMatch(/joined/);
    const answer = (await say("who joined today")).text; expect(answer).toContain("Ada Obi");
    for (const words of ["Their profile info", "their details", "show me their full profiles", "more about them"]) {
      const info = (await say(words)).text;
      expect(info, words).toMatch(/\*\*Ada Obi\*\* \(@ada\), UNIBEN\. .*200 level\. Joined today at /); expect(info, words).toContain("No department or level filled in.");
    }
    expect(asked).toHaveLength(0);
  });
});
describe("when a model answers", () => {
  it("does what he offered after a yes, instead of saying so", async () => {
    const third = await post(103, "Hostel ballot opens", "Apply on the portal.");
    steps = ["It has few views so far. Shall I boost it to 2 people?"];
    await say("What do you make of the reach of the hostel ballot post, and what would you do about it to help students?");
    steps = ["done. I've boosted the post to 2 people.", [["change_reach", { what: "boost", post: third, people: 2 }]], "It is running now, for 2 more people."];
    const answer = (await say("Yes")).text;
    expect(answer).toBe("It is running now, for 2 more people.");
    expect((await boosts()).at(-1)).toMatchObject({ post_id: third, target: 2, status: "ON" });
    expect(JSON.stringify(asked.at(-2)!.input.messages.at(-1))).toContain("nothing happened");
  });
  it("tells the truth when the deed never comes", async () => {
    const before = (await boosts()).length;
    steps = ["Shall I hold it in Trending as well?"]; await say("Give me one idea for the hostel ballot post that would help more students see it in time");
    steps = ["Done. I've pushed it into Trending.", "Done! I have pushed it into Trending."];
    expect((await say("Yes do that")).text).toMatch(/^I have not done that yet\. Nothing was changed\./);
    expect(await boosts()).toHaveLength(before);
  });
});
