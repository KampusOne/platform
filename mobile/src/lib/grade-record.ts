import {
  courseCodeIdentity,
  isSingleCourseCode,
  prepareGradePlannerImport,
  type ImportedGrade,
  type PlannerGrade,
} from "./grade-import";

export type GradingScale = Record<string, number> | null;
export type Course = PlannerGrade & { gradePoint?: number | null };
export type Semester = { sessionLabel: string; semester: number; levelCode: string };
export type Plan = Semester & { courses: Course[]; revision?: string };
export type PlanBook = {
  current: string;
  plans: Plan[];
  history?: boolean;
  previous?: Plan[];
  sessionRevision?: number;
};
export type CourseResponse = { courses: Course[]; gradingScale: GradingScale };
export type Term = {
  id: string;
  session_label: string;
  semester: number;
  level_code: string;
  results: ImportedGrade[];
  earned_units: number | string;
  quality_points?: number | string | null;
  gpa: number | string;
};
export type RecordResponse = { terms: Term[] };
export type GradeTotal = { units: number; points: number; gpa: number | null };
export type CourseSort = "codeAsc" | "codeDesc" | "nameAsc" | "nameDesc";

export const termKey = ({ sessionLabel, semester }: Semester) => sessionLabel + "-" + semester;
export const termLabel = ({ sessionLabel, semester }: Semester) =>
  sessionLabel +
  " · " +
  (semester === 0
    ? "Both semesters"
    : (semester === 1 ? "First" : semester === 2 ? "Second" : "Third") + " semester");
export function overlappingTerm(terms: Term[], selected: Semester) {
  return terms.some(
    (t) =>
      t.session_label === selected.sessionLabel &&
      (selected.semester === 0
        ? [1, 2].includes(Number(t.semester))
        : [1, 2].includes(selected.semester) && Number(t.semester) === 0),
  );
}
export const defaultSemester = (levelCode: string): Semester => {
  const year = new Date().getFullYear();
  return { sessionLabel: year + "/" + (year + 1), semester: 1, levelCode: levelCode || "100" };
};
export const termDetails = (term: Term): Semester => ({
  sessionLabel: term.session_label,
  semester: Number(term.semester),
  levelCode: term.level_code,
});
export function termCourses(term: Term): Course[] {
  return (Array.isArray(term.results) ? term.results : [])
    .filter(
      (row) =>
        row &&
        typeof row.courseCode === "string" &&
        typeof row.courseTitle === "string" &&
        typeof row.grade === "string",
    )
    .map((row) => ({
      course_code: row.courseCode,
      title: row.courseTitle,
      units: Number(row.units),
      grade: row.grade,
      gradePoint: row.gradePoint == null ? null : Number(row.gradePoint),
    }));
}
export function courseIssue(course: Course, scale: GradingScale, complete: boolean) {
  if (!isSingleCourseCode(course.course_code)) return "Enter one course code per row.";
  if (course.title.trim().length < 2 || course.title.trim().length > (complete ? 180 : 160))
    return "Check the course name.";
  if (
    (complete || (course.units != null && course.units !== "")) &&
    (!Number.isFinite(Number(course.units)) || Number(course.units) <= 0 || Number(course.units) > 30)
  )
    return "Enter course units above 0 and up to 30.";
  if (complete && !course.grade) return "Choose a grade.";
  if (course.grade && course.grade!=="ABS" && (course.grade.length > 3 || (scale && typeof scale[course.grade] !== "number")))
    return "Choose a grade from your school’s scale.";
  if (!scale && course.grade && course.grade!=="ABS" && (complete || course.gradePoint != null) && !validPoint(course.gradePoint))
    return "Enter the grade point from 0 to 7.";
  return "";
}
function validPoint(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 7;
}
export function validateCourses(courses: Course[], scale: GradingScale, complete: boolean) {
  const limit = complete ? 40 : 100;
  if (courses.length > limit) return "A semester can hold up to " + limit + " courses.";
  const seen = new Set<string>();
  for (const course of courses) {
    const issue = courseIssue(course, scale, complete);
    if (issue) return (course.course_code || "Unnamed course") + " · " + issue;
    const key = courseCodeIdentity(course.course_code);
    if (seen.has(key)) return course.course_code + " appears more than once.";
    seen.add(key);
  }
  return "";
}

// The verified scale wins over any value left in a draft. Keep zero-point fails
// in the denominator. Without a scale, only explicit manual points count.
export function gradeRows(courses: Course[], scale: GradingScale) {
  if (scale) return prepareGradePlannerImport(courses, scale);
  const rows: ImportedGrade[] = [],
    warnings: string[] = [];
  const counts = new Map<string, number>();
  for (const course of courses) {
    const key = courseCodeIdentity(course.course_code);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const course of courses) {
    const issue = courseIssue(course, null, true);
    if (
      issue ||
      counts.get(courseCodeIdentity(course.course_code)) !== 1 ||
      !(course.grade==="ABS" || validPoint(course.gradePoint))
    ) {
      warnings.push(course.course_code + " · " + (issue || "Check for duplicate course codes."));
      continue;
    }
    rows.push({
      courseCode: course.course_code,
      courseTitle: course.title,
      units: Number(course.units),
      grade: course.grade!,
      gradePoint: course.grade==="ABS"?0:course.gradePoint!,
    });
  }
  return { rows, warnings };
}
function total(units: number, points: number): GradeTotal {
  return { units, points, gpa: units ? points / units : null };
}
export function gradeTotal(rows: ImportedGrade[]): GradeTotal {
  let units = 0,
    points = 0;
  for (const row of rows) {
    const weight = Number(row.units),
      point = Number(row.gradePoint);
    if (!Number.isFinite(weight) || weight <= 0 || row.gradePoint == null || !validPoint(point)) continue;
    units += weight;
    points += weight * point;
  }
  return total(units, points);
}
export function termTotal(term: Term): GradeTotal {
  const units = Number(term.earned_units),
    points = Number(term.quality_points);
  if (term.quality_points != null && Number.isFinite(points) && Number.isFinite(units) && units > 0)
    return total(units, points);
  return gradeTotal(Array.isArray(term.results) ? term.results : []);
}
// Replace a semester in the running total when editing its results.
export function cumulative(terms: Term[], replacement?: { key: string; total: GradeTotal }): GradeTotal {
  let units = replacement?.total.units ?? 0,
    points = replacement?.total.points ?? 0;
  for (const term of terms) {
    if (replacement && termKey(termDetails(term)) === replacement.key) continue;
    const value = termTotal(term);
    points += value.points;
    units += value.units;
  }
  return total(units, points);
}
export function compliment(gpa: number | null, maximum: number) {
  if (gpa === null || !(maximum > 0) || gpa > maximum) return "";
  if (Math.abs(gpa - maximum) < 1e-9) return "Perfect score!";
  if (gpa >= maximum * 0.99) return "So close to perfect!";
  if (gpa >= maximum * 0.9) return "Outstanding work!";
  if (gpa >= maximum * 0.8) return "You’re doing great!";
  if (gpa >= maximum * 0.65) return "Solid work!";
  return "Keep going!";
}
export function courseOrder(courses: Course[], sort: CourseSort) {
  const name = sort.startsWith("name"),
    sign = sort.endsWith("Desc") ? -1 : 1;
  const key = (c: Course) => (name ? c.title.trim().toUpperCase() : courseCodeIdentity(c.course_code));
  return courses
    .map((course, index) => ({ course, index }))
    .sort(
      (a, b) =>
        sign *
        (key(a.course).localeCompare(key(b.course)) ||
          a.course.course_code.localeCompare(b.course.course_code)),
    );
}
export function appendCourses(existing: Course[], incoming: Course[], limit: number) {
  const known = new Set(existing.map((c) => courseCodeIdentity(c.course_code)));
  const courses = existing.slice();
  let invalid = 0,
    repeated = 0,
    overflow = 0;
  for (const course of incoming) {
    const code = course.course_code.trim().toUpperCase();
    const key = courseCodeIdentity(code);
    if (!isSingleCourseCode(code)) {
      invalid++;
      continue;
    }
    if (known.has(key)) {
      repeated++;
      continue;
    }
    if (courses.length >= limit) {
      overflow++;
      continue;
    }
    courses.push({ ...course, course_code: code, title: course.title.trim() || code });
    known.add(key);
  }
  const added = courses.length - existing.length;
  return {
    courses,
    added,
    notice: [
      added ? added + " " + (added === 1 ? "course" : "courses") + " added." : "",
      repeated ? repeated + " already listed." : "",
      invalid
        ? invalid + " missing or combined codes skipped. Check the source and add those separately."
        : "",
      overflow ? overflow + " skipped. The limit is " + limit + "." : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}
export function timetableCourses(entries: { course_code?: string | null; title: string }[]): Course[] {
  return entries.map((entry) => ({
    course_code: entry.course_code?.trim() || "",
    title: entry.title || "",
    grade: null,
    units: null,
  }));
}

// An older Worker holds one flat plan and can add rows when a timetable
// changes. Overlay it on the last synced semester and keep all others intact.
export function restorePlans(book: PlanBook | null, remote: Course[], fallback: Semester): PlanBook {
  const saved = book?.plans.find((plan) => termKey(plan) === book.current);
  const local = new Map(saved?.courses.map((c) => [courseCodeIdentity(c.course_code), c]));
  const courses = remote
    .filter((c) => c && typeof c.course_code === "string" && typeof c.title === "string")
    .map((c) => {
      const last = local.get(courseCodeIdentity(c.course_code));
      return { ...c, gradePoint: last && last.grade === c.grade ? (last.gradePoint ?? null) : null };
    });
  return storePlan(book, { ...(saved ?? fallback), courses });
}
export function storePlan(book: PlanBook | null, plan: Plan): PlanBook {
  const current = termKey(plan);
  return {
    ...book,
    current,
    plans: [plan, ...(book?.plans ?? []).filter((item) => termKey(item) !== current)],
  };
}

// Result drafts never enter the saved transcript or cumulative calculation
// until the Worker acknowledges a save. This includes combined semesters.
export function resultDrafts(value: unknown): Plan[] {
  if (value == null) return [];
  const invalid = () => new Error("Couldn’t read your result drafts. Your stored copy is unchanged.");
  if (!Array.isArray(value) || value.length > 20) throw invalid();
  const seen = new Set<string>();
  for (const p of value) {
    if (
      !p ||
      typeof p.sessionLabel !== "string" ||
      !p.sessionLabel.trim() ||
      typeof p.levelCode !== "string" ||
      ![0, 1, 2, 3].includes(p.semester) ||
      seen.has(termKey(p)) ||
      !Array.isArray(p.courses) ||
      p.courses.length > 40
    )
      throw invalid();
    seen.add(termKey(p));
    for (const c of p.courses) {
      if (
        !c ||
        typeof c.course_code !== "string" ||
        typeof c.title !== "string" ||
        (c.grade != null && typeof c.grade !== "string") ||
        (c.units != null && typeof c.units !== "number" && typeof c.units !== "string") ||
        (c.gradePoint != null && !validPoint(c.gradePoint))
      )
        throw invalid();
    }
  }
  return value as Plan[];
}
export function keepResultDraft(plans: Plan[], update: Plan) {
  const rest = plans.filter((item) => termKey(item) !== termKey(update));
  if (rest.length >= 20) throw Error("Remove a saved draft to make room for another.");
  return resultDrafts([update, ...rest]);
}
