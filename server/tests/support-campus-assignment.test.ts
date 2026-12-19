import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createTestDatabase, testDatabaseAdapter, testSqlClient } from "./helpers/database";
import { app } from "../src/app";
import { createSession } from "../src/services/sessions";
import type { Bindings } from "../src/types";

let db: PGlite;
vi.mock("../src/lib/database", () => ({
  database: () => testDatabaseAdapter(db),
  sqlClient: () => testSqlClient(db),
  firstRow: (r: { rows: unknown[] }) => r.rows[0],
}));

const migration = readFileSync(new URL("../../database/neon/migrations/20261218120000_admin_v2_calendar_support_milestones.sql", import.meta.url), "utf8");
const env: Bindings = {
  ENVIRONMENT: "local",
  ALLOWED_ORIGINS: "https://portal.example.invalid",
  MINIMUM_APP_VERSION: "1",
  MAINTENANCE_MODE: "false",
  ACADEMIC_CORE_ENABLED: "true",
  SOCIAL_FEED_ENABLED: "true",
  MARKETPLACE_ENABLED: "false",
  PAYMENTS_ENABLED: "false",
  AI_ASSISTANT_ENABLED: "false",
  UNIFIED_SCHEMA_READY: "true",
  PHASE_2_SCHEMA_READY: "true",
  JWT_SECRET: "test-only-support-jwt-secret-1234567890123456",
};

// Two campuses. Every account is synthetic.
const uniben = crypto.randomUUID(), unilag = crypto.randomUUID();
const people = {
  studentUniben: { id: crypto.randomUUID(), campus: uniben },
  studentUnilag: { id: crypto.randomUUID(), campus: unilag },
  globalAdmin: { id: crypto.randomUUID(), campus: uniben },
  supportUniben: { id: crypto.randomUUID(), campus: uniben },
  supportUnilag: { id: crypto.randomUUID(), campus: unilag },
  viewerUniben: { id: crypto.randomUUID(), campus: uniben },
  legacySupportUniben: { id: crypto.randomUUID(), campus: uniben },
};
type Person = keyof typeof people;
const tokens = new Map<Person, string>();
const email = (who: Person) => `${who.toLowerCase()}@example.invalid`;

async function call(who: Person, path: string, method = "GET", body?: unknown) {
  return app.request("https://api.example.invalid/v1" + path, {
    method,
    headers: { Authorization: "Bearer " + tokens.get(who), "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, env);
}
async function ok<T>(response: Response, status = 200): Promise<T> {
  const data = await response.json();
  expect({ status: response.status, ...(response.status === status ? {} : { data }) }).toEqual({ status });
  return data as T;
}

/**
 * The parser shipped in the current APK (mobile/src/lib/support-requests.ts at main@ca74122),
 * copied so this test keeps checking what older installs actually read.
 */
function apk044SupportRequests(payload: unknown) {
  if (!payload || typeof payload !== "object" || !("requests" in payload) || !Array.isArray((payload as { requests: unknown }).requests)) return [];
  return ((payload as { requests: unknown[] }).requests).flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const row = value as Record<string, unknown>;
    if (typeof row.id !== "string" || !row.id || typeof row.subject !== "string") return [];
    return [{ id: row.id, subject: row.subject, status: typeof row.status === "string" ? row.status : "OPEN", reply: typeof row.reply === "string" && row.reply.trim() ? row.reply : null }];
  });
}
// What the APK's Help & Support list shows under each ticket.
const apk044Detail = (r: { reply: string | null; status: string }) => r.reply ?? r.status.replaceAll("_", " ").toLowerCase();

beforeAll(async () => {
  db = await createTestDatabase();
  await db.exec(migration);
  for (const [i, id] of [uniben, unilag].entries())
    await db.query("insert into public.universities(id,name,slug,updated_at) values($1,$2,$3,now())", [id, i ? "Rehearsal Lagos" : "Rehearsal Benin", `support-campus-${i}`]);
  for (const [who, person] of Object.entries(people) as [Person, { id: string; campus: string }][]) {
    await db.query("insert into public.users(id,email,password_hash,email_verified_at,updated_at) values($1,$2,'test-only',now(),now())", [person.id, email(who)]);
    await db.query("insert into public.profiles(id,user_id,display_name,username,university_id,updated_at) values(gen_random_uuid(),$1,$2,$3,$4,now())", [person.id, who, who.toLowerCase(), person.campus]);
    tokens.set(who, (await createSession(env, { id: person.id, email: email(who), roles: ["STUDENT"], operatorRoles: [], universityId: person.campus })).accessToken);
  }
  await db.query("insert into public.operator_roles(user_id,role) values($1,'PLATFORM_ADMIN')", [people.globalAdmin.id]);
  await db.query("insert into public.operator_roles(user_id,role,university_id) values($1,'SUPPORT',$2)", [people.legacySupportUniben.id, uniben]);
  const grant = "insert into app_private.staff_access(user_id,permissions,university_ids,all_universities,updated_by) values($1,$2,$3,false,$4)";
  await db.query(grant, [people.supportUniben.id, ["support.view", "support.manage"], [uniben], people.globalAdmin.id]);
  await db.query(grant, [people.supportUnilag.id, ["support.view", "support.manage"], [unilag], people.globalAdmin.id]);
  await db.query(grant, [people.viewerUniben.id, ["support.view"], [uniben], people.globalAdmin.id]);
}, 120000);
afterAll(async () => { await db?.close(); });

describe("support assignment is limited to staff with support access to the ticket's campus", () => {
  let benTicket = "", lagTicket = "";

  it("lets the current APK open a ticket without a request ID", async () => {
    // Exactly the body the shipped Help & Support screen sends.
    const created = await ok<{ id: string; status: string }>(await call("studentUniben", "/account/support", "POST", { category: "PAYMENT", subject: "Paid but no ticket", body: "I paid for the event but no ticket arrived." }), 201);
    expect(created.status).toBe("OPEN");
    benTicket = created.id;
    lagTicket = (await ok<{ id: string }>(await call("studentUnilag", "/account/support", "POST", { category: "ACCOUNT", subject: "Cannot sign in", body: "My password reset email never came." }), 201)).id;
    const list = apk044SupportRequests(await ok(await call("studentUniben", "/account/support")));
    expect(list).toEqual([{ id: benTicket, subject: "Paid but no ticket", status: "OPEN", reply: null }]);
  });

  it("offers only that campus's support staff in the picker", async () => {
    const ben = await ok<{ assignees: { id: string }[] }>(await call("supportUniben", `/manage/support/${benTicket}`));
    expect(ben.assignees.map((a) => a.id).sort()).toEqual([people.globalAdmin.id, people.supportUniben.id, people.legacySupportUniben.id].sort());
    const lag = await ok<{ assignees: { id: string }[] }>(await call("supportUnilag", `/manage/support/${lagTicket}`));
    expect(lag.assignees.map((a) => a.id).sort()).toEqual([people.globalAdmin.id, people.supportUnilag.id].sort());
  });

  it("keeps other campuses' staff out of the ticket entirely", async () => {
    expect((await call("supportUnilag", `/manage/support/${benTicket}`)).status).toBe(403);
    expect((await call("supportUniben", `/manage/support/${lagTicket}`)).status).toBe(403);
    expect((await call("supportUnilag", `/manage/support/${benTicket}/assign`, "POST", { assignee: "me" })).status).toBe(403);
  });

  it("refuses an assignee without support access to the ticket's campus", async () => {
    for (const outsider of [people.supportUnilag.id, people.viewerUniben.id, people.studentUniben.id]) {
      const refused = await call("supportUniben", `/manage/support/${benTicket}/assign`, "POST", { assignee: outsider });
      expect(refused.status, outsider).toBe(400);
    }
    const ticket = await db.query<{ assigned_to: string | null }>("select assigned_to from public.support_requests where id=$1", [benTicket]);
    expect(ticket.rows[0]?.assigned_to).toBeNull();
    // The database enforces the same rule if the Worker check is ever bypassed.
    await expect(db.query("select * from app_private.support_assign($1,$2,$3,false)", [benTicket, people.supportUniben.id, people.supportUnilag.id])).rejects.toThrow(/SUPPORT_ASSIGNEE_NOT_ELIGIBLE/);
  });

  it("assigns to eligible campus staff, including a legacy campus support role", async () => {
    await ok(await call("supportUniben", `/manage/support/${benTicket}/assign`, "POST", { assignee: people.legacySupportUniben.id }));
    await ok(await call("globalAdmin", `/manage/support/${benTicket}/assign`, "POST", { assignee: "me" }));
    await ok(await call("supportUniben", `/manage/support/${benTicket}/assign`, "POST", { assignee: "me" }));
    const ticket = await db.query<{ assigned_to: string | null }>("select assigned_to from public.support_requests where id=$1", [benTicket]);
    expect(ticket.rows[0]?.assigned_to).toBe(people.supportUniben.id);
  });

  it("delivers a staff reply once to the current APK, in the same ticket", async () => {
    const reply = { body: "We found your payment and issued the ticket.", clientRequestId: crypto.randomUUID() };
    expect((await call("supportUniben", `/manage/support/${benTicket}/messages`, "POST", reply)).status).toBe(201);
    expect((await call("supportUniben", `/manage/support/${benTicket}/messages`, "POST", reply)).status).toBe(200); // retry: no duplicate
    const payload = await ok<{ requests: { id: string; messages: { author: string; body: string }[] }[] }>(await call("studentUniben", "/account/support"));
    const [seen] = apk044SupportRequests(payload);
    expect(seen).toEqual({ id: benTicket, subject: "Paid but no ticket", status: "WAITING_ON_STUDENT", reply: reply.body });
    expect(apk044Detail(seen!)).toBe(reply.body);
    // Newer builds read one ordered history for the same ticket.
    expect(payload.requests[0]?.messages.map((m) => [m.author, m.body])).toEqual([["you", "I paid for the event but no ticket arrived."], ["support", reply.body]]);
    const notifications = await db.query("select 1 from public.in_app_notifications where user_id=$1 and dedupe_key like 'support-reply:%'", [people.studentUniben.id]);
    expect(notifications.rows).toHaveLength(1);
  });

  it("keeps the older portal reply form writing into the same history", async () => {
    await ok(await call("supportUniben", `/manage/support/${benTicket}`, "PATCH", { reply: "Following up: did the ticket arrive?", status: "WAITING_ON_STUDENT" }));
    const [seen] = apk044SupportRequests(await ok(await call("studentUniben", "/account/support")));
    expect(seen?.reply).toBe("Following up: did the ticket arrive?");
    const thread = await db.query("select 1 from public.support_request_messages where request_id=$1", [benTicket]);
    expect(thread.rows).toHaveLength(3);
    expect((await db.query("select 1 from public.support_requests where user_id=$1", [people.studentUniben.id])).rows).toHaveLength(1);
  });
});
