import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

const migration = readFileSync(new URL("../../database/neon/migrations/20261218120000_admin_v2_calendar_support_milestones.sql", import.meta.url), "utf8");
const pushMigration = readFileSync(new URL("../../database/neon/migrations/20261219020100_support_reply_push.sql", import.meta.url), "utf8");
const rehearsal = readFileSync(new URL("../../database/verification/20261218-admin-v2-rehearsal.sql", import.meta.url), "utf8");
const published = readFileSync(new URL("../../database/neon/migrations/20261218090000_published_calendar.sql", import.meta.url), "utf8");
const bridge = readFileSync(new URL("../../database/neon/migrations/20261218120100_admin_v2_calendar_bridge.sql", import.meta.url), "utf8");
let db: PGlite;

beforeAll(async () => {
  db = await createTestDatabase();
  if (!(await db.query("select to_regclass('app_private.institution_calendar') as name")).rows[0]?.name) await db.exec(published);
  await db.exec(migration);
  await db.exec(bridge);
  await db.exec(pushMigration);
}, 120000);

describe("admin V2 official calendar and threaded support", () => {
  it("is re-runnable", async () => {
    await expect(db.exec(migration)).resolves.toBeDefined();
    await expect(db.exec(pushMigration)).resolves.toBeDefined();
  });

  // The rehearsal raises on any failed expectation and ends in ROLLBACK. It covers:
  // flagged drafts blocked, stale revisions rejected, two UNIBEN students seeing the
  // same dates while another university sees none, personal calendars untouched,
  // version history and restore, idempotent ticket submission and replies, thread
  // ownership, and human takeover keeping the same ticket ID and history.
  it("passes the synthetic rehearsal", async () => {
    await expect(db.exec(rehearsal)).resolves.toBeDefined();
  });

  it("queues one private deep link for a staff reply, never for student messages or retries", async () => {
    const student = crypto.randomUUID(), staff = crypto.randomUUID();
    for (const id of [student, staff]) {
      await db.query("insert into public.users(id,email,password_hash,updated_at) values($1,$2,'test',now())", [id, id + "@example.invalid"]);
    }
    const ticket = (await db.query<{ id: string }>("select id from app_private.support_open_request($1,null,'ACCOUNT','Support test','Please help me',gen_random_uuid())", [student])).rows[0]!.id;
    const key = crypto.randomUUID();
    for (let i = 0; i < 2; i++) {
      await db.query("select * from app_private.support_post_message($1,$2,'STAFF','Confidential reply',$3,null)", [ticket, staff, key]);
    }
    await db.query("select * from app_private.support_post_message($1,$2,'STUDENT','Thanks',gen_random_uuid(),null)", [ticket, student]);
    const pushes = await db.query("select o.user_id, o.body, n.path from app_private.notification_outbox o join public.in_app_notifications n using(dedupe_key) where o.channel='PUSH' and o.user_id=$1", [student]);
    expect(pushes.rows).toEqual([{ user_id: student, body: "Open your ticket to read the reply.", path: "/support?request=" + ticket }]);
  });

  it("backfills legacy single replies into the conversation", async () => {
    const user = crypto.randomUUID();
    await db.query("insert into public.users(id,email,password_hash,updated_at) values($1,$2,'test',now())", [user, user + "@example.invalid"]);
    const ticket = (await db.query<{ id: string }>("insert into public.support_requests(user_id,category,subject,body,status,reply) values($1,'ACCOUNT','Legacy ticket','I need help with my account','RESOLVED','Fixed it for you') returning id", [user])).rows[0]!.id;
    await db.exec(migration);
    const thread = await db.query<{ author_role: string; body: string }>("select author_role, body from public.support_request_messages where request_id=$1 order by position", [ticket]);
    expect(thread.rows).toEqual([{ author_role: "STUDENT", body: "I need help with my account" }, { author_role: "STAFF", body: "Fixed it for you" }]);
  });
});
