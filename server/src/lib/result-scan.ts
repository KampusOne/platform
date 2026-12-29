import { z } from "@kampusone/contracts";
import type { ResultSheet } from "./academic-result";
import { AppError } from "./errors";

export const photoInput = z
  .object({
    requestId: z.string().uuid(),
    row: z.number().int().min(1).max(999999).nullable(),
    consent: z.literal(true),
    image: z
      .string()
      .min(128)
      .max(2800000)
      .startsWith("/9j/")
      .regex(/^[A-Za-z0-9+/]+={0,2}$/)
      .refine((s) => s.length % 4 === 0),
  })
  .strict();
/** The text of a PDF, or of a page read on the phone. Nothing leaves our own server to read it. */
export const textInput = z.object({ text: z.string().trim().min(20).max(40_000), row: z.number().int().min(1).max(999999).nullable().default(null) }).strict();

export const unreadable = (row: number | null) => new AppError(400, "BAD_REQUEST", row === null
  ? "No courses could be read here. Keep the course codes, units and grades in the picture, or enter your printed serial number for a class list."
  : "Couldn’t find row " + row + ". Keep the row number and the course headings in a sharper picture.");
/** The editable rows of one semester. A person checks them before anything is saved. */
export function editableCourses(sheet: ResultSheet) {
  const rows = new Map<string, { course_code: string; title: string; units: number | null; grade: string | null }>();
  for (const course of sheet.terms.flatMap((term) => term.courses)) {
    // A course without units, such as an audit, changes no average and cannot be saved.
    if (course.units === 0) continue;
    rows.set(course.code, { course_code: course.code, title: course.title.length > 1 ? course.title : course.code, units: course.units, grade: course.grade });
  }
  return [...rows.values()].slice(0, 100);
}
