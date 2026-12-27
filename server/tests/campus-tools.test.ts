import { groupTags, pendingGroupNotice } from "../src/lib/group-mentions";
import { beforeAll, afterAll, it, vi } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Hono, type Context, type Next } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import { messageRoutes } from "../src/routes/messages";
import { campusRoutes } from "../src/routes/campus";
import { canReadMedia } from "../src/routes/media";
import { studentGroupRoutes } from "../src/routes/student-groups";
import { createTestDatabase, testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { AppError } from "../src/lib/errors";
const mock = vi.hoisted(() => ({ paid: false, bad: false, badMethod: false }));
const uid = () => crypto.randomUUID(),
  campus = uid(),
  otherCampus = uid();
const owner = uid(),
  member = uid(),
  nonmember = uid(),
  foreign = uid(),
  people = [owner, member, foreign, nonmember].map((id) => ({ id }));
let db: PGlite;
vi.mock("../src/lib/database", () => ({
  database: () => testDatabaseAdapter(db),
  sqlClient: () => testSqlClient(db),
  firstRow: (r: { rows: unknown[] }) => r.rows[0],
}));
vi.mock("../src/middleware/auth", () => ({
  requireAuth: async (_c: Context, n: Next) => n(),
  currentUser: (c: Context) => ({
    id: c.req.header("x-user"),
    email: "test@example.invalid",
    universityId: c.req.header("x-user") === foreign ? otherCampus : campus,
    roles: ["STUDENT"],
  }),
}));
vi.mock("../src/services/community-push", () => ({ deliverCommunityPush: async () => ({}) }));
vi.mock("../src/lib/collection-provider", () => ({
  bachsCollectionsEnabled: () => true,
  collectionConfigured: () => true,
}));
vi.mock("../src/lib/bachs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/bachs")>()),
  getBachsCheckoutSettings: async () => ({ bankTransferEnabled: true, feePreference: "org_pays" }),
  createBachsCheckout: async (_: unknown, v: { reference: string; successUrl:string; cancelUrl:string }) => {
    assert.match(v.successUrl,/^https:\/\/links\.kampusone\.app\/s\/contribute\/[a-f0-9-]{36}$/);
    assert.equal(v.successUrl,v.cancelUrl);
    return {
      checkoutId: "ch_" + v.reference,
      checkoutUrl: "https://sandbox-checkout.bachs.io/abc",
      reference: v.reference,
    };
  },
  getBachsCheckout: async (_: unknown, id: string) => ({
    checkout_id: id,
    charge: { payment_id: "p_" + id },
    currency: "NGN",
    reference: id.slice(3),
    amount: "1515.00",
    status: mock.paid ? "completed" : "pending",
  }),
  getBachsPayment: async (_: unknown, pid: string) => ({
    payment_id: pid,
    checkout_id: pid.slice(2),
    reference: pid.slice(5),
    amount: "1515.00",
    amount_paid: mock.bad ? "20.00" : "1515.00",
    payment_method: mock.badMethod ? "CARD" : "NGN_BANK_TRANSFER",
    currency: "NGN",
    fees: { currency: "NGN", amount: "10.00" },
    merchant_bears_cost: true,
    completed_at: new Date().toISOString(),
    status: "succeeded",
  }),
}));
const app = new Hono().route("/messages", messageRoutes).route("/v1/campus", campusRoutes).route("/groups", studentGroupRoutes);
app.onError((e, c) => c.json({ error: e.message }, e instanceof AppError ? e.status : 500));
beforeAll(async () => {
  db = await createTestDatabase();
  for (const [i, uni] of [campus, otherCampus].entries())
    await db.query("insert into public.universities(id,name,slug,updated_at) values($1,$2,$3,now())", [
      uni,
      "Group campus " + i,
      "group-campus-" + i,
    ]);
  for (const [i, user] of [owner, member, nonmember, foreign].entries()) {
    await db.query(
      "insert into public.users(id,email,password_hash,updated_at) values($1,$2,'test-only',now())",
      [user, "groups" + i + "@example.invalid"],
    );
    await db.query(
      "insert into public.profiles(id,user_id,university_id,username,display_name,updated_at) values(gen_random_uuid(),$1,$2,$3,$4,now())",
      [user, user === foreign ? otherCampus : campus, "groupuser" + i, "Group person " + i],
    );
  }
  for (const migration of [
    "20261217183000_campus_tools.sql",
    "20261217224001_circle_threads.sql",
    "20261218090001_group_study.sql", "20261218150001_announcement_threads.sql", "20261219020000_chat_edits.sql", "20261219170100_study_presence.sql",
    "20261217224002_stories_and_direct_hides.sql",
    "20261217224005_events.sql",
    "20261218090006_contribution_retries.sql",
    "20261222090002_group_quizzes_and_admin_cap.sql",
    "20261222090006_contribution_service_fee.sql",
  ])
    await db.exec(
      readFileSync(new URL("../../database/neon/migrations/" + migration, import.meta.url), "utf8"),
    );
}, 60000);
afterAll(async () => db?.close());
const env = { ENVIRONMENT: "staging", PAYMENTS_ENABLED: "true", BACHS_API_KEY: "sk_sandbox_mock", CONTRIBUTE_CHECKOUT_ENABLED: "true" };
async function send(i: number, url: string, body?: unknown, status = 200) {
  const r = await app.request(
    "/v1/campus" + url,
    {
      method: body ? "POST" : "GET",
      headers: { "x-user": people[i]!.id, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    env,
  );
  const response = (await r.json()) as any;
  assert.equal(r.status, status, url + " " + JSON.stringify(response).slice(0, 180));
  return response;
}
it("accepts a one-tap profile request and preserves approval for existing moderated groups", async () => {
  const post = (url: string, id: string, body: object) =>
    app.request(url, {
      method: "POST",
      headers: { "x-user": id, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const r = await post("/groups", owner, { kind: "COMMUNITY", name: "Class updates", requestId: uid() });
  const { group } = (await r.json()) as { group: { id: string } };
  const request = await post("/groups/" + group.id + "/join", member, {
    profileOnly: true,
    guidelinesVersion: 1,
    guidelinesAccepted: true,
  });
  assert.equal(request.status, 202);
  const saved = await db.query(
    "select matriculation_number,status from app_private.community_join_requests where group_id=$1",
    [group.id],
  );
  assert.deepEqual(saved.rows, [{ matriculation_number: "Not shared", status: "PENDING" }]);
});
it("limits rooms to five photos and protects requests by school, owner and blocks", async () => {
  const intro = { name: "Alex", age: "20", hobbies: "tennis", dislikes: "noise" },
    room = {
      intro,
      price: 0,
      photos: Array.from({ length: 5 }, (_, i) => "data:image/jpeg;base64,/9j/" + "a".repeat(100) + i),
      area: "Main gate",
      description: "A lovely room",
    };
  await send(0, "/rooms", { ...room, photos: room.photos.slice(1) }, 400);
  const wrapped = room.photos.map(photo=>photo.slice(0,78)+"\r\n"+photo.slice(78));
  await send(0,"/rooms",{...room,photos:[...room.photos.slice(0,4),wrapped[0]]},400);
  await send(0,"/rooms",{...room,photos:[...room.photos.slice(0,4),room.photos[4]+"a".repeat(150000)]},400);
  const rid = (await send(0, "/rooms", {...room,photos:wrapped}, 201)).room.id;
  assert.equal((await send(0, "/rooms", room, 201)).room.id,rid);
  await send(0, "/rooms", {...room,area:"Changed neighbourhood"},409);
  assert.equal((await send(1, "/rooms")).rooms.length, 1);
  assert.equal((await send(2, "/rooms")).rooms.length, 0);
  await send(2, "/rooms/" + rid, null, 404);
  assert.equal((await send(1, "/rooms/" + rid)).room.photos.length, 5);
  await send(1, "/rooms/" + rid + "/request", { withdraw: false, intro });
  const req = (await send(0, "/requests")).requests[0];
  await send(1, "/requests/" + req.id, { decision: "accept" }, 404);
  await send(0, "/requests/" + req.id, { decision: "accept" });
  assert.equal((await send(1, "/rooms/" + rid)).room.status, "accepted");
  await db.query("insert into user_blocks values ($1,$2)", [people[0]!.id, people[1]!.id]);
  assert.equal((await send(1, "/rooms")).rooms.length, 0);
  await db.exec("delete from user_blocks");
});
it("enforces private links, approvals, author-only notices and group chat isolation", async () => {
  const group = {
    name: "Course group",
    description: "",
    kind: "info",
    private: true,
    manual: true,
    requestId: uid(),
  };
  const g = (await send(0, "/circles", group, 201)).id;
  assert.equal((await send(0, "/circles", group, 201)).id, g);
  const invite = (await send(0, "/circles/" + g)).group.invite;
  assert.ok(invite);
  assert.equal((await send(1, "/circles")).groups.length, 0);
  await send(1, "/circles/" + g, null, 404);
  await send(2, "/circles/" + invite + "?invite=yes", null, 404);
  assert.equal((await send(1, "/circles/" + invite + "?invite=yes")).posts.length, 0);
  await send(1, "/circles/" + g + "/join", {}, 404);
  assert.equal((await send(1, "/circles/" + g + "/join", { invite })).state, "pending");
  const post = { body: "First class starts at 9", requestId: uid() };
  await send(1, "/circles/" + g + "/posts", post, 403);
  await send(0, "/circles/" + g + "/review", { member: people[1]!.id, accept: true });
  await send(1, "/circles/" + g + "/posts", post, 403);
  await send(0, "/circles/" + g + "/posts", post, 201);
  await send(0, "/circles/" + g + "/posts", post, 201);
  const base="/circles/"+g, first=(await send(1,base+"?thread=yes")).posts[0].id;
  const discussion=base+"/posts/"+first+"/discussion";
  const comment={body:"Can we join online?",requestId:crypto.randomUUID()};
  await send(2,discussion,comment,404);
  const child=(await send(1,discussion,comment,201)).id;
  assert.equal((await send(1,discussion,comment,201)).id,child);
  await send(0,discussion,{requestId:crypto.randomUUID(),body:"Yes",parentId:child},201);
  assert.equal((await send(1,discussion)).comments[1].parent_name, (await send(1,discussion)).comments[0].display_name);
  await send(1,base+"/seen",{ids:[first]});
  await send(1,base+"/seen",{ids:[first]});
  await send(1,base+"/posts/"+first+"/reaction",{emoji:"🔥"});
  const stats=(await send(0,base+"?thread=yes")).posts[0];
  assert.equal(stats.views,1);
  assert.equal(stats.comments,2);
  assert.equal(stats.reactions["🔥"],1);
  assert.equal((await send(1,base+"?thread=yes")).posts[0].views,null);
  const grant={member:people[1]!.id,enabled:true};
  await send(1,base+"/admin",grant,403);
  await send(0,base+"/admin",grant);
  await send(1,base+"/posts",{...post,requestId:crypto.randomUUID(),replyTo:first,quoteCommentId:crypto.randomUUID()},403);
  await send(1,base+"/posts",{...post,requestId:crypto.randomUUID(),replyTo:first,quoteCommentId:child},201);
  assert.equal((await send(0,base+"?thread=yes")).posts[1].comment_quote.body,comment.body);
  await send(0,base+"/admin",{...grant,enabled:false});
  await send(1,base+"/posts",post,403);
  assert.equal((await send(1,base)).posts.length,2);
  assert.equal((await db.query("select * from app_private.notification_outbox")).rows.length, 2);
  const h = (
    await send(
      0,
      "/circles",
      { ...group, kind: "chat", private: false, manual: false, requestId: uid() },
      201,
    )
  ).id;
  assert.equal((await send(0, "/circles?chat=true")).groups.length, 1);
  assert.equal((await send(0, "/circles")).groups.length, 1);
  const link = (await send(0, "/circles/" + h)).group.invite;
  await send(1, "/circles/" + h + "/join", { invite: link });
  await send(1, "/circles/" + h + "/posts", post, 201);
  const message = (await send(0, "/circles/" + h)).posts[0];
  const url = "/v1/campus/circles/" + h + "/posts/" + message.id;
  assert.equal((await editMessage(url, owner)).status, 409);
  const changed = await editMessage(url, member);
  assert.equal(changed.status, 200, await changed.clone().text());
  assert.equal((await send(0, "/circles/" + h)).posts[0].body, "Corrected");
  await db.query("update app_private.circle_messages set created_at=now()-interval '5 minutes' where id=$1",[message.id]);
  assert.equal((await editMessage(url, member)).status, 409);
});
it("only numbers verified transfers, even with concurrent callbacks", async () => {
  const form = {
    title: "Class dues",
    price: 1500,
    fields: [
      { label: "Name", type: "text", options: [] },
      { label: "Level", type: "choice", options: ["100", "200"] },
      { label: "On", type: "date", options: [] },
    ],
    requestId: uid(),
  };
  const f = "/collections/" + (await send(0, "/collections", form, 201)).id;
  // A 1% service fee is shown and paid on top of a class contribution.
  const pay = { price: 1500, totalKobo: 151500, answers: ["Emeka", "200", "2026-12-17"] };
  await send(1, f + "/pay", { price: 1500, answers: pay.answers }, 409);
  await send(2, f, null, 404);
  await send(1, f + "/pay", { ...pay, price: 100 }, 400);
  await send(1, f + "/pay", { ...pay, answers: ["Ada", "400", "2026-12-17"] }, 400);
  await send(1, f + "/pay", { ...pay, answers: ["Ada", "200", "2026-02-30"] }, 400);
  env.CONTRIBUTE_CHECKOUT_ENABLED = "false";
  await send(1, f + "/pay", pay, 503);
  env.CONTRIBUTE_CHECKOUT_ENABLED = "true";
  await send(1, f + "/pay", pay);
  assert.equal((await send(1, f + "/verify", {})).status, "pending");
  assert.equal((await send(0, f + "/receipts")).rows.length, 0);
  const pending = await send(1, "/collections?view=payments");
  assert.equal(pending.forms[0].receipt_no,null);
  assert.equal((await send(2, "/collections?view=payments")).forms.length,0);
  mock.paid = true;
  mock.bad = true;
  await send(1, f + "/verify", {}, 503);
  assert.equal((await send(0, f + "/receipts")).rows.length, 0);
  mock.bad = false;
  mock.badMethod = true;
  await send(1, f + "/verify", {}, 503);
  mock.badMethod = false;
  await Promise.all([send(1, f + "/verify", {}), send(1, f + "/verify", {})]);
  await send(1, f + "/verify", {});
  assert.equal((await send(1, f)).form.receipt_no, 1);
  const receipt = (await send(1, f)).form;
  assert.deepEqual(receipt.answers,pay.answers);
  assert.equal(receipt.checkout_url,null);
  assert.equal((await send(1, "/collections?view=payments")).forms[0].receipt_no,1);
  assert.equal((await send(0, "/collections")).forms.find((entry:{id:string})=>f.endsWith(entry.id)).paid,1);
  assert.equal((await send(0, f)).form.answers,null);
  assert.equal((await send(1, f + "/receipts")).rows.length, 0);
  await send(3, f + "/pay", pay);
  await send(3, f + "/verify", {});
  assert.deepEqual(
    (await send(0, f + "/receipts")).rows.map((x: { receipt_no: number }) => x.receipt_no),
    [1, 2],
  );
  env.ENVIRONMENT = "production";
  assert.equal((await send(0,f+"/receipts")).rows.length,0);
  assert.equal((await send(0,"/collections")).forms.find((entry:{id:string})=>f.endsWith(entry.id)).paid,0);
  assert.equal((await send(1,"/collections?view=payments")).forms.length,0);
  env.ENVIRONMENT = "staging";
  await assert.rejects(db.exec("delete from app_private.contribution_receipts"));
  await send(0, f + "/close", {});
});
it("keeps Study quiet, validates poll eligibility and reply scope, and removes selected messages atomically", async () => {
  const count = async () => (await db.query("select id from app_private.notification_outbox")).rows.length;
  const baseline = await count();
  const create = async (kind: string) =>
    "/circles/" +
    (
      await send(
        0,
        "/circles",
        { kind, name: "Signals", description: "CPE", private: false, manual: false, requestId: uid() },
        201,
      )
    ).id;
  const study = await create("study"),
    info = await create("info");
  await send(1, study + "/join", {});
  await send(1, info + "/join", {});
  const post = { kind: "poll", body: "When?", options: ["Morning", "Evening"], requestId: uid() };
  await send(1, study + "/posts", { ...post, options: ["Same", " same "] }, 400);
  const poll = (await send(1, study + "/posts", post, 201)).id;
  const vote = study + "/posts/" + poll + "/vote";
  await send(3, vote, { choice: 0 }, 404);
  await send(2, vote, { choice: 0 }, 404);
  await send(0, vote, { choice: 2 }, 404);
  await send(0, vote, { choice: 1 });
  await send(0, vote, { choice: 0 });
  await send(1, vote, { choice: 1 });
  const voted = (await send(0, study)).posts[0];
  assert.deepEqual(voted.votes, { "0": 1, "1": 1 });
  assert.equal(voted.my_vote, 0);
  const question = { kind: "question", body: "What is the time constant?", requestId: uid() };
  const q = (await send(0, study + "/posts", question, 201)).id;
  const reply = { replyTo: q, body: "R × C", requestId: uid() };
  await send(0, info + "/posts", reply, 403);
  const a = (await send(1, study + "/posts", reply, 201)).id;
  const answers = (await send(0, study + "?replies=" + q)).posts;
  assert.deepEqual(
    answers.map((v: any) => v.id),
    [a],
  );
  assert.equal(answers[0].reply_body, question.body);
  await send(1, study + "/delete", { ids: [a, q], scope: "everyone" }, 403);
  assert.equal((await send(0, study)).posts.length, 3);
  await send(1, study + "/delete", { ids: [q], scope: "me" });
  assert.equal((await send(1, study)).posts.at(-1).reply_body, null);
  assert.equal((await send(0, study)).posts.length, 3);
  await send(1, study + "/delete", { ids: [a], scope: "everyone" });
  await send(0, study + "/delete", { ids: [q, poll], scope: "everyone" });
  assert.deepEqual((await send(0, study)).posts, []);
  await send(1, study + "/posts", post, 403);
  await send(1, vote, { choice: 1 }, 404);
  assert.equal(await count(), baseline);
  const faq = { ...question, requestId: uid(), answer: "R × C" };
  await send(1, info + "/posts", faq, 403);
  await send(0, info + "/posts", faq, 201);
  assert.equal((await send(1, info)).posts[0].answer, "R × C");
  const infoPoll = (await send(0, info + "/posts", { ...post, requestId: uid() }, 201)).id;
  await send(1, info + "/posts/" + infoPoll + "/vote", { choice: 1 });
  await send(1, info + "/posts", { ...reply, replyTo: infoPoll }, 403);
  assert.equal(await count(), baseline + 2);
  await send(0, info + "/delete", { ids: [infoPoll], scope: "everyone" });
  assert.equal((await send(1, info)).posts.length, 1);
});
it("rotates private links and restricts settings and private files to their intended audience", async () => {
  const path =
    "/circles/" +
    (
      await send(
        0,
        "/circles",
        {
          kind: "study",
          name: "Lab results",
          description: "",
          private: true,
          manual: true,
          requestId: uid(),
        },
        201,
      )
    ).id;
  const old = (await send(0, path)).group.invite;
  await send(1, path + "/renew-invite", {}, 404);
  const { invite } = await send(0, path + "/renew-invite", {});
  await send(1, path + "/join", { invite: old }, 404);
  await send(1, path + "/join", { invite });
  assert.equal((await send(1, path)).group.invite, null);
  await send(1, path + "/leave", {});
  await send(1, path + "/join", { invite });
  const media = {
    id: uid(),
    owner_user_id: owner,
    institution_id: campus,
    kind: "message",
    object_key: uid(),
    content_type: "image/jpeg",
  };
  await db.query(
    "insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values($1,$2,$3,'message',$4,'image/jpeg',300,'Lab.jpg')",
    [media.id, owner, campus, media.object_key],
  );
  const settings = {
    name: "Updated lab",
    description: "Physics",
    guidelines: "Stay on topic.",
    manual: true,
    avatarMediaId: media.id,
    coverMediaId: null,
  };
  await send(1, path + "/settings", settings, 403);
  await send(0, path + "/settings", settings);
  const mayRead = (id: string) =>
    canReadMedia(env as any, { id, universityId: id === foreign ? otherCampus : campus } as any, media);
  await assert.rejects(mayRead(member), /unavailable/);
  await send(0, path + "/review", { member, accept: true });
  assert.equal((await send(1, path)).group.guidelines, settings.guidelines);
  await mayRead(member);
  await send(0, path + "/settings", { ...settings, avatarMediaId: null });
  await assert.rejects(mayRead(member), /unavailable/);
  const file = { body: "", requestId: uid(), mediaId: media.id };
  await send(1, path + "/posts", file, 403);
  const { id } = await send(0, path + "/posts", file, 201);
  assert.equal((await editMessage("/v1/campus"+path+"/posts/"+id, owner)).status,409);
  assert.equal((await send(1, path)).posts[0].original_name, "Lab.jpg");
  await mayRead(member);
  await assert.rejects(mayRead(foreign), /unavailable/);
  await assert.rejects(mayRead(nonmember), /unavailable/);
  await db.query("insert into user_blocks values ($1,$2)", [member, owner]);
  await assert.rejects(mayRead(member), /unavailable/);
  assert.deepEqual((await send(1, path)).posts, []);
  await db.exec("delete from user_blocks");
  await send(0, path + "/delete", { ids: [id], scope: "everyone" });
  await assert.rejects(mayRead(member), /unavailable/);
});

it("stops ticket checkouts at the event start and keeps existing references private",async()=>{
  const form={title:"Engineering dinner",price:1500,fields:[{label:"Name",type:"text",options:[]}],requestId:uid()};
  const {id}=await send(0,"/collections",form,201);
  const eventId=uid();
  await db.query(`insert into app_private.campus_events(id,institution_id,owner,request_id,request_hash,title,description,venue,starts_at,photos,collection_id)
    values ($1,$2,$3,$4,'test','Dinner','Meet classmates','Student hall',now()+interval '1 day','[]',$5)`,[eventId,campus,owner,uid(),id]);
  const key="/collections/"+id;
  const payment={price:1500,answers:["Student member"]};
  await send(1,key+"/pay",payment);
  assert.equal((await send(1,key)).form.event_id,eventId);
  // GET never exposes a possibly expired link. Only the payer can resume via POST.
  assert.equal((await send(1,key)).form.checkout_url,null);
  assert.equal((await send(1,key)).form.has_checkout,true);
  assert.equal((await send(3,key)).form.has_checkout,false);
  assert.equal((await send(3,key)).form.answers,null);
  await db.query("update app_private.campus_events set starts_at=now()-interval '1 second' where id=$1",[eventId]);
  assert.equal((await send(1,key)).form.checkout_url,null);
  assert.equal((await send(1,key)).form.closed,true);
  await send(3,key+"/pay",payment,404);
  await send(1,key+"/pay",payment,404);
});

it("keeps a study timer across requests and prevents competing timers in either group system", async () => {
  const create = async (kind: string) =>
    "/circles/" +
    (
      await send(
        0,
        "/circles",
        { kind, name: "Signals lab", description: "", manual: false, private: false, requestId: uid() },
        201,
      )
    ).id;
  const study = await create("study"),
    info = await create("info");
  await send(1, study + "/join", {});
  await send(1, info + "/join", {});
  await send(1, info + "/study", null, 403);
  await send(2, study + "/study", null, 403);
  await send(3, study + "/study", null, 403);
  const start = { requestId: uid(), goalMinutes: 50 };
  const { active } = await send(1, study + "/study/start", start, 201);
  assert.equal(active.goal_minutes, 50);
  assert.equal((await send(1, study + "/study/start", start, 201)).active.id, active.id);
  const legacy = await app.request(
    "/groups",
    {
      method: "POST",
      headers: { "x-user": member, "content-type": "application/json" },
      body: JSON.stringify({ name: "Revision group", kind: "STUDY_GROUP", requestId: uid() }),
    },
    env,
  );
  const other = ((await legacy.json()) as any).group.id;
  const overlap = await app.request(
    "/groups/" + other + "/study/start",
    {
      method: "POST",
      headers: { "x-user": member, "content-type": "application/json" },
      body: JSON.stringify({ requestId: uid() }),
    },
    env,
  );
  assert.equal(overlap.status, 409);
  await db.query(
    "update public.student_group_study_sessions set started_at=now()-interval '17 minutes' where id=$1",
    [active.id],
  );
  assert.equal((await send(1, study + "/study")).active.id, active.id);
  await send(0, study + "/study/stop", { sessionId: active.id }, 404);
  const stopped = await send(1, study + "/study/stop", { sessionId: active.id });
  assert.ok(stopped.session.seconds >= 1020);
  assert.equal(
    (await send(1, study + "/study/stop", { sessionId: active.id })).session.seconds,
    stopped.session.seconds,
  );
  const stats = await send(0, study + "/study");
  assert.ok(stats.days.some((d: any) => d.user_id === member && d.seconds > 0));
  assert.equal(stats.members.find((m: any) => m.user_id === member).studying_now, false);
  const { active: lease } = await send(1, study + "/study/start?presence=1", { requestId: uid() }, 201);
  assert.equal((await db.query("select id from public.student_group_study_sessions where id=$1 and last_seen_at is not null",[lease.id])).rows.length,1);
  const pulse = { sessionId: lease.id };
  assert.equal((await send(0, study + "/study/pulse", pulse)).active, false);
  assert.equal((await send(1, study + "/study/pulse", pulse)).active, true);
  await db.query("update public.student_group_study_sessions set started_at=now()-interval '10 hours',last_seen_at=now()-interval '9 hours 54 minutes' where id=$1",[lease.id]);
  assert.equal((await send(1, study + "/study/pulse", pulse)).active, false);
  assert.equal((await send(1, study + "/study")).active, null);
  assert.equal((await send(1, study + "/study/stop", pulse)).session.seconds, 360);
  await send(1, study + "/study/start", { requestId: uid() }, 201);
  await send(1, study + "/leave", {});
  assert.equal(
    (
      await db.query(
        "select * from public.student_group_study_sessions where user_id=$1 and ended_at is null",
        [member],
      )
    ).rows.length,
    0,
  );
  const count = async () =>
    (await db.query("select * from app_private.notification_outbox where user_id=$1", [member])).rows.length;
  const n = await count();
  await send(3, info + "/notifications", { enabled: false }, 404);
  await send(1, info + "/notifications", { enabled: false });
  await send(0, info + "/posts", { body: "Quiet notice", requestId: uid() }, 201);
  assert.equal(await count(), n);
  await send(1, info + "/notifications", { enabled: true });
  await send(0, info + "/posts", { body: "New notice", requestId: uid() }, 201);
  assert.equal(await count(), n + 1);
});

it("authenticates @Kira, shares only the chosen quote or picture and never trusts a client-written AI identity", async () => {
  const provider = await import("../src/lib/ai-provider");
  const policy = await import("../src/lib/student-ai-policy");
  const { id } = await send(
    0,
    "/circles",
    { kind: "study", name: "Study help", description: "", manual: false, private: false, requestId: uid() },
    201,
  );
  const path = "/circles/" + id;
  await send(1, path + "/join", {});
  assert.equal((await send(1, path + "/members?q=groupuser0")).members[0].user_id, owner);
  assert.equal((await send(3, path + "/members")).members.length, 0);
  const media = uid();
  await db.query(
    "insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values($1,$2,$3,'message',$4,'image/jpeg',3,'Image.jpg')",
    [media, owner, campus, media],
  );
  const { id: quote } = await send(
    0,
    path + "/posts",
    { body: "This is the graph", mediaId: media, requestId: uid() },
    201,
  );
  const message = { body: "@Kira please explain this to @groupuser0", replyTo: quote, requestId: uid() };
  await send(1, path + "/posts", { ...message, is_kira: true }, 400);
  const { id: postId } = await send(1, path + "/posts", message, 201);
  assert.equal((await send(1, path + "?files=yes")).posts.length, 1);
  const payload = { postId, consent: true };
  await send(1, path + "/kira", { postId }, 400);
  await send(0, path + "/kira", payload, 403);
  await send(2, path + "/kira", payload, 403);
  await send(3, path + "/kira", payload, 403);
  await send(1, path + "/kira", payload, 503);
  const testEnv = Object.assign(env, {
    AI_ASSISTANT_ENABLED: "true",
    PRIVATE_BUCKET: {
      get: async (key: string) =>
        key === media ? { size: 3, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer } : null,
    },
  });
  try {
    vi.spyOn(provider, "assertAIConfiguration").mockReturnValue({ configured: true } as any);
    vi.spyOn(policy, "studentExperienceReady").mockResolvedValue(true);
    vi.spyOn(policy, "studentAIPolicy").mockResolvedValue({
      user: 10,
      global: 100,
      study: 3,
      chat: 2,
      paidTier: null,
      unlimited: false,
      pro: false,
      complimentary: false,
    });
    const call = vi
      .spyOn(provider, "generateAI")
      .mockResolvedValue({ text: "Here is the slope.", provider: "gateway" });
    const answer = await send(1, path + "/kira", payload);
    assert.equal((await send(1, path + "/kira", payload)).id, answer.id);
    assert.equal(call.mock.calls.length, 1);
    const imports = await db.query(
      `select q.kind from app_private.academic_import_usage q join app_private.ai_requests a
       on q.user_id=a.user_id and q.request_id=a.idempotency_key
       where a.user_id=$1 and a.status='COMPLETED' and a.result->>'groupReply'='true'`,
      [member],
    );
    assert.deepEqual(imports.rows, [{ kind: "image" }]);
    const input = call.mock.calls[0]![1];
    assert.deepEqual(input.history, []);
    assert.equal(input.media?.data, "AQID");
    assert.match(input.prompt, /This is the graph/);
    const reply = (await send(0, path)).posts.at(-1);
    assert.equal(reply.display_name, "Kira");
    assert.equal(reply.is_kira, true);
    assert.equal(reply.reply_to, postId);
    const ask = async () => send(1, path + "/posts", { body: "@Kira explain again", requestId: uid() }, 201);
    await send(1, path + "/kira", { postId: (await ask()).id, consent: true });
    await send(1, path + "/kira", { postId: (await ask()).id, consent: true }, 429);
    assert.equal(call.mock.calls.length, 2);
  } finally {
    vi.restoreAllMocks();
    Reflect.deleteProperty(testEnv, "AI_ASSISTANT_ENABLED");
    Reflect.deleteProperty(testEnv, "PRIVATE_BUCKET");
  }
});

it("uses membership and message visibility for legacy study files, quoted replies and deletion", async () => {
  const sendGroup = async (user: string, path: string, body?: object, expected = 200) => {
    const r = await app.request(
      "/groups" + path,
      {
        method: body ? "POST" : "GET",
        headers: { "x-user": user, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      env,
    );
    const json = (await r.json()) as any;
    assert.equal(r.status, expected, path + " " + JSON.stringify(json).slice(0, 260));
    return json;
  };
  const path =
    "/" +
    (await sendGroup(owner, "", { kind: "STUDY_GROUP", name: "Legacy physics", requestId: uid() }, 201)).group
      .id;
  await sendGroup(member, path + "/join", {});
  assert.equal((await sendGroup(owner, path + "/members?q=groupuser1")).members[0].user_id, member);
  const media = {
    id: uid(),
    owner_user_id: owner,
    institution_id: campus,
    kind: "message",
    object_key: uid(),
    content_type: "application/pdf",
  };
  await db.query(
    "insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values($1,$2,$3,'message',$4,'application/pdf',10,'Revision.pdf')",
    [media.id, owner, campus, media.object_key],
  );
  const read = (id: string) => canReadMedia(env as any, { id, universityId: campus } as any, media);
  const payload = { body: "Explain the circuit", mediaId: media.id, question: true, requestId: uid() };
  await sendGroup(member, path + "/posts", payload, 400);
  const quote = (await sendGroup(owner, path + "/posts", payload, 201)).post.id;
  await read(member);
  await assert.rejects(read(nonmember), /unavailable/);
  const reply = (
    await sendGroup(
      member,
      path + "/posts",
      { body: "@groupuser0, see page 3", replyTo: quote, requestId: uid() },
      201,
    )
  ).post.id;
  const addressed=await db.query("select user_id,path from public.in_app_notifications where dedupe_key=$1", ["study-tag:"+reply+":"+owner]);
  assert.equal((await testDatabaseAdapter(db).execute(pendingGroupNotice(owner,"study-tag:"+reply+":"+owner))).rows.length,1);
  assert.deepEqual(addressed.rows,[{user_id:owner,path:"/community?id="+path.slice(1)+"&kind=STUDY_GROUP&post="+reply}]);
  assert.equal((await sendGroup(member, path + "/posts?replies=" + quote)).posts[0].reply_body, payload.body);
  assert.equal((await sendGroup(member, path + "/posts?files=yes")).posts[0].original_name, "Revision.pdf");
  await sendGroup(member, path + "/delete", { ids: [quote, reply], scope: "everyone" }, 403);
  await sendGroup(member, path + "/delete", { ids: [quote], scope: "me" });
  await assert.rejects(read(member), /unavailable/);
  assert.equal((await sendGroup(member, path + "/posts?files=yes")).posts.length, 0);
  assert.equal((await sendGroup(member, path + "/posts")).posts[0].reply_body, null);
  assert.equal((await sendGroup(owner, path + "/posts")).posts.length, 2);
  assert.equal(
    (await sendGroup(owner, path + "/delete", { ids: [quote, reply], scope: "everyone" })).deleted,
    2,
  );
  assert.equal((await sendGroup(owner, path + "/posts")).posts.length, 0);
});

function editMessage(path: string, user: string) {
  return app.request(path, {
    method: "PATCH", headers: { "x-user": user, "content-type": "application/json" },
    body: JSON.stringify({ body: "Corrected" }),
  }, env);
}
it("edits only a visible DM from the author in the first five minutes", async () => {
  const thread = uid(), message = uid();
  await db.query("insert into public.direct_threads(id,institution_id,initiator_id,recipient_id,status) values($1,$2,$3,$4,'ACCEPTED')",[thread,campus,owner,member]);
  await db.query("insert into public.direct_messages(id,thread_id,sender_id,body) values($1,$2,$3,'Original')",[message,thread,owner]);
  const path = "/messages/threads/" + thread + "/messages/" + message;
  assert.equal((await editMessage(path, member)).status, 403);
  assert.equal((await editMessage(path, nonmember)).status, 404);
  const reactResponse=await app.request(path+"/reaction",{
    method:"PUT",headers:{"x-user":member,"content-type":"application/json"},
    body:JSON.stringify({reaction:"🔥"}),
  },env);
  assert.equal(reactResponse.status,200);
  const peopleResponse=await app.request(path+"/reactions",{headers:{"x-user":owner}},env);
  assert.equal(peopleResponse.status,200,await peopleResponse.clone().text());
  assert.equal(((await peopleResponse.json()) as any).people[0].user_id,member);
  assert.equal((await app.request(path+"/reactions",{headers:{"x-user":nonmember}},env)).status,404);
  const saved = await editMessage(path, owner);
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal((await saved.json() as {body:string}).body, "Corrected");
  await db.query("update public.direct_messages set created_at=now()-interval '5 minutes' where id=$1",[message]);
  assert.equal((await editMessage(path, owner)).status, 409);
});

it("routes a single mention to the exact message, checks reactions and enforces owner-only transitions", async () => {
  const profile={name:"Study lab",description:"Statics",manual:false,private:false};
  const base="/circles/"+(await send(0,"/circles",{...profile,kind:"study",requestId:uid()},201)).id;
  await send(1,base+"/join",{});
  const msg={body:"@all @Kira @groupuser1 can we meet?",requestId:uid()};
  const receipt=await send(0,base+"/posts",msg,201);
  await send(0,base+"/posts",msg,201);
  await send(0,base+"/kira",{postId:receipt.id,consent:true},403);
  await send(0,base+"/posts",{body:"Email me at hello@groupuser1",requestId:uid()},201);
  const notices=await db.query("select path,user_id from public.in_app_notifications where path like $1", ["/circle?id="+base.split("/")[2]+"%"]);
  assert.deepEqual(notices.rows,[{path:"/circle?id="+base.split("/")[2]+"&post="+receipt.id,user_id:member}]);
  const directory=async()=> (await send(1,"/circles")).groups.find((g:any)=>base==="/circles/"+g.id);
  assert.equal((await directory()).tag_post,receipt.id);
  const eligible=async()=> (await testDatabaseAdapter(db).execute(pendingGroupNotice(member,"circle-tag:"+receipt.id+":"+member))).rows;
  assert.equal((await eligible()).length,1);
  await db.query("insert into user_blocks values ($1,$2)", [member,owner]);
  assert.equal((await eligible()).length,0);
  await send(0,base+"/ownership",{action:"transfer",member},403);
  await db.query("delete from user_blocks where blocker_id=$1 and blocked_id=$2", [member,owner]);
  assert.equal((await send(1,base+"?thread=yes&post="+receipt.id)).posts.length,1);
  await send(1,base+"/seen",{ids:[receipt.id]});
  assert.equal((await directory()).tag_post,null);
  assert.equal((await eligible()).length,0);
  const post=base+"/posts/"+receipt.id;
  await send(1,post+"/reaction",{emoji:"🔥"});
  const reactors=(await send(0,post+"/reactions")).people;
  assert.equal(reactors[0].user_id,member);
  assert.equal(reactors[0].emoji,"🔥");
  assert.deepEqual((await send(2,post+"/reactions")).people,[]);
  await send(1,base+"/ownership",{action:"delete",name:profile.name},403);
  await send(0,base+"/settings",{...profile,private:true,manual:true,avatarMediaId:null,coverMediaId:null});
  assert.equal((await send(1,base)).group.private,true);
  const old=(await send(0,base)).group.invite;
  await send(0,base+"/ownership",{action:"transfer",member:foreign},403);
  await send(0,base+"/ownership",{action:"transfer",member});
  assert.notEqual((await send(1,base)).group.invite,old);
  await send(0,base+"/ownership",{action:"delete",name:profile.name},403);
  await send(1,base+"/ownership",{action:"delete",name:"wrong"},403);
  await send(1,base+"/ownership",{action:"delete",name:profile.name});
  await send(1,base,undefined,404);
});

it("does not confuse named mentions, addresses and @all",()=>{
  assert.deepEqual(groupTags("hello@all https://example.com/@all @Kira @ALLISON @alLiSon"),{all:false,handles:["allison"]});
  assert.deepEqual(groupTags("@all @AdA.Ok. @kira"),{all:true,handles:["ada.ok"]});
});
