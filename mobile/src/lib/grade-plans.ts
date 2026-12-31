import { api, ApiError } from "./api";
import { readOwnedDraft, saveOwnedDraft, isDeviceCacheOwner, getDeviceCacheRevision } from "./device-cache";
import {
  defaultSemester,
  restorePlans,
  storePlan,
  termKey,
  type CourseResponse,
  type PlanBook,
  type Plan,
} from "./grade-record";

const path = "/v1/learning/grade-plans";
async function readHistory() {
  try {
    const result = await api<{ plans: Plan[] | null }>(path);
    if (result.plans === null || Array.isArray(result.plans)) return result.plans;
    throw new Error("Your semesters could not be read. Please retry.");
  } catch (e) {
    // A pre-rollout Worker has no route. Network and permission errors must
    // never downgrade a semester save to a full legacy course-list overwrite.
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}
export async function loadPlanner(owner: string, level: string) {
  const sessionRevision = getDeviceCacheRevision();
  const [local, remote, history] = await Promise.all([
    readOwnedDraft<PlanBook>("grade-plans." + owner),
    api<CourseResponse>("/v1/learning/courses"),
    readHistory(),
  ]);
  if (!isDeviceCacheOwner(owner) || getDeviceCacheRevision() !== sessionRevision)
    throw new Error("Your session changed. Reopen Grade planner.");
  if (!Array.isArray(remote.courses)) throw new Error("We couldn’t read this plan. Try again.");
  const previous = restorePlans(local, remote.courses, defaultSemester(level));
  const scale = remote.gradingScale && Object.keys(remote.gradingScale).length ? {...remote.gradingScale, ABS:0} : null;
  if (history === null) return { book: { ...previous, sessionRevision }, scale };
  // Legacy rows have no semester. Keep them available for explicit, reviewed
  // import and never upload any device archive just because history was read.
  const book: PlanBook = history.length
    ? {
        current: termKey(history[0]!),
        plans: history,
        history: true,
        previous: previous.plans.filter((p) => p.courses.length),
      }
    : { ...previous, history: true };
  return { book: { ...book, sessionRevision }, scale };
}
export async function savePlan(owner: string, book: PlanBook, plan: Plan, originalKey = termKey(plan)) {
  if (
    !isDeviceCacheOwner(owner) ||
    (book.sessionRevision !== undefined && book.sessionRevision !== getDeviceCacheRevision())
  )
    throw new Error("Your session changed. Reopen Grade planner.");
  const revision = getDeviceCacheRevision();
  const retained = { ...book, plans: book.plans.filter((item) => termKey(item) !== originalKey) };
  if (book.history) {
    const { sessionLabel, semester, levelCode } = plan;
    const response = await api<{ revision: string }>(path, {
      method: "PUT",
      body: JSON.stringify({
        sessionLabel,
        semester,
        levelCode,
        revision: plan.revision,
        courses: plan.courses.map((c) => ({
          course_code: c.course_code,
          title: c.title,
          units: c.units == null || c.units === "" ? null : Number(c.units),
          grade: c.grade,
          gradePoint: c.gradePoint ?? null,
        })),
      }),
    });
    return storePlan(retained, { ...plan, revision: response.revision });
  }
  const key = "grade-plans." + owner;
  // Keep the outgoing semester before replacing the server's single active plan.
  await saveOwnedDraft(key, book, revision);
  if (revision !== getDeviceCacheRevision()) throw new Error("Your session changed. Reopen Grade planner.");
  await api("/v1/learning/courses", {
    method: "PUT",
    body: JSON.stringify({
      courses: plan.courses.map((c) => ({
        courseCode: c.course_code,
        title: c.title,
        units: c.units == null || c.units === "" ? null : Number(c.units),
        grade: c.grade,
      })),
    }),
  });
  const next = storePlan(retained, plan);
  await saveOwnedDraft(key, next, revision);
  return next;
}
