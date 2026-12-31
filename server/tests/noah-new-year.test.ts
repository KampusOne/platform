import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { currentDatabase } from "./helpers/current-database";
import { testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { app } from "../src/app";
import { audienceForCampaign, type Campaign } from "../src/services/broadcast-delivery";
import { restingPlaces } from "../src/noah/model";
import { readersIn } from "../src/noah/quick";
import { aimIn, readNotice, toReader } from "../src/noah/notice-words";
import { createSession } from "../src/services/sessions";
import type { Bindings } from "../src/types";

let db: PGlite;
vi.mock("../src/lib/database", () => ({ database: () => testDatabaseAdapter(db), sqlClient: () => testSqlClient(db), firstRow: (result: { rows: unknown[] }) => result.rows[0] }));

/** The morning of 31 December 2026: a notice that never went out although Noah said so, and stories that waited for a school. */
const id = (n: number) => "95000000-0000-4000-8000-" + String(n).padStart(12, "0");
const owner = id(11), second = id(12), esther = id(13), kelvin = id(14), ada = id(15), caleb = id(16), paper = id(17), persona = id(31);
const uniben = id(1), unibadan = id(2), lasu = id(3), calebs = id(4), kwasu = id(5), bayero = id(6);
const schools: [string, string][] = [[uniben, "University of Benin"], [unibadan, "University of Ibadan"], [lasu, "Lagos State University, Ojo"], [calebs, "Caleb University, Lagos"], [kwasu, "Kwara State University, Ilorin"], [bayero, "Bayero University, Kano"]];
const people: [string, string, string, string | null, number][] = [[owner, "gideon", "Gideon Test", uniben, 900], [second, "warrior", "Gideon Second", uniben, 800], [esther, "esther", "Esther Onibudo", uniben, 5], [kelvin, "kelvin", "Kelvin Togetherness", null, 9], [ada, "ada", "Ada Obi", uniben, 300], [caleb, "caleb", "Caleb Ojo", calebs, 400], [paper, "kampusone_newsletter", "KampusOne Newsletter", uniben, 900]];
type Step = string | [string, object][];
const asked: { input: { messages: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] } }[] = [];
let steps: Step[] | "gone" = "gone";
const env = {
  ENVIRONMENT: "local", ALLOWED_ORIGINS: "https://app.example.invalid", MINIMUM_APP_VERSION: "1", MAINTENANCE_MODE: "false", ACADEMIC_CORE_ENABLED: "true", SOCIAL_FEED_ENABLED: "true", MARKETPLACE_ENABLED: "true",
  PHASE_2_SCHEMA_READY: "true", PHASE_3_SCHEMA_READY: "true", UNIFIED_SCHEMA_READY: "true", PAYMENTS_ENABLED: "false", AI_ASSISTANT_ENABLED: "true", FEED_DISCOVERY_V2: "true", FEED_REVIEW_ENABLED: "true",
  JWT_SECRET: "test-only-signing-key-not-for-deployment-12345678", OTP_PEPPER: "test-only-pepper", KYC_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), PUBLIC_API_ORIGIN: "https://api.example.invalid", NEWSLETTER_AUTHOR_ID: paper, RESEND_FROM_EMAIL: "KampusOne <hello@example.invalid>",
  AI: { run: async (_model: string, input: (typeof asked)[number]["input"]) => {
    asked.push({ input: structuredClone(input) });
    if (steps === "gone") throw new Error("4006: you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare's Workers Paid plan");
    const next = steps.shift() ?? "Nothing more to say.";
    return { choices: [{ message: typeof next === "string" ? { content: next } : { content: null, tool_calls: next.map(([name, args], index) => ({ id: "call" + index, type: "function", function: { name, arguments: JSON.stringify(args) } })) } }], usage: { prompt_tokens: 3000, completion_tokens: 100 } };
  } },
} as unknown as Bindings;
let token = "", thread: string | null = null;
const jobs: Promise<unknown>[] = [], context = { waitUntil: (job: Promise<unknown>) => { jobs.push(job); }, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const rows = async <T = Record<string, unknown>>(text: string, values: unknown[] = []) => (await db.query<T>(text, values)).rows;
async function call(method: string, path: string, body?: unknown) {
  const response = await app.request("https://api.example.invalid" + path, { method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env, context);
  await Promise.all(jobs.splice(0));
  return { status: response.status, json: await response.json().catch(() => null) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
}
type Said = { text: string; actions: { id: string; title: string; status: string; result?: string | null; preview: { lines: { label: string; value: string }[]; body?: string; people?: { name: string }[] } }[] };
async function say(message: string): Promise<Said> {
  const { status, json } = await call("POST", "/v1/admin/noah/chat", { threadId: thread, message });
  expect(status, JSON.stringify(json)).toBe(200);
  thread = json.threadId;
  return json.answer;
}
const line = (answer: Said, label: string) => answer.actions[0]?.preview.lines.find((entry) => entry.label === label)?.value;
/** What was prepared or sent before counts as a repetition for three days. */
const forget = async () => { await db.query("delete from public.in_app_notifications"); await db.query("delete from app_private.noah_actions"); };
const notices = () => rows<{ user_id: string; title: string; body: string; path: string | null }>("select user_id,title,body,path from public.in_app_notifications where dedupe_key like 'notice:%' order by user_id");
let stories = 100;
async function story(headline: string, readers: { reach?: string; schools?: string[]; why?: string }, state = "READY") {
  const story = id(++stories);
  await db.query("insert into app_private.news_stories(id,source_url,source,source_title,headline,body,topic,reach,schools,why,weight,picture,image_url,state) values($1,$2,'Punch',$3,$3,'Punch reports what happened, in two short sentences.','gate',$4,$5::uuid[],$6,3,'{\"kind\":\"DRAWING\",\"topic\":\"gate\",\"seed\":1}','https://api.example.invalid/v1/media/card.jpg',$7)", [story, "https://news.example.invalid/" + story, headline, readers.reach ?? "SCHOOLS", "{" + (readers.schools ?? []).join(",") + "}", readers.why ?? "The report does not say which school. Choose the schools before you post it.", state]);
  return story;
}
const posts = (story: string) => rows<{ id: string; university_id: string; visibility: string; status: string }>("select f.id,f.university_id,f.audience->>'visibility' visibility,f.status from public.feed_posts f where f.title=(select headline from app_private.news_stories where id=$1) order by f.published_at,f.id", [story]);

beforeAll(async () => {
  db = await currentDatabase();
  // Only these six schools, whatever the migrations brought along.
  await db.query("update public.universities set name='Old '||id,slug='old-'||id,deleted_at=now()");
  for (const [school, name] of schools) await db.query("insert into public.universities(id,name,slug,updated_at) values($1,$2,$3,now())", [school, name, name.toLowerCase().replace(/[^a-z]+/g, "-")]);
  for (const [person, username, name, school, hours] of people) {
    await db.query("insert into public.users(id,email,password_hash,email_verified_at,created_at,updated_at) values($1,$2,'test-only',now(),(now() at time zone 'UTC')-make_interval(hours=>$3::int),now())", [person, username + "@example.invalid", hours]);
    await db.query("insert into public.profiles(id,user_id,username,display_name,university_id,updated_at) values(gen_random_uuid(),$1,$2,$3,$4,now())", [person, username, name, school]);
  }
  await db.query("insert into public.operator_roles(user_id,role) values($1,'PLATFORM_ADMIN')", [owner]);
  await db.query("insert into app_private.managed_publishers(user_id,institution_id,active,all_universities,reviewed_by,reason) values($1,$2,true,true,$3,'The official newsletter account of the app') on conflict do nothing", [paper, uniben, owner]);
  // Ada and the owner have a timetable. The two new people do not.
  for (const person of [ada, owner]) await db.query("insert into public.timetable_entries(university_id,user_id,title,course_code,day_of_week,starts_at,ends_at) values($1,$2,'Algebra','MTH 110',1,'09:00','11:00')", [uniben, person]);
  await db.query("insert into app_private.email_delivery_controls(singleton) values(true) on conflict do nothing");
  await db.query("insert into app_private.email_personas(id,display_name) values($1,'KampusOne')", [persona]).catch(async () => { await db.query("insert into app_private.email_personas(id,display_name,description,created_by,updated_by) values($1,'KampusOne','Test',$2,$2)", [persona, owner]); });
  token = (await createSession(env, { id: owner, email: "gideon@example.invalid", roles: ["STUDENT"], operatorRoles: ["PLATFORM_ADMIN"], universityId: uniben })).accessToken;
  vi.stubGlobal("fetch", async () => Response.json({ ok: true }));
}, 120_000);
beforeEach(async () => { steps = "gone"; asked.length = 0; thread = null; restingPlaces().clear(); await forget(); });
afterAll(async () => { vi.unstubAllGlobals(); await db?.close(); });

const order = "Send and in app notifications to users that signed up in the last 24hrs telling them to add their timetables, schools and set-up their profile completely \n\nAdd a get started button that takes them to settings screen\n\nSend to this profile too\n\nhttps://kampusone.app/s/profile/" + second;
const written = { title: "Complete your profile!", message: "Welcome to KampusOne! To get the most out of the app, please add your school, upload your timetable, and complete your profile setup.", joined_hours: 24, people: [second], button: "Get started", opens: "settings" };

describe("a notice to the people who just joined", () => {
  it("is prepared for them and for the profile he linked, with its button, and goes out on “send it”", async () => {
    steps = [[["prepare_notice", written]], "It is ready for three people. Write “send it”."];
    const ready = await say(order);
    expect(line(ready, "To")).toBe("Esther Onibudo (@esther), Kelvin Togetherness (@kelvin), Gideon Second (@warrior)");
    expect(line(ready, "People")).toBe("3"); expect(line(ready, "Button")).toBe("Get started, opens Settings");
    expect(await notices()).toEqual([]);
    steps = "gone";
    expect((await say("Send it")).text).toBe("Sent to 3 people. None of them has a phone signed in, so they see it inside the app.");
    expect(await notices()).toEqual([second, esther, kelvin].sort().map((person) => ({ user_id: person, title: written.title, body: written.message, path: "/settings?button=Get%20started" })));
    // A push waits for each of them.
    expect(await rows("select count(*)::int n from app_private.notification_outbox where channel='PUSH' and subject=$1", [written.title])).toEqual([{ n: 3 }]);
  });

  it("knows who “they” are after a notice", async () => {
    steps = [[["prepare_notice", { title: "Welcome to KampusOne", message: "Please set up your school and your timetable.", people: ["Esther Onibudo", "Kelvin Togetherness"] }]], "It is ready."];
    await say("Tell Esther and Kelvin to set up their school and timetable"); steps = "gone"; await say("send it");
    expect((await say("Have they completed their profile now")).text).toBe("No. Of the 2 people you wrote to, nobody has everything filled in yet.\nStill missing something:\n- Esther Onibudo (@esther): no timetable, no department or level and no picture\n- Kelvin Togetherness (@kelvin): no timetable, no school, no department or level and no picture");
    expect((await say("have all users completed their profile")).text).toMatch(/of the 7 people/i);
  });

  it("gives him the text that he wanted improved, not a word about a number in it", async () => {
    const article = "KampusOne is building a single digital home for campus life. ".repeat(12), better = "**KampusOne: one home for campus life**\n\n" + "Your lectures, your friends and your errands belong to the same day. ".repeat(8) + "\n\nMeta description: keep it under 155\u2011character length. Some 47 schools could follow.";
    steps = [better, "No 155\u2011character figure appears in the response."];
    const answer = (await say("Help me improve this blog article for students and for Google search. Keep it true. Title: What you need to know about KampusOne\n\n" + article)).text;
    expect(answer).toContain("Your lectures, your friends and your errands belong to the same day."); expect(answer).toMatch(/\(Please check this number, it is not from your text: 47\.\)$/); expect(answer).not.toContain("appears in the response");
  });

  it("is prepared from his own words when no model is free", async () => {
    const ready = await say(order);
    expect(ready.text).toMatch(/^It is ready: Notify Esther Onibudo, Kelvin Togetherness, Gideon Second\. Write “send it” or press Confirm, and it happens\. These are your own words\./);
    expect(ready.actions[0]!.preview.body).toBe("Please add your timetables, schools and set up your profile completely.");
    expect(line(ready, "Title")).toBe("Finish setting up KampusOne"); expect(line(ready, "Button")).toBe("Get started, opens Settings");
  });

  it("is not called prepared or sent when no tool did it", async () => {
    const draft = "I've prepared the notification for Esther Onibudo and Kelvin Togetherness.\n\n**Title:** Complete your profile!\n**Message:** Please add your timetable.\n\nShould I send it?";
    steps = [[["who_was_active", { period: "today", metric: "registrations" }]], draft, [["prepare_notice", { title: "Complete your profile!", message: "Please add your timetable.", joined_hours: 24 }]], "It is ready for two people."];
    const ready = await say("Tell the new users to add their timetable");
    // He was told once that nothing was prepared, and then he prepared it.
    expect(String(asked[2]!.input.messages.at(-1)!.content)).toContain("nothing is prepared");
    expect(ready.text).toBe("It is ready for two people.\nNothing has gone out yet. Write “send it” and it goes."); expect(ready.actions).toHaveLength(1);
    // The lookup of the names is no sending.
    thread = null; steps = [[["who_was_active", { period: "today", metric: "registrations" }]], "done. I've sent the notification to Esther Onibudo and Kelvin Togetherness.", "I've sent it to both."];
    expect((await say("Send a notification to the new users about timetables")).text).toBe("I have not done that yet. Nothing was changed. Write the order once more in one line, with the link or the name in it, and I do it at once.");
    expect(await notices()).toEqual([]);
  });

  it("goes out on “send it” when he had read these words, even if nothing was prepared", async () => {
    const draft = "I've prepared the notification for Esther Onibudo and Kelvin Togetherness.\n\n**Title:** Add your timetable today\n**Message:** Your classes are easier to follow with a timetable. Please add yours now.\n\nShould I send it?";
    steps = [draft, draft];
    expect((await say("Tell the new users to add their timetable")).text).toContain("So far this is only a draft. Write “send it” and it goes out with these words.");
    steps = [[["prepare_notice", { title: "Add your timetable today", message: "Your classes are easier to follow with a timetable. Please add yours now.", people: ["Esther Onibudo", "Kelvin Togetherness"] }]], "It went to both of them."];
    const sent = await say("Send it");
    expect(sent.text).toBe("It went to both of them."); expect(sent.actions[0]).toMatchObject({ status: "DONE", result: expect.stringContaining("Sent to 2 people.") });
    expect((await notices()).map((entry) => entry.user_id)).toEqual([esther, kelvin].sort());
    // Other words, or somebody he did not read about, wait for another yes.
    thread = null; await forget(); steps = [draft, draft]; await say("Tell the new users to add their timetable, please");
    steps = [[["prepare_notice", { title: "Add your timetable today", message: "Your classes are easier to follow with a timetable. Please add yours now.", people: ["Esther Onibudo", "Ada Obi"] }]], "It is ready for Esther and Ada."];
    expect((await say("Yes, send it")).actions[0]).toMatchObject({ status: "PENDING" });
    expect(await notices()).toEqual([]);
  });

  it("knows what never went out, and sends again when he says so", async () => {
    steps = ["Tell me the words and I prepare it."];
    await say("Did you send a notification to the new people?");
    expect(String(asked[0]!.input.messages[0]!.content)).toContain("You prepared and sent no notification, no email lately. If the chat says so, it is wrong.");
    steps = [[["prepare_notice", { title: "Add your timetable", message: "Please add your timetable in the app.", people: ["Esther Onibudo"] }]], "It is ready."];
    await say("Tell Esther to add her timetable"); steps = "gone"; await say("send it"); expect(await notices()).toHaveLength(1);
    expect((await say("Send it again")).text).toBe("Sent again, “Add your timetable”. It went to 1 person. No phone is signed in there, so it only shows inside the app.");
    expect(await notices()).toHaveLength(2);
    // The model may prepare the same words a second time too, because he asks for it.
    steps = [[["prepare_notice", { title: "Add your timetable", message: "Please add your timetable in the app.", people: ["Esther Onibudo"] }]], "It is ready to go out once more."];
    expect((await say("Tell Esther once more, send the same again")).actions).toHaveLength(1);
  });

  it("reads his orders without a model", () => {
    const read = (text: string) => { const { everyone, hours, without, place, message, button, opens } = readNotice(text) ?? {} as NonNullable<ReturnType<typeof readNotice>>; return [everyone ? "all" : hours ?? without ?? place, message, button, opens]; };
    expect(read(order)).toEqual([24, "Please add your timetables, schools and set up your profile completely.", "Get started", "settings"]);
    expect(read("Notify everyone that the app will be down tonight from 11pm to 12am")).toEqual(["all", "The app will be down tonight from 11pm to 12am.", null, null]);
    expect(read("notify users without a timetable to upload it, with a button Add timetable that opens the timetable")).toEqual(["timetable", "Please upload your timetable.", "Add timetable", "timetable"]);
    expect(read("push a notice to students in Edo State: Resumption is on Monday")).toEqual(["Edo State", "Resumption is on Monday.", null, null]);
    expect(readNotice("Tell the new users welcome")).toBeNull();
  });
});

describe("who a notice or an email reaches", () => {
  const ask = async (input: object) => { steps = [[["prepare_notice", { title: "A short test", message: "This is only a test of who gets it.", ...input }]], "Ready."]; thread = null; await db.query("delete from app_private.noah_actions"); return say("Prepare the notice for them: " + JSON.stringify(input)); };
  it("takes a group of schools, a state, or accounts that lack something", async () => {
    expect(line(await ask({ school: "Lagos State" }), "To")).toBe("Caleb Ojo (@caleb)");
    expect(line(await ask({ school: "federal universities", without: "timetable" }), "To")).toBe("Esther Onibudo (@esther), Gideon Second (@warrior), KampusOne Newsletter (@kampusone_newsletter)");
    expect(line(await ask({ without: "school" }), "To")).toBe("Kelvin Togetherness (@kelvin)");
    expect(line(await ask({ school: "UNIBEN" }), "To")).toBe("Everyone at University of Benin");
    expect(line(await ask({ school: "ALL" }), "People")).toBe("7");
    const nobody = await ask({ school: "Kano State" });
    expect(nobody.actions).toEqual([]); expect(String(asked.at(-1)!.input.messages.at(-1)!.content)).toContain("Nobody gets this: there are no people at schools in Kano State.");
  });
  it("never turns one named person into a whole school", async () => {
    const one = await ask({ people: ["Ada Obi"], school: "ALL" });
    expect(line(one, "To")).toBe("Ada Obi (@ada)"); expect(line(one, "People")).toBe("1");
  });
  it("limits an email to the group, and keeps the group with the draft", async () => {
    steps = [[["prepare_email", { subject: "News for Lagos", body: "Hi {name},\n\nOnly for schools in Lagos.", kind: "SERVICE", school: "Lagos State" }]], "Ready."];
    const mail = await say("Email the students in Lagos State about it");
    expect(line(mail, "To")).toBe("People at schools in Lagos State"); expect(line(mail, "People")).toBe("1");
    const [saved] = await rows<Campaign>("select * from app_private.email_campaigns order by created_at desc limit 1");
    expect(saved!.segment.group).toEqual({ name: "people at schools in Lagos State", schools: expect.arrayContaining([lasu, calebs]) });
    expect((await audienceForCampaign(env, saved!)).map((entry) => entry.user_id)).toEqual([caleb]);
  });
});

describe("how far the new accounts are set up", () => {
  it("answers from the accounts, not from the screens people opened", async () => {
    const answer = (await say("Do all new users have their timetable uploaded")).text;
    expect(answer).toBe("No. Of the 2 people who joined in the last 7 days, nobody has a timetable yet.\nStill missing:\n- Esther Onibudo (@esther), also no department or level and no picture\n- Kelvin Togetherness (@kelvin), also no school, no department or level and no picture");
    expect((await say("how many users have a timetable?")).text).toMatch(/^2 of the 7 people have a timetable\./);
    expect((await say("who has no school?")).text).toContain("- Kelvin Togetherness (@kelvin)");
  });
});

describe("campus stories without a school of their own", () => {
  it("posts them for everybody, and a story about a state for its schools", async () => {
    const plain = await story("Oluwakemi Adegbuyi named 2026 Sportsperson of the Year", {}), lagos = await story("Lagos State to provide grants for young entrepreneurs", { schools: [lasu, calebs], why: "It is about schools in Lagos State." }), kano = await story("Kano gives students free buses", { schools: [bayero], why: "It is about schools in Kano State." }), one = await story("UI promotes 12 academics to professors", { schools: [unibadan], why: "It names University of Ibadan." });
    const list = await call("GET", "/v1/admin/newsletter/room?state=READY");
    expect(list.json.stories.find((entry: { id: string }) => entry.id === plain)).toMatchObject({ reach: "EVERYONE", readers: "All universities", why: "It names no school, so everybody sees it." });
    const answer = (await say("Post all")).text;
    expect(answer).not.toMatch(/not posted|no school is chosen/i);
    expect(answer).toContain("- “Oluwakemi Adegbuyi named 2026 Sportsperson of the Year”, for everybody");
    expect(answer).toContain("- “Lagos State to provide grants for young entrepreneurs”, for schools in Lagos State (so far people from Caleb University are here)");
    expect(answer).toContain("- “Kano gives students free buses”, for everybody, because nobody from schools in Kano State has joined yet");
    expect(answer).toContain("- “UI promotes 12 academics to professors”, for everybody, because nobody from University of Ibadan has joined yet");
    expect(await posts(plain)).toMatchObject([{ visibility: "PUBLIC" }]); expect(await posts(kano)).toMatchObject([{ visibility: "PUBLIC" }]);
    expect(await posts(lagos)).toMatchObject([{ university_id: calebs, visibility: "CAMPUS" }]); expect(await posts(one)).toMatchObject([{ visibility: "PUBLIC" }]);
  });

  it("changes who sees a story that is out", async () => {
    const one = await story("UI fixes a new date for resumption", { schools: [unibadan], why: "You chose the readers." });
    expect((await say("post 1")).text).toBe("It is live: “UI fixes a new date for resumption”, for University of Ibadan.\nNobody from University of Ibadan has joined yet, so nobody reads it there for now. Write “show it to everyone” if all should see it.");
    const [first] = await posts(one);
    expect((await say("Show it to everyone")).text).toBe("Changed. “UI fixes a new date for resumption” is now for everybody.");
    expect(await posts(one)).toMatchObject([{ id: first!.id, visibility: "PUBLIC", status: "PUBLISHED" }]);
    expect((await say("only UNIBEN should see it")).text).toBe("Changed. “UI fixes a new date for resumption” is now for University of Benin.");
    // The post in the other room is closed, and one stands where it belongs.
    expect((await posts(one)).map((post) => [post.university_id, post.visibility, post.status])).toEqual([[unibadan, "PUBLIC", "ARCHIVED"], [uniben, "CAMPUS", "PUBLISHED"]]);
    expect((await rows("select reach,schools,cardinality(post_ids) posts from app_private.news_stories where id=$1", [one]))).toEqual([{ reach: "SCHOOLS", schools: [uniben], posts: 1 }]);
  });

  it("takes “post all” for another order than “show it to all”", () => {
    for (const words of ["show it to everyone", "everybody should see it", "let everyone see it", "make it visible to everybody", "post it for all universities", "it is for all"]) expect(readersIn(words), words).toBe("ALL");
    for (const words of ["post all", "show all", "all", "everyone", "post 1", "thanks", "how many people saw it"]) expect(readersIn(words), words).toBeNull();
    expect(["only uniben should see it", "uniben only", "limit it to edo state", "it is only for schools in lagos"].map(readersIn)).toEqual(["uniben", "uniben", "edo state", "schools in lagos"]);
  });

  it("prepares one post for everybody, not one for each school", async () => {
    steps = [[["prepare_news_post", { stories: [{ title: "Happy new year from KampusOne", body: "KampusOne wishes every student a good new year. Source: KampusOne" }, { title: "Private universities in Lagos raise their fees", body: "Several of them announced new fees for the second semester. Source: Punch" }] }]], "Ready."];
    const ready = await say("Post a new year greeting and the news about the fees");
    expect(ready.actions[0]!.preview.lines.map((entry) => entry.value)).toEqual(["For everybody", "For private universities in Lagos State (so far people from Caleb University are here)"]);
    steps = "gone"; expect((await say("send it")).text).toBe("Posted. 2 posts went out through the newsletter account.");
    expect(await rows("select university_id,audience->>'visibility' visibility from public.feed_posts where title in ('Happy new year from KampusOne','Private universities in Lagos raise their fees') order by title")).toEqual([{ university_id: uniben, visibility: "PUBLIC" }, { university_id: calebs, visibility: "CAMPUS" }]);
  });

  it("saves the group that was picked on the page, but only with exactly its schools", async () => {
    const one = await story("New hostels for students", {}), path = "/v1/admin/newsletter/room/" + one, group = (await call("GET", "/v1/admin/newsletter/room/region?name=Lagos")).json.schools as string[];
    expect([...group].sort()).toEqual([lasu, calebs].sort());
    expect((await call("PATCH", path, { reach: "SCHOOLS", schools: group, group: "Lagos" })).json.story).toMatchObject({ readers: expect.stringMatching(/^(?:LASU and Caleb University|Caleb University and LASU)$/), why: "It is about schools in Lagos State." });
    expect((await call("PATCH", path, { reach: "SCHOOLS", schools: [...group, uniben], group: "Lagos" })).json.story.why).toBe("You chose the readers.");
    expect((await call("GET", "/v1/admin/newsletter/room/region?name=FEDERAL")).json.schools.sort()).toEqual([uniben, unibadan, bayero].sort());
  });
});

/** The same morning, 9:35 to 9:51. The free allowance was used up and he had to say everything three times. */
describe("the talk about a notice, without a model", () => {
  const phone = async (person: string) => {
    const family = crypto.randomUUID();
    await db.query("insert into public.refresh_tokens(id,user_id,family_id,token_hash,expires_at) values(gen_random_uuid(),$1,$2,$3,now()+interval '9 days')", [person, family, family]);
    await db.query("insert into app_private.push_devices(user_id,token,platform,label,build_version,active,session_family_id) values($1,$2,'android','Phone','0.3.66',true,$3)", [person, "ExponentPushToken[" + family + "]", family]);
  };
  it("knows whom he means, asks for the words, and says when no phone is there", async () => {
    expect((await say("@warrior")).text).toBe("That is Gideon Second (@warrior), UNIBEN. Tell me what to do with this account.");
    expect((await say("Is the user name")).text).toBe("Yes, I have Gideon Second. What should I do?");
    expect((await say("Send him a notification")).text).toBe("What should it say to Gideon Second?");
    const ready = await say("He should set up his account and timetable");
    expect(ready.text).toBe("It is ready: Notify Gideon Second. Write “send it” or press Confirm, and it happens.\n“Please set up your account and timetable.”");
    expect(line(ready, "Phones")).toBe("No phone is signed in there, so it only shows inside the app.");
    // It was still waiting. "Resend" sends it, and says why nothing had come.
    expect((await say("Yes resend it cus i didn't get anything")).text).toBe("It had not gone out yet, it was still waiting for your yes. Sent to 1 person. No phone is signed in there, so it only shows inside the app.");
    expect((await notices()).map((entry) => entry.user_id)).toEqual([second]);
    expect((await say("I didn't see any in app notifications")).text).toMatch(/^“Finish setting up KampusOne” went to Gideon Second \(@warrior\), today at .+\. No phone is signed in on that account, so nothing rang\. In the app it stands under notifications, not opened yet\. For another account write “send it to @username”\.$/);
    // A word that is nobody's name is another kind of sentence, and two people with one name are a question.
    expect((await say("send it to gideon")).text).toMatch(/^Several people match “gideon”|sent to 1 person/);
  });

  it("sends words he has read to the people he names next, at once", async () => {
    await phone(esther);
    steps = [[["prepare_notice", { title: "Welcome to KampenOne!", message: "Welcome aboard! Set up your university and timetable to get the most out of Kampen One.", people: ["@warrior"] }]], "Let me know when to send it."];
    const first = await say("Send Gideon a welcome notice @warrior");
    // Whatever the model says, he reads what to write.
    expect(first.text).toBe("Let me know when to send it.\nNothing has gone out yet. Write “send it” and it goes."); expect(line(first, "Title")).toBe("Welcome to KampusOne!");
    steps = "gone";
    const all = await say("Send it to the new 2 users that have joined since yesterday and add push notifications too also send it to @warrior");
    expect(all.text).toBe("“Welcome to KampusOne!”: sent to 3 people. 1 of them also gets it on the phone, the others see it in the app.\nTo Esther Onibudo (@esther), Kelvin Togetherness (@kelvin), Gideon Second (@warrior).");
    expect(await notices()).toEqual([second, esther, kelvin].sort().map((person) => ({ user_id: person, title: "Welcome to KampusOne!", body: "Welcome aboard! Set up your university and timetable to get the most out of KampusOne.", path: null })));
    // One more person gets the same words, and nobody gets them twice.
    expect((await say("Send to Ada too @ada")).text).toContain("To Ada Obi (@ada).");
    expect(await notices()).toHaveLength(4);
  });

  it("shows a crowd or a wrong number first", async () => {
    steps = [[["prepare_notice", { title: "Add your timetable", message: "Please add your timetable in the app.", people: ["@ada"] }]], "Ready. Write “send it”."];
    await say("Tell Ada to add her timetable"); steps = "gone";
    const more = await say("Send it to the new 4 users that joined since yesterday");
    expect(more.text).toContain("You said 4 new people, and I find 2."); expect(more.actions).toHaveLength(1); expect(await notices()).toEqual([]);
    const everyone = await say("send it to everyone");
    expect(everyone.text).toMatch(/^“Add your timetable” is ready for everyone, 7 people\./); expect(await notices()).toEqual([]);
    expect((await say("send it")).text).toMatch(/^Sent to 7 people\./);
  });

  it("lists who came since yesterday, and writes to them", async () => {
    const list = (await say("List the users that have joined from yesterday till now")).text;
    expect(list).toMatch(/^2 people joined since yesterday:\n/); expect(list).toContain("Esther Onibudo (@esther)"); expect(list).toContain("Kelvin Togetherness (@kelvin)");
    const ready = await say("Yh send them an in app notifications and push notifications too that they need to setup their timetable and universities too if they haven't to get started");
    expect(ready.actions[0]!.preview.body).toBe("Please set up your timetable and universities too if you haven't, to get started.");
    expect(line(ready, "To")).toBe("Esther Onibudo (@esther), Kelvin Togetherness (@kelvin)");
  });

  it("reminds the model of the people it left out", async () => {
    steps = [[["prepare_notice", { title: "Complete your profile", message: "Please complete your profile and add your timetable.", people: ["@warrior"] }]], [["prepare_notice", { title: "Complete your profile", message: "Please complete your profile and add your timetable.", people: ["@warrior"], joined_hours: 24 }]], "It is ready for three people. Write “send it”."];
    const ready = await say("The notification is for people who signed up in the last 24 hours and for Gideon okay just tell them to complete their profile and add their timetables");
    expect(line(ready, "People")).toBe("3");
    // Without a model he finds the same people.
    thread = null; steps = "gone"; await forget();
    const own = await say("The notification is for people who signed up in the last 24 hours and for @warrior okay just tell them to complete their profile and add their timetables");
    expect(line(own, "To")).toBe("Esther Onibudo (@esther), Kelvin Togetherness (@kelvin), Gideon Second (@warrior)"); expect(own.actions[0]!.preview.body).toBe("Please complete your profile and add your timetables.");
  });

  it("reads whom he names, and nothing else", () => {
    const at = new Date("2026-12-31T08:48:30Z"), names = (text: string) => aimIn(text, at)?.names;
    expect(names("send it to esther and kelvin")).toEqual(["esther", "kelvin"]); expect(names("add @ada too")).toEqual(["@ada"]);
    expect(aimIn("send it to the 2 new users from yesterday till now", at)).toMatchObject({ expects: 2, since: { at: "2026-12-29T23:00:00.000Z", words: "since yesterday" } });
    for (const text of ["Send it", "send it again", "yes send it to them now", "Send him a notification", "send it tomorrow", "send the email to everyone", "send it to new users", "send it to edo state"]) expect(aimIn(text, at), text).toBeNull();
    expect(toReader("they should all bring their ID cards")).toBe("Please bring your ID cards."); expect(toReader("Resumption is on Monday")).toBe("Resumption is on Monday.");
  });
});

describe("the release dashboard",()=>{
  it("opens a notice only for its recipient and keeps the exact button destination",async()=>{
    const banner=id(985);
    await db.query("insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values($1,$2,$3,'post','test/banner','image/jpeg',300,'sample.jpg')",[banner,owner,uniben]);
    const content={requestId:id(986),userIds:[owner],title:"Choose your campus",body:"Set your institution to see your classes.",template:"reminder",opens:"school",button:"Find my school",imageId:banner,push:false};
    const sent=await call("POST","/v1/admin/notices",content);
    expect(sent.status,JSON.stringify(sent.json)).toBe(200);
    expect(sent.json).toMatchObject({people:1,phones:0});
    expect(await rows("select id from app_private.notification_outbox where dedupe_key like $1",["notice:"+content.requestId+":%"])).toHaveLength(0);
    const notice=(await rows<{id:string}>("select id from public.in_app_notifications where dedupe_key like $1",["notice:"+content.requestId+":%"]))[0]!;
    const mobile={label:"Test",platform:"android",nativeToken:"private-fixture-234567890"};
    for(const buildVersion of ["0.3.66","0.3.67+calls"]){
      const registration=await call("POST","/v1/notifications/devices",{...mobile,buildVersion});
      expect(registration.status).toBe(200);
      if(buildVersion==="0.3.66"){
        const legacy=await call("GET","/v1/notifications/inbox");
        const received=legacy.json.notifications.find((item:{id:string})=>item.id===notice.id);
        expect(received.path).toContain("/profile-settings?section=school");
        expect(received.path).not.toContain("noticeImage");
        expect(received).not.toHaveProperty("notice_version");
      }
    }
    const inbox=await call("GET","/v1/notifications/inbox");
    expect(inbox.json.notifications).toContainEqual(expect.objectContaining({id:notice.id,path:"/notice?id="+notice.id}));
    const detail=await call("GET","/v1/notifications/inbox/"+notice.id);
    expect(detail.json.notification).toMatchObject({template:"reminder",button:content.button,target:"/profile-settings?section=school",imageUrl:env.PUBLIC_API_ORIGIN+"/v1/media/"+banner});
    expect((await call("POST","/v1/admin/notices",{...content,userIds:[esther],requestId:id(987),push:true})).json).toMatchObject({people:1});
    const other=(await rows<{id:string}>("select id from public.in_app_notifications where dedupe_key like $1",["notice:"+id(987)+":%"]))[0]!;
    expect((await call("GET","/v1/notifications/inbox/"+other.id)).status).toBe(404);
    expect((await call("POST","/v1/admin/notices",{...content,opens:"https://not-an-app.example/"})).status).toBe(400);
    expect((await call("POST","/v1/admin/notices",{...content,imageId:id(995)})).status).toBe(400);
  });
  it("summarizes study creation events and lists today's successful sign-ins once",async()=>{
    for(const name of ["note_created","notebook_created","note_created"])await db.query("insert into public.product_events(user_id,institution_id,event_name,feature,client_request_id)values($1,$2,'feature_completed',$3,gen_random_uuid())",[esther,uniben,name]);
    for(let i=0;i<2;i++)await db.query("insert into app_private.audit_events(actor_user_id,university_id,action,target_type,outcome)values($1,$2,'auth.signin','session','succeeded')",[esther,uniben]);
    const list=await call("GET","/v1/admin/desk/people?kind=today&sort=seen");
    expect(list.status,JSON.stringify(list.json)).toBe(200);
    expect(list.json.rows.filter((row:{id:string})=>row.id===esther)).toHaveLength(1);
    const dashboard=await call("GET","/v1/admin/insights?period=today");
    expect(dashboard.status,JSON.stringify(dashboard.json)).toBe(200);
    expect(dashboard.json.money).toMatchObject({mrr:0,arr:0,paidSubscribers:0});
    expect(dashboard.json.activity.notes).toMatchObject({created:2,books:1,creators:1,totalCreated:2,totalBooks:1});
  });
});

describe("private moderation reports",()=>{
  it("queues an appeal and distinct reporter spikes only once, without copying student text",async()=>{
    const {queueModerationAlerts}=await import("../src/noah/alerts");
    const target=ada;
    expect((await call("POST","/v1/people/"+owner+"/report",{reason:"Spam"})).status).toBe(400);
    const profile=await call("POST","/v1/people/"+target+"/report",{reason:"Spam",details:"Confidential evidence"});
    expect(profile.status,JSON.stringify(profile.json)).toBe(201);
    expect((await call("POST","/v1/people/"+target+"/report",{reason:"Spam"})).json.requestId).toBe(profile.json.requestId);
    const source=id(810),live=id(811),removed=id(812);
    await db.query("insert into public.content_sources(id,university_id,name,verified)values($1,$2,'Reporter fixture',true)",[source,uniben]);
    for(const [post,status] of [[live,"PUBLISHED"],[removed,"ARCHIVED"]]){
      await db.query("insert into public.feed_posts(id,source_id,university_id,author_user_id,category,title,summary,body,audience,status,published_at,updated_at) values($1,$2,$3,$4,'UPDATE','Fixture','Summary','Fixture body','{\"visibility\":\"PUBLIC\"}',$5,now()-interval '1 hour',now())",[post,source,uniben,target,status]);
    }
    await db.query("insert into app_private.feed_cases(institution_id,post_id,state,held_at,reason,appeal,revision,updated_at) select university_id,id,'APPEALED',updated_at,'Decision','Private appeal',2,now() from public.feed_posts where id=$1",[removed]);
    for(const reporter of [owner,esther]){
      await db.query("insert into public.feed_reports(post_id,reporter_user_id,institution_id,reason) values($1,$2,$3,'Review')",[live,reporter,uniben]);
    }
    expect(await queueModerationAlerts(env)).toBe(1);
    await db.query("insert into public.feed_reports(post_id,reporter_user_id,institution_id,reason) values($1,$2,$3,'Review')",[live,second,uniben]);
    for(const reporter of [esther,second])await db.query("insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,outcome) values($1,$2,'profile.reported','profile',$3,'succeeded')",[reporter,uniben,target]);
    expect(await queueModerationAlerts(env)).toBe(2);
    expect(await queueModerationAlerts(env)).toBe(0);
    const queued=await rows<{body:string;path:string;slack_state:string}>("select body,path,slack_state from app_private.noah_alerts where dedupe_key like 'report-spike:%' or dedupe_key like 'feed-appeal:%'");
    expect(queued.map(alert=>alert.path).sort()).toEqual(["/admin/content/feed?post="+live,"/admin/content/feed?post="+removed,"/admin/people?person="+target].sort());
    expect(queued.every(alert=>alert.slack_state==="WAITING"&&!/Confidential|Private/.test(alert.body))).toBe(true);
    const inbox=await call("GET","/v1/admin/noah/alerts?kind=REPORT&universityId="+unibadan);
    expect(inbox.status).toBe(200);
    expect(inbox.json.alerts).toEqual([]);
  });
});
