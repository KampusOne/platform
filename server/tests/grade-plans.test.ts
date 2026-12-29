import { readFileSync } from "node:fs";
import { Hono, type Context, type Next } from "hono";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, afterAll, it, expect, vi } from "vitest";
import { AppError } from "../src/lib/errors";
import { learningRoutes } from "../src/routes/learning";
import { createTestDatabase, testDatabaseAdapter, testSqlClient } from "./helpers/database";
let db: PGlite;
let previousRead: unknown, previousWrite: number;
const first = crypto.randomUUID(),
  second = crypto.randomUUID(),
  campus = crypto.randomUUID(),
  other = crypto.randomUUID();
const migration = readFileSync(
  new URL("../../database/neon/migrations/20261217224007_grade_plans.sql", import.meta.url),
  "utf8",
);
vi.mock("../src/lib/database", () => ({
  database: () => testDatabaseAdapter(db),
  sqlClient: () => testSqlClient(db),
  firstRow: (r: { rows: unknown[] }) => r.rows[0],
}));
vi.mock("../src/middleware/auth", () => ({
  requireAuth: async (_c: Context, n: Next) => n(),
  currentUser: (c: Context) => ({ id: c.req.header("actor"), universityId: c.req.header("campus") }),
}));
const app = new Hono().route("/learning", learningRoutes);
app.onError((err, c) => c.json({ message: err.message }, err instanceof AppError ? err.status : 500));
const send = (body?: unknown, id = first, university = campus, path = "grade-plans") =>
  app.request("/learning/" + path, {
    method: body ? "PUT" : "GET",
    headers: { actor: id, campus: university, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const course = { course_code: "CPE 201", title: "Systems", units: 3, grade: "B", gradePoint: 0 };
const plan = { sessionLabel: "2026/2027", semester: 1, levelCode: "200", courses: [course] };
beforeAll(async () => {
  db = await createTestDatabase();
  for (const id of [campus, other])
    await db.query("insert into public.universities(id,name,slug,updated_at) values($1,$2,$2,now())", [
      id,
      "campus-" + id,
    ]);
  for (const id of [first, second])
    await db.query(
      "insert into public.users(id,email,password_hash,updated_at) values($1,$2,'test-only',now())",
      [id, id + "@example.invalid"],
    );
  await db.query(
    "insert into public.institution_config(institution_id,grading_source_status,grading_scale) values($1,'VERIFIED',$2::jsonb) on conflict(institution_id) do update set grading_source_status='VERIFIED',grading_scale=excluded.grading_scale",
    [campus, JSON.stringify({ A: 5, B: 4, F: 0 })],
  );
  await db.query(
    "insert into public.course_drafts(user_id,institution_id,course_code,title) values($1,$2,'LEG 111','Old course')",
    [first, campus],
  );
  previousRead = await (await send()).json();
  previousWrite = (await send(plan)).status;
  await db.exec(migration);
  await db.exec(migration);
}, 60000);
beforeEach(async () => {
  await db.exec("truncate app_private.student_grade_plans");
});
afterAll(async () => db?.close());

it("keeps the legacy list intact across rollout and migration replay", async () => {
  expect(previousRead).toEqual({ plans: null });
  expect(previousWrite).toBe(503);
  expect(await (await send()).json()).toEqual({ plans: [] });
  const old = await (await send(undefined, first, campus, "courses")).json();
  expect(old.courses[0].title).toBe("Old course");
  expect((await (await send(undefined, first, other, "courses")).json()).courses).toHaveLength(0);
});
it("persists each semester, permits retakes across terms, and applies the school scale", async () => {
  const saved = await send(plan);
  expect(saved.status).toBe(200);
  const secondTerm = await send({ ...plan, semester: 2 });
  expect(secondTerm.status).toBe(200);
  const { plans } = await (await send()).json();
  expect(plans.map((p: { semester: number }) => p.semester)).toEqual([2, 1]);
  expect(plans[0].courses[0].gradePoint).toBe(4);
  expect((await db.query("select course_code from public.course_drafts")).rows).toEqual([
    { course_code: "LEG 111" },
  ]);
});
it("rejects ambiguous, duplicate and invalid rows and body-supplied owners", async () => {
  for (const course_code of ["MEE211 / GET211", "CPE201"]) {
    expect((await send({ ...plan, courses: [course, { ...course, course_code }] })).status).toBe(400);
  }
  expect((await send({ ...plan, courses: [{ ...course, grade: "Z" }] })).status).toBe(400);
  expect((await send({ ...plan, user_id: second })).status).toBe(400);
});
it("isolates account and institution, rejects stale writes and prevents rename collisions", async () => {
  await send(plan);
  await send({ ...plan, semester: 2 });
  const { plans } = await (await send()).json();
  const active = plans[0];
  for (const [id, university] of [
    [second, campus],
    [first, other],
  ]) {
    expect(await (await send(undefined, id, university)).json()).toEqual({ plans: [] });
    expect((await send({ ...active, courses: [] }, id, university)).status).toBe(409);
  }
  expect((await send({ ...active, semester: 1 })).status).toBe(409);
  expect((await send({ ...active, courses: [] })).status).toBe(200);
  expect((await send(active)).status).toBe(409);
  expect((await send(plan)).status).toBe(409);
  const updated = await (await send()).json();
  expect(updated.plans[0].courses).toHaveLength(0);
  expect(updated.plans[1].courses[0].title).toBe("Systems");
});

vi.mock("../src/lib/student-ai-policy", () => ({
  studentExperienceReady: async () => true,
  studentAIPolicy: async () => ({ pro: false, global: 100, chat: 6, unlimited: false }),
}));
vi.mock("../src/lib/ai-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/ai-provider")>()),
  generateAI: vi.fn(),
}));

it("uses a single private vision request and keeps the result editable without writing grades or chat", async () => {
  const { generateAI } = await import("../src/lib/ai-provider");
  const input = { requestId: crypto.randomUUID(), image: "/9j/" + "A".repeat(200), row: 64, consent: true };
  const scan = (body: unknown) =>
    app.request(
      "/learning/grade-plans/scan",
      {
        method: "POST",
        headers: { actor: first, campus, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      { AI_ASSISTANT_ENABLED: "true", HF_TOKEN: "mock", HF_VISION_MODEL: "mock" },
    );
  const response = (row: number) => ({
    provider: "huggingface" as const,
    text: `COURSE | CPE 211 | CPE 213 | CPE 215\nUNITS | 3 | 2 | 3\n${row} | B | A | -`,
  });
  vi.mocked(generateAI).mockResolvedValueOnce(response(64)).mockResolvedValueOnce(response(65));
  expect((await scan({ ...input, consent: false })).status).toBe(400);
  expect((await scan({ ...input, userId: second })).status).toBe(400);
  const firstScan = await scan(input);
  const body = await firstScan.json();
  expect(firstScan.status, JSON.stringify(body)).toBe(200);
  expect(firstScan.headers.get("cache-control")).toContain("no-store");
  expect(body).toMatchObject({
    row: 64,
    courses: [
      { course_code: "CPE 211", title: "CPE 211", units: 3, grade: "B" },
      { course_code: "CPE 213", title: "CPE 213", units: 2, grade: "A" },
      { course_code: "CPE 215", title: "CPE 215", units: 3, grade: null },
    ],
    averages: { total: { units: 5, points: 22, average: 4.4 }, missing: [{ code: "CPE 215", needs: "grade" }] },
  });
  expect((await scan(input)).status).toBe(409);
  expect(generateAI).toHaveBeenCalledTimes(1);
  expect(vi.mocked(generateAI).mock.calls[0]?.[1]).toMatchObject({
    history: [],
    media: { mimeType: "image/jpeg", data: input.image },
  });
  expect((await scan({ ...input, requestId: crypto.randomUUID() })).status).toBe(400);
  expect(
    (
      await db.query("select status,result from app_private.ai_requests where user_id=$1 order by status", [
        first,
      ])
    ).rows,
  ).toEqual([
    { status: "COMPLETED", result: { resultScan: true } },
    { status: "FAILED", result: { resultScan: true } },
  ]);
  expect((await db.query("select * from app_private.student_grade_plans")).rows).toHaveLength(0);
});
it("reads the text of a PDF by rule, without a model, a quota or anything saved", async () => {
  const { generateAI } = await import("../src/lib/ai-provider");
  vi.mocked(generateAI).mockClear();
  const read = (body: unknown) => app.request("/learning/grade-plans/read", { method: "POST", headers: { actor: first, campus, "Content-Type": "application/json" }, body: JSON.stringify(body) }, {});
  const answer = await read({ text: "2023/2024 FIRST SEMESTER\nMTH 110 | ALGEBRA | 3 | B\nPHY 111 | MECHANICS | 3 | A\nSECOND SEMESTER\nCHM 122 | CHEMISTRY | 2 | F" });
  const body = await answer.json() as { terms: unknown[]; averages: { terms: { average: number }[] } };
  expect(answer.status, JSON.stringify(body)).toBe(200);
  expect(body.terms).toHaveLength(2);
  expect(body.averages.terms.map((term) => term.average)).toEqual([4.5, 0]);
  expect(generateAI).not.toHaveBeenCalled();
  expect((await read({ text: "There is nothing about any course on this page." })).status).toBe(400);
});
