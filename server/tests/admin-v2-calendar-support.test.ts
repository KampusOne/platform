import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase } from "./helpers/database";

const migration = readFileSync(new URL("../../database/neon/migrations/20261218120000_admin_v2_calendar_support_milestones.sql", import.meta.url), "utf8");
const rehearsal = readFileSync(new URL("../../database/verification/20261218-admin-v2-rehearsal.sql", import.meta.url), "utf8");
let db: PGlite;

beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec(migration);
}, 120000);

describe("admin V2 official calendar and threaded support", () => {
  it("is re-runnable", async () => {
    await expect(db.exec(migration)).resolves.toBeDefined();
  });

  // The rehearsal raises on any failed expectation and ends in ROLLBACK. It covers:
  // flagged drafts blocked, stale revisions rejected, two UNIBEN students seeing the
  // same dates while another university sees none, personal calendars untouched,
  // version history and restore, idempotent ticket submission and replies, thread
  // ownership, and human takeover keeping the same ticket ID and history.
  it("passes the synthetic rehearsal", async () => {
    await expect(db.exec(rehearsal)).resolves.toBeDefined();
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
