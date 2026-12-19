import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, it, expect, vi } from "vitest";
import { AppError } from "../lib/errors";
const stub = vi.hoisted(() => ({
  execute: vi.fn(),
  mail: vi.fn(),
  user: {
    id: "11111111-1111-4111-8111-111111111111",
    universityId: "22222222-2222-4222-8222-222222222222",
    email: "fixture@example.test",
  },
}));
vi.mock("../middleware/auth", () => ({
  requireAuth: async (_c, next) => next(),
  currentUser: () => stub.user,
}));
vi.mock("../lib/email", () => ({ requireEmailProvider: vi.fn(), sendMail: stub.mail }));
vi.mock("../lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("../lib/database", () => ({
  database: () => ({ execute: stub.execute }),
  firstRow: (r) => r.rows[0],
  sqlClient: vi.fn(),
}));
import { studentRoutes } from "./student";
import { accountRoutes } from "./account";
const db = new PGlite(),
  dialect = new PgDialect();
const app = new Hono();
app.route("/student", studentRoutes);
app.route("/account", accountRoutes);
app.onError((err, c) => {
  if (!(err instanceof AppError)) console.error(err);
  return c.json({ error: err.message }, err instanceof AppError ? err.status : 500);
});
const universityId = stub.user.universityId,
  facultyId = "33333333-3333-4333-8333-333333333333",
  departmentId = "44444444-4444-4444-8444-444444444444";
const setup = {
  firstName: "Ada",
  lastName: "Ojo",
  username: "ada",
  universityId,
  facultyId,
  departmentId,
  courseId: null,
  currentLevel: "200",
  admissionYear: 2024,
  graduationYear: 2029,
  avatarId: 18,
};
const send = (path, body, method = "PATCH") =>
  app.request(
    path,
    { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } },
    { OTP_PEPPER: "not-a-real-secret-for-tests-only" },
  );
beforeAll(async () => {
  await db.exec(`create schema app_private;
    create table users(id uuid primary key,email text,email_verified_at timestamptz,deleted_at timestamptz);
    create table profiles(id uuid default gen_random_uuid(), user_id uuid primary key,first_name text,last_name text,username text,display_name text,profile_image_url text,biography text,university_id uuid,faculty_id uuid,department_id uuid,course_id uuid,current_level text,admission_year int,graduation_year int,matriculation_number text,provisional_academic_submission_id uuid,settings jsonb,onboarding_completed_at timestamptz,onboarding_step text,updated_at timestamptz,deleted_at timestamptz);
    create table universities(id uuid primary key,deleted_at timestamptz);
    create table faculties(id uuid primary key,university_id uuid,deleted_at timestamptz);
    create table departments(id uuid primary key,faculty_id uuid,deleted_at timestamptz);
    create table courses(id uuid primary key,department_id uuid,deleted_at timestamptz);
    insert into users values ('${stub.user.id}','${stub.user.email}',now());
    insert into universities values ('${universityId}');
    insert into faculties values ('${facultyId}','${universityId}');
    insert into departments values ('${departmentId}','${facultyId}');`);
  await db.exec(
    readFileSync(
      new URL(
        "../../../database/neon/migrations/20261218090005_student_profile_changes.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  stub.execute.mockImplementation((query) => {
    const q = dialect.sqlToQuery(query);
    return db.query(q.sql, q.params);
  });
});
beforeEach(async () => {
  stub.mail.mockReset();
  await db.exec(
    `truncate profiles,app_private.profile_change_codes;insert into profiles(user_id) values ('${stub.user.id}')`,
  );
});
afterAll(() => db.close());
const setupAge = (age, extra = {}) =>
  send("/student/me/onboarding", {
    ...setup,
    birthDate: new Date().getUTCFullYear() - age + "-01-01",
    ...extra,
  });
const profile = async () => (await db.query("select * from profiles")).rows[0];
const code = async (purpose) => {
  expect((await send("/account/profile-code", { purpose }, "POST")).status).toBe(200);
  expect(stub.mail.mock.calls.at(-1)[1].to).toBe(stub.user.email);
  return stub.mail.mock.calls.at(-1)[1].code;
};
it("blocks under 16, requires consent at 16–17, lets students skip matric and prevents a second setup bypass", async () => {
  expect((await setupAge(15, { parentalConsent: true })).status).toBe(403);
  expect((await setupAge(16)).status).toBe(403);
  expect((await setupAge(17, { parentalConsent: true })).status).toBe(200);
  expect(await profile()).toMatchObject({
    matriculation_number: null,
    profile_image_url: "k1:avatar:18",
    settings: { parentalConsentAt: expect.any(String) },
  });
  expect((await setupAge(18, { username: "newname" })).status).toBe(409);
  expect((await profile()).username).toBe("ada");
});
it("binds academic updates to the account email, purpose and a single live challenge", async () => {
  expect((await setupAge(18)).status).toBe(200);
  const verificationCode = await code("ACADEMIC");
  expect((await send("/account/profile-code", { purpose: "ACADEMIC" }, "POST")).status).toBe(429);
  expect(stub.mail).toHaveBeenCalledTimes(1);
  expect(
    (
      await send("/account/profile", {
        firstName: "New",
        lastName: "Ojo",
        username: "ada",
        biography: "",
        verificationCode,
      })
    ).status,
  ).toBe(400);
  const data = { matriculationNumber: "A1234", verificationCode };
  expect((await send("/account/academic-profile", data)).status).toBe(200);
  expect((await send("/account/academic-profile", { ...data, matriculationNumber: "B5678" })).status).toBe(
    400,
  );
  expect((await profile()).matriculation_number).toBe("A1234");
});
it("allows ordinary bio and avatar updates while protecting identity edits and invalid avatar IDs", async () => {
  await setupAge(22);
  const data = { firstName: "Ada", lastName: "Ojo", username: "ada", biography: "Here to learn" };
  expect((await send("/account/profile", data)).status).toBe(200);
  expect((await send("/account/avatar", { avatarId: 32 }, "PUT")).status).toBe(400);
  expect((await send("/account/avatar", { avatarId: 31 }, "PUT")).status).toBe(200);
  expect(await profile()).toMatchObject({ profile_image_url: "k1:avatar:31" });
  expect((await send("/account/avatar", { avatarId: 2 }, "PUT")).status).toBe(200);
  expect((await send("/account/profile", { ...data, firstName: "Ama" })).status).toBe(403);
  const verificationCode = await code("IDENTITY");
  expect((await send("/account/profile", { ...data, firstName: "Ama", verificationCode })).status).toBe(200);
  expect(await profile()).toMatchObject({ profile_image_url: "k1:avatar:2", first_name: "Ama" });
});
it("rejects cross-school combinations even with a real code", async () => {
  await setupAge(20);
  const verificationCode = await code("ACADEMIC");
  const school = { universityId: stub.user.id, facultyId, departmentId, courseId: null };
  expect((await send("/account/academic-profile", { school, verificationCode })).status).toBe(400);
  expect((await profile()).university_id).toBe(universityId);
});
