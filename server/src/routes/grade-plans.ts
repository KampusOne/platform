import { editableCourses, photoInput, textInput, unreadable } from "../lib/result-scan";
import { readResultSource, schoolScale } from "../services/read-result";
import { scanSemester } from "../services/scan-semester";
import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { courseCodeIdentity, isSingleCourseCode } from "../lib/course-code";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { input } from "../lib/input";
import { currentUser } from "../middleware/auth";
import type { Bindings, Variables } from "../types";

// Mounted inside the authenticated learning router. Neither the account nor
// the institution can be selected in a request body or query string.
export const gradePlanRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const planSchema = z
  .object({
    sessionLabel: z
      .string()
      .regex(/^20\d{2}\/20\d{2}$/)
      .refine((v) => Number(v.slice(5)) === Number(v.slice(0, 4)) + 1),
    semester: z.number().int().min(1).max(2),
    levelCode: z.string().regex(/^[1-9]00$/),
    revision: z.string().uuid().optional(),
    courses: z
      .array(
        z
          .object({
            course_code: z.string().trim().toUpperCase().min(2).max(24),
            title: z.string().trim().min(2).max(160),
            units: z.number().positive().max(30).nullable(),
            grade: z.string().trim().toUpperCase().min(1).max(3).nullable(),
            gradePoint: z.number().min(0).max(7).nullable().optional(),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();

async function enabled(env: Bindings) {
  const ready = firstRow(
    await database(env).execute<{ ready: boolean }>(
      sql`select to_regclass('app_private.student_grade_plans') is not null as ready`,
    ),
  );
  return ready?.ready === true;
}
const conflict = () =>
  new AppError(
    409,
    "CONFLICT",
    "That semester already exists or has changed on another device. Reopen Grade planner to review it.",
  );

gradePlanRoutes.get("/", async (c) => {
  const user = currentUser(c);
  if (!user.universityId) throw new AppError(409, "CONFLICT", "Choose your university first.");
  if (!(await enabled(c.env))) return c.json({ plans: null });
  const rows = await database(c.env).execute(sql`
 select session_label as "sessionLabel", semester,level_code as "levelCode",courses,revision
 from app_private.student_grade_plans
 where user_id=${user.id}::uuid and institution_id=${user.universityId}::uuid
 order by updated_at desc,session_label desc,semester desc`);
  return c.json({ plans: rows.rows });
});

gradePlanRoutes.put("/", async (c) => {
  const user = currentUser(c);
  if (!user.universityId) throw new AppError(409, "CONFLICT", "Choose your university first.");
  const plan = await input(c, planSchema);
  const codes = plan.courses.map((row) => courseCodeIdentity(row.course_code));
  if (
    codes.length !== new Set(codes).size ||
    plan.courses.some((row) => !isSingleCourseCode(row.course_code))
  )
    throw new AppError(400, "BAD_REQUEST", "Enter each course code once, on its own row.");
  if (!(await enabled(c.env)))
    throw new AppError(
      503,
      "PROVIDER_UNAVAILABLE",
      "Semester saving is temporarily unavailable. Try again later.",
    );
  const db = database(c.env);
  const scale = firstRow(
    await db.execute<{ grading_scale: Record<string, number> }>(sql`
 select grading_scale from public.institution_config
 where institution_id=${user.universityId}::uuid and grading_source_status='VERIFIED'`),
  )?.grading_scale;
  for (const course of plan.courses) {
    if (!course.grade) course.gradePoint = null;
    else if (scale) {
      const point = scale[course.grade];
      if (typeof point !== "number" || !Number.isFinite(point) || point < 0 || point > 7)
        throw new AppError(400, "BAD_REQUEST", "Choose a grade from your school’s scale.");
      course.gradePoint = point;
    }
  }
  // A single statement checks the existing revision before touching a plan.
  // Missing or stale revisions cannot clobber another device's newer work.
  const courses = JSON.stringify(plan.courses);
  try {
    const row = firstRow(
      await db.execute<{ revision: string }>(
        plan.revision
          ? sql`
   update app_private.student_grade_plans
   set session_label=${plan.sessionLabel},semester=${plan.semester},level_code=${plan.levelCode},
       courses=${courses}::jsonb,revision=gen_random_uuid(),updated_at=now()
   where user_id=${user.id}::uuid and institution_id=${user.universityId}::uuid and revision=${plan.revision}::uuid
   returning revision`
          : sql`
   insert into app_private.student_grade_plans(user_id,institution_id,session_label,semester,level_code,courses)
   values(${user.id}::uuid,${user.universityId}::uuid,${plan.sessionLabel},${plan.semester},${plan.levelCode},${courses}::jsonb)
   on conflict do nothing returning revision`,
      ),
    );
    if (!row) throw conflict();
    return c.json({ revision: row.revision });
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    if (e.code === "23505" || e.cause?.code === "23505") throw conflict();
    throw error;
  }
});

gradePlanRoutes.post("/scan", async (c) => {
  const user = currentUser(c);
  if (!user.universityId) throw new AppError(409, "CONFLICT", "Choose your university first.");
  const { image, row, requestId } = await input(c, photoInput);
  return c.json(await scanSemester(c.env, user, image, row, requestId), 200, {
    "Cache-Control": "private, no-store",
  });
});
// The text of a PDF is read by our own rules, so it costs nothing and is never stored.
gradePlanRoutes.post("/read", async (c) => {
  const user = currentUser(c);
  if (!user.universityId) throw new AppError(409, "CONFLICT", "Choose your university first.");
  const { text, row } = await input(c, textInput);
  const read = readResultSource(text, await schoolScale(c.env, user.universityId), row);
  if (!read) throw unreadable(row);
  if (read.sheet.classList) throw new AppError(400, "BAD_REQUEST", "This is a class list. Enter your printed serial number.");
  return c.json({ row, courses: editableCourses(read.sheet).slice(0, 40), terms: read.sheet.terms, averages: read.averages }, 200, { "Cache-Control": "private, no-store" });
});
