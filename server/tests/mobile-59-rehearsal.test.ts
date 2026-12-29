import { readFileSync, readdirSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { test, expect, beforeAll, afterAll, vi } from "vitest";
import { october6Database } from "./helpers/oct6-database";

import { Hono, type Context, type Next } from "hono";
import { testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { accountRoutes } from "../src/routes/account";
import { groupEngagementRoutes } from "../src/routes/group-engagement";
import { messageRoutes } from "../src/routes/messages";
import { studentRoutes } from "../src/routes/student";
import { voiceRoutes } from "../src/routes/voice";
import { AppError } from "../src/lib/errors";

// Keep the real route validators, SQL, foreign keys, triggers and prior data.
// Only transport, session authentication and external side effects are replaced.
vi.mock("../src/lib/database", () => ({
  database: () => testDatabaseAdapter(db),
  sqlClient: () => testSqlClient(db),
  firstRow: (r: { rows: unknown[] }) => r.rows[0],
}));
vi.mock("../src/middleware/auth", () => ({
  requireAuth: async (_c: Context, next: Next) => next(),
  currentUser: (c: Context) => ({ id: c.req.header("x-user"), universityId: campus, roles: ["STUDENT"] }),
}));
vi.mock("../src/services/voice-provider", () => ({
  enabledVoice: () => true,
  signalVoice: async () => {},
  clearVoiceSessions: async () => {},
  voicePass: async () => "test-only",
  directCalls: () => true,
}));
vi.mock("../src/services/community-push", () => ({ deliverCommunityPush: async () => {} }));
vi.mock("../src/lib/live-updates", () => ({ publishUserReads: async () => {} }));

const uuid = () => crypto.randomUUID();
const campus = uuid(),
  thread = uuid(),
  group = uuid(),
  previous = uuid();
const people = Array.from({ length: 8 }, () => uuid());
const sender = people[0]!,
  peer = people[1]!;
const app = new Hono()
  .route("/account", accountRoutes)
  .route("/groups", groupEngagementRoutes(true))
  .route("/circles", groupEngagementRoutes(false))
  .route("/messages", messageRoutes)
  .route("/student", studentRoutes)
  .route("/voice", voiceRoutes);
app.onError((error, c) => c.json({ error: error.message }, error instanceof AppError ? error.status : 500));

async function api(
  user: string,
  path: string,
  body?: unknown,
  status = 200,
  method = body ? "POST" : "GET",
) {
  const response = await app.request(
    path,
    {
      method,
      headers: { "content-type": "application/json", "x-user": user },
      body: JSON.stringify(body),
    },
    { UNIFIED_SCHEMA_READY: "true" },
    { waitUntil() {}, passThroughOnException() {}, props: {} },
  );
  const data = await response.json();
  expect(response.status, path + " " + JSON.stringify(data)).toBe(status);
  return data;
}

const folder = new URL("../../database/neon/migrations/", import.meta.url);
const baseline = readdirSync(folder)
  .filter((n) => /^2026121[78]\d{6}_.*\.sql$/.test(n))
  .sort();
const changes = [
  "20261219010000_voice_pilot.sql",
  "20261229101000_voice_calls.sql",
  "20261219020000_chat_edits.sql",
  "20261219020100_support_reply_push.sql",
  "20261219031500_story_replies.sql",
  "20261219040000_combined_grade_records.sql",
];
let db: PGlite;
async function apply(files: string[]) {
  for (const file of files) {
    try {
      await db.exec(readFileSync(new URL(file, folder), "utf8"));
    } catch (e) {
      throw new Error(file + " " + (e as Error).message);
    }
  }
}
beforeAll(async () => {
  db = await october6Database();
  // Restore the same dependencies as the collection cutover rehearsal. The
  // collection cutover requires the later bank/payout migrations to run first.
  await apply([
    "20261007123000_community_feed_and_native_push.sql",
    "20261009100000_bachs_pricing_psychology.sql",
    "20261010120000_versioned_read_cache.sql",
    "20261010130000_default_product_categories.sql",
    "20261013190000_agent_withdrawal_commission.sql",
    "20261013200000_delivery_checkout_recovery.sql",
    "20261013205000_bachs_bank_details.sql",
    "20261013210000_bachs_agent_banks_and_payouts.sql",
    "20261010140000_bachs_collection_cutover.sql",
    "20261014160000_verified_store_payment_recovery.sql",
    "20261014200000_commerce_notifications.sql",
    "20261015110000_exclusive_agent_roles.sql",
    "20261017120000_campus_release.sql",
    "20261017121000_multi_vendor_checkout.sql",
    "20261017163000_release_completed_store_earnings.sql",
    "20261017183000_alumni_public_badges.sql",
    "20261018190000_account_upload_quota_overrides.sql",
  ]);
  await apply(baseline);

  await db.query(
    "insert into public.universities(id,name,slug,updated_at) values($1,'Rehearsal','rehearsal',now())",
    [campus],
  );
  for (const [index, user] of people.entries()) {
    await db.query(
      "insert into public.users(id,email,password_hash,status,updated_at) values($1,$2,'test-only','ACTIVE',now())",
      [user, "person" + index + "@example.invalid"],
    );
    await db.query(
      "insert into public.profiles(id,user_id,university_id,username,display_name,updated_at) values(gen_random_uuid(),$1,$2,$3,$4,now())",
      [user, campus, "user" + index, "Student " + index],
    );
  }
  await db.query(
    "insert into public.direct_threads(id,institution_id,initiator_id,recipient_id,status) values($1,$2,$3,$4,'ACCEPTED')",
    [thread, campus, sender, peer],
  );
  await db.query(
    "insert into public.direct_messages(id,thread_id,sender_id,body) values($1,$2,$3,'Before update')",
    [previous, thread, sender],
  );
  await db.query(
    "insert into public.gpa_terms(id,university_id,user_id,session_label,semester,level_code,gpa,earned_units,quality_points) values(gen_random_uuid(),$1,$2,'2024/2025',3,'100',4,3,12)",
    [campus, sender],
  );
  const before = await api(sender, "/messages/threads/" + thread);
  expect(before.messages).toMatchObject([{ id: previous, missed_call_id: null }]);
  await apply(changes);
  for (const user of people) {
    await db.query(
      "insert into app_private.voice_pilot(user_id,institution_id,groups_enabled) values($1,$2,true)",
      [user, campus],
    );
  }
  await apply(changes);
}, 120000);
afterAll(async () => {
  await db?.close();
});

test("the old message remains readable and a story reply retains its reference through edits only while the story exists", async () => {
  const route = "/messages/threads/" + thread + "/messages";
  const story = uuid(),
    id = uuid();
  expect(
    (await db.query("select body, edited_at, story_id from public.direct_messages where id=$1", [previous]))
      .rows,
  ).toEqual([{ body: "Before update", edited_at: null, story_id: null }]);
  await db.query(
    "insert into app_private.stories(id,institution_id,author_id,kind,body,palette,soundtrack) values($1,$2,$3,'STORY','Exams finished','mint','dawn')",
    [story, campus, peer],
  );
  const reply = { id, body: "Great", storyId: story };
  await api(sender, route, reply, 201);
  await api(sender, route, reply);
  await api(peer, route + "/" + id, { body: "Unauthorized" }, 403, "PATCH");
  await api(sender, route + "/" + id, { body: "Congrats" }, 200, "PATCH");
  expect(
    (
      await db.query(
        "select body, edited_at is not null as edited, story_id from public.direct_messages where id=$1",
        [id],
      )
    ).rows,
  ).toEqual([{ body: "Congrats", edited: true, story_id: story }]);
  await db.query("update public.direct_messages set created_at=now()-interval '5 minutes' where id=$1", [
    id,
  ]);
  await api(sender, route + "/" + id, { body: "Too late" }, 409, "PATCH");
  await db.query("delete from app_private.stories where id=$1", [story]);
  expect(
    (await db.query("select body, story_id from public.direct_messages where id=$1", [id])).rows,
  ).toEqual([{ body: "Congrats", story_id: null }]);
  await api(sender, route, { ...reply, id: uuid() }, 409);
});

test("Admin V2 reply retries enqueue one private push and open a two-way ticket only for the owner", async () => {
  const ticket = await api(
    sender,
    "/account/support",
    { category: "ACCOUNT", subject: "Test ticket", body: "Help with my settings", clientRequestId: uuid() },
    201,
  );
  const request = uuid();
  for (let i = 0; i < 2; i++) {
    await db.query(
      "select * from app_private.support_post_message($1,$2,'STAFF','Private reply',$3,null)",
      [ticket.id, peer, request],
    );
  }
  expect(
    (
      await db.query(`select o.user_id,o.body,n.path from app_private.notification_outbox o
     join public.in_app_notifications n using(dedupe_key)
     where o.channel='PUSH' and o.dedupe_key like 'support-reply:%'`)
    ).rows,
  ).toEqual([
    { user_id: sender, body: "Open your ticket to read the reply.", path: "/support?request=" + ticket.id },
  ]);
  const path = "/account/support/" + ticket.id;
  await api(people[2]!, path, undefined, 404);
  await api(sender, path + "/messages", { clientRequestId: uuid(), body: "Thanks" }, 201);
  expect((await api(sender, path)).request.messages).toMatchObject([
    { author: "you", body: "Help with my settings" },
    { author: "support", body: "Private reply" },
    { author: "you", body: "Thanks" },
  ]);
});

test("combined grades do not replace legacy term 3 or overlap with either regular semester", async () => {
  const submit = (semester: number, status: number) =>
    api(
      sender,
      "/student/gpa",
      {
        sessionLabel: "2028/2029",
        semester,
        levelCode: "300",
        results: [
          { courseCode: "MEE302", courseTitle: "Mechanics", units: 3, grade: "A", gradePoint: 5 },
          { courseCode: "CPE311", courseTitle: "Logic", units: 1, grade: "C", gradePoint: 3 },
        ],
      },
      status,
    );
  expect(await submit(0, 200)).toEqual({ gpa: 4.5, earnedUnits: 4 });
  await submit(1, 409);
  await submit(2, 409);
  expect(
    (await db.query("select semester from public.gpa_terms where user_id=$1 order by semester", [sender]))
      .rows,
  ).toEqual([{ semester: 0 }, { semester: 3 }]);
});

const sessions = new Map(people.map((person) => [person, uuid()]));
function voice(user: string, threadId: string, op: string, roomId?: string) {
  return api(user, "/voice/action", {
    kind: threadId === thread ? "direct" : "group",
    threadId,
    session: sessions.get(user),
    op,
    roomId,
    requestId: uuid(),
  });
}

test("an unanswered DM creates a single missed-call entry and honors subsequent blocks", async () => {
  const { room } = await voice(sender, thread, "start");
  expect(room.status).toBe("calling");
  expect((await api(peer, "/voice/incoming")).incoming).toEqual({ threadId: thread, id: room.id });
  expect((await voice(peer, thread, "ring", room.id)).room.status).toBe("ringing");
  await db.query("update app_private.voice_rooms set created_at=now()-interval '1 minute' where id=$1", [
    room.id,
  ]);
  await db.exec("select app_private.voice_sweep(); select app_private.voice_sweep()");
  expect((await api(peer, "/voice/history/direct/" + thread)).calls).toMatchObject([
    { id: room.id, result: "missed", outgoing: false },
  ]);
  expect(
    (await db.query("select id,body,story_id,edited_at from public.direct_messages where id=$1", [room.id]))
      .rows,
  ).toEqual([{ id: room.id, body: "Missed voice call", story_id: null, edited_at: null }]);
  const path = "/messages/threads/" + thread;
  const row = path + "/messages/" + room.id;
  expect((await api(peer, path)).messages).toContainEqual(
    expect.objectContaining({ id: room.id, missed_call_id: room.id }),
  );
  await api(sender, row, { body: "Change history" }, 403, "PATCH");
  await api(sender, row, undefined, 403, "DELETE");
  const plain = uuid();
  await api(sender, path + "/messages", { id: plain, body: "Missed voice call" }, 201);
  await api(sender, path + "/messages/" + plain, { body: "My own message" }, 200, "PATCH");
  await db.query("insert into public.user_blocks(blocker_id,blocked_id) values($1,$2)", [peer, sender]);
  expect(await voice(sender, thread, "start")).toEqual({ error: "unavailable" });
  await db.query("delete from public.user_blocks where blocker_id=$1", [peer]);
});

test("the legacy group sends one invite per eligible member and remains active when its starter leaves", async () => {
  await db.query(
    `insert into public.student_groups(id,institution_id,owner_user_id,kind,name,request_id)
    values($1,$2,$3,'STUDY_GROUP','Engineering study',gen_random_uuid())`,
    [group, campus, sender],
  );
  for (const person of people.slice(0, 7)) {
    await db.query(
      "insert into public.student_group_members(group_id,institution_id,user_id,notifications_enabled) values($1,$2,$3,$4)",
      [group, campus, person, person !== people[6]],
    );
  }
  const { room } = await voice(sender, group, "start");
  expect(room.status).toBe("active");
  expect(await voice(people[7]!, group, "start")).toEqual({ error: "unavailable" });
  for (const person of people.slice(1, 6))
    expect((await voice(person, group, "start")).room.id).toBe(room.id);
  expect((await voice(peer, group, "peek")).room.full).toBe(true);
  expect(await voice(people[6]!, group, "start")).toEqual({ error: "full" });
  expect(await voice(sender, group, "leave", room.id)).toEqual({ result: "left" });
  expect((await voice(people[6]!, group, "start")).room.id).toBe(room.id);
  await db.query("delete from public.student_group_members where group_id=$1 and user_id=$2", [
    group,
    peer,
  ]);
  expect(await voice(peer, group, "pass", room.id)).toEqual({ error: "unavailable" });
  for (const person of people.slice(2, 7)) await voice(person, group, "leave", room.id);
  await db.query("update app_private.voice_rooms set empty_until=now()-interval '1 second' where id=$1", [
    room.id,
  ]);
  expect(await voice(sender, group, "peek")).toEqual({ available: true });
  expect(
    (
      await db.query(
        `select o.user_id from app_private.notification_outbox o
    join public.in_app_notifications n using(dedupe_key) where o.channel='PUSH' and o.dedupe_key like $1`,
        ["voice-group:" + room.id + ":%"],
      )
    ).rows
      .map((row) => row.user_id)
      .sort(),
  ).toEqual(people.slice(1, 6).sort());
});

test.each([true, false])(
  "group edits and discussion reactions respect ownership and comment deletion (legacy=%s)",
  async (legacy) => {
    const id = uuid(),
      post = uuid();
    if (legacy) {
      await db.query(
        `insert into public.student_groups(id,institution_id,owner_user_id,kind,name,request_id)
      values($1,$2,$3,'COMMUNITY','Engineering updates',gen_random_uuid())`,
        [id, campus, sender],
      );
      await db.query(
        `insert into public.student_group_members(group_id,institution_id,user_id,role)
      values($1,$2,$3,'ADMIN'),($1,$2,$4,'MEMBER')`,
        [id, campus, sender, peer],
      );
      await db.query(
        `insert into public.student_group_posts(id,group_id,institution_id,author_user_id,request_id,title,body)
      values($1,$2,$3,$4,gen_random_uuid(),'Reminder','Reminder')`,
        [post, id, campus, sender],
      );
    } else {
      await db.query(
        `insert into app_private.circles(id,institution_id,owner,kind,request_id,name,description,private,manual)
      values($1,$2,$3,'info',gen_random_uuid(),'Engineering updates','Course',false,false)`,
        [id, campus, sender],
      );
      await db.query(
        `insert into app_private.circle_members(circle_id,user_id,state)
      values($1,$2,'joined'),($1,$3,'joined')`,
        [id, sender, peer],
      );
      await db.query(
        `insert into app_private.circle_messages(id,circle_id,author,request_id,body)
      values($1,$2,$3,gen_random_uuid(),'Reminder')`,
        [post, id, sender],
      );
    }
    const route = (legacy ? "/groups/" : "/circles/") + id + "/posts/" + post;
    await api(sender, route, { body: "Class at nine" }, 200, "PATCH");
    await api(peer, route, { body: "Unauthorized" }, 409, "PATCH");
    await api(peer, route + "/reaction", { emoji: "👍" });
    expect(
      (
        await db.query(
          "select reaction_at is not null as changed from app_private.group_interactions where post_id=$1",
          [post],
        )
      ).rows,
    ).toEqual([{ changed: true }]);
    const discussion = route + "/discussion";
    const comment = await api(peer, discussion, { body: "Which room?", requestId: uuid() }, 201);
    const line = discussion + "/" + comment.id;
    await api(peer, line, { body: "Which building?" }, 200, "PATCH");
    await api(sender, line + "/reaction", { emoji: "👍" }, 200, "PUT");
    await api(sender, line + "/reaction", { emoji: "❤️" }, 200, "PUT");
    expect((await api(sender, discussion)).comments).toMatchObject([
      { body: "Which building?", my_reaction: "❤️", reactions: { "❤️": 1 } },
    ]);
    await api(peer, line, undefined, 200, "DELETE");
    expect(
      (await db.query("select 1 from app_private.discussion_reactions where comment_id=$1", [comment.id]))
        .rows,
    ).toHaveLength(0);
  },
);
