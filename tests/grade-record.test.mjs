import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
const ts = createRequire(new URL("../mobile/package.json", import.meta.url))("typescript");
function load(file, modules = {}) {
  const source = readFileSync(new URL("../mobile/src/lib/" + file + ".ts", import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  runInNewContext(code, {
    exports,
    require(key) {
      assert.ok(key in modules, key);
      return modules[key];
    },
  });
  return exports;
}
const grades = load("grade-record", { "./grade-import": load("grade-import") });
const scale = { A: 5, B: 4, C: 3, D: 2, E: 1, F: 0 };
const course = (course_code, title, units, grade) => ({ course_code, title, units, grade });
const first = {
  sessionLabel: "2026/2027",
  levelCode: "200",
  semester: 1,
  courses: [course("MAT 211", "Mathematics", 3, "A")],
};
const second = { ...first, semester: 2, courses: [course("CPE 221", "Graphics", 2, "B")] };

test("weighted CGPA uses quality points, and updating a semester replaces its previous weight", () => {
  const semesters = [
    { session_label: first.sessionLabel, semester: 1, quality_points: "30", earned_units: "6" },
    { session_label: first.sessionLabel, semester: 2, quality_points: "12", earned_units: "4" },
  ];
  assert.equal(grades.cumulative(semesters).gpa, 4.2);
  const replacement = grades.gradeTotal(grades.gradeRows(second.courses, scale).rows);
  const updated = grades.cumulative(semesters, { key: grades.termKey(second), total: replacement });
  assert.equal(updated.gpa, 4.75);
  assert.equal(updated.units, 8);
  assert.equal(grades.cumulative([]).gpa, null);
});
test("projected GPA excludes incomplete, duplicate and combined rows and includes failed courses", () => {
  const { rows, warnings } = grades.gradeRows(
    [
      ...first.courses,
      course("PHY 201", "Physics", 1, "F"),
      course("EEE 202", "Circuits", null, "A"),
      course("CPE 210/MEE 211", "Combined", 3, "A"),
      course("BIO 205", "Biology", 2, "A"),
      course("bio-205", "Biology", 2, "C"),
    ],
    scale,
  );
  assert.equal(rows.length, 2);
  assert.ok(warnings.length >= 3);
  const result = grades.gradeTotal(rows);
  assert.equal(result.gpa, 3.75);
  assert.equal(result.units, 4);
  const manual = grades.gradeRows([{ ...first.courses[0], gradePoint: 0 }, ...second.courses], null);
  assert.equal(manual.rows.length, 1);
  assert.equal(grades.gradeTotal(manual.rows).gpa, 0);
});
test("timetable imports skip ambiguous or repeated codes, keep existing grades and leave new units blank", () => {
  const source = grades.timetableCourses([
    { course_code: "MAT211", title: "Math" },
    { course_code: "EEE 215", title: "Power" },
    { course_code: "EEE-215", title: "Power lab" },
    { course_code: "EEE 216 / EEE 217", title: "Electronics" },
    { title: "Seminar" },
  ]);
  const result = grades.appendCourses(first.courses, source, 100);
  assert.equal(result.added, 1);
  assert.equal(result.courses[0].grade, "A");
  assert.equal(result.courses[1].units, null);
  assert.equal(result.courses[1].grade, null);
  assert.match(result.notice, /2 already listed/);
  assert.match(result.notice, /2 missing or combined/);
});
test("sorting leaves stable edit and selection indices on a 20-course plan", () => {
  const courses = Array.from({ length: 20 }, (_, i) =>
    course("MAT " + (201 + i), "Course " + (50 - i), 3, "A"),
  );
  for (const [sort, index] of [
    ["codeAsc", 0],
    ["codeDesc", 19],
    ["nameAsc", 19],
    ["nameDesc", 0],
  ]) {
    const ordered = grades.courseOrder(courses, sort);
    assert.equal(ordered.length, 20);
    assert.equal(ordered[0].index, index);
    assert.equal(ordered[0].course, courses[index]);
  }
  assert.equal(courses[0].course_code, "MAT 201");
});
test("new timetable courses refresh the synced semester without overwriting earlier semester plans", () => {
  const book = grades.storePlan(grades.storePlan(null, first), second);
  const hydrated = grades.restorePlans(
    book,
    [...second.courses, course("CPE 222", "Signals", null, null)],
    first,
  );
  assert.equal(hydrated.plans.length, 2);
  assert.equal(hydrated.plans[0].semester, 2);
  assert.equal(hydrated.plans[0].courses.length, 2);
  assert.equal(hydrated.plans[1], first);
  assert.equal(grades.storePlan(hydrated, first).plans.length, 2);
});
test("the main record distinguishes a near-perfect CGPA and a perfect score on the institution scale", () => {
  assert.equal(grades.compliment(null, 5), "");
  assert.notEqual(grades.compliment(4.95, 5), grades.compliment(5, 5));
  assert.equal(grades.compliment(3.96, 4), grades.compliment(4.95, 5));
  assert.equal(grades.compliment(4, 4), grades.compliment(5, 5));
});
test("saving a new semester preserves the old one privately before replacing the single cloud plan", async () => {
  const log = [];
  const store = load("grade-plans", {
    "./grade-record": grades,
    "./api": { api: async (path, init) => log.push([path, JSON.parse(init.body)]) },
    "./device-cache": {
      isDeviceCacheOwner: () => true,
      getDeviceCacheRevision: () => 4,
      saveOwnedDraft: async (key, book) => log.push([key, book]),
    },
  });
  const next = await store.savePlan("student-a", grades.storePlan(null, first), second);
  assert.equal(log[0][0], "grade-plans.student-a");
  assert.equal(log[0][1].plans[0].semester, 1);
  assert.equal(log[1][0], "/v1/learning/courses");
  assert.equal(log[1][1].courses[0].courseCode, "CPE 221");
  assert.equal(log[2][0], "grade-plans.student-a");
  assert.equal(log[2][1].plans[0].semester, 2);
  assert.equal(next.plans[1].semester, 1);
});

function plannerClient(history) {
  const writes = [];
  let session = 7;
  class ApiError extends Error {
    constructor(status) {
      super("service unavailable");
      this.status = status;
    }
  }
  const store = load("grade-plans", {
    "./grade-record": grades,
    "./api": {
      ApiError,
      api: async (path, init) => {
        if (init?.method === "PUT") {
          writes.push({ path, body: JSON.parse(init.body) });
          return { revision: "fresh-id" };
        }
        if (path.endsWith("/courses")) return { courses: first.courses, gradingScale: scale };
        if (typeof history === "number") throw new ApiError(history);
        return { plans: history };
      },
    },
    "./device-cache": {
      getDeviceCacheRevision: () => session,
      isDeviceCacheOwner: (owner) => owner === "student-a",
      readOwnedDraft: async (key) => {
        assert.equal(key, "grade-plans.student-a");
        return grades.storePlan(null, first);
      },
      saveOwnedDraft: async () => {},
    },
  });
  return {
    store,
    writes,
    switchSession: () => {
      session++;
    },
  };
}
test("explicit save sends one selected semester, leaving older private lists untouched", async () => {
  const { store, writes } = plannerClient([{ ...second, revision: "current-id" }]);
  const { book } = await store.loadPlanner("student-a", "200");
  assert.equal(book.plans[0].semester, 2);
  assert.equal(book.previous[0].courses[0].course_code, "MAT 211");
  assert.equal(writes.length, 0);
  const next = await store.savePlan("student-a", book, book.plans[0]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, "/v1/learning/grade-plans");
  assert.equal(writes[0].body.revision, "current-id");
  assert.equal(next.plans[0].revision, "fresh-id");
  assert.doesNotMatch(JSON.stringify(writes[0].body), /MAT 211|student-a|previous/);
});
test("only an absent endpoint or a pending migration enables old-client fallback", async () => {
  for (const mode of [404, null]) {
    const { store, writes } = plannerClient(mode);
    const { book } = await store.loadPlanner("student-a", "200");
    await store.savePlan("student-a", book, second);
    assert.equal(writes[0].path, "/v1/learning/courses");
  }
  for (const mode of [0, 401, 403, 503]) {
    const { store, writes } = plannerClient(mode);
    await assert.rejects(store.loadPlanner("student-a", "200"));
    assert.equal(writes.length, 0);
  }
});
test("a different account or session cannot upload an earlier device plan", async () => {
  const { store, writes, switchSession } = plannerClient([]);
  const { book } = await store.loadPlanner("student-a", "200");
  await assert.rejects(store.savePlan("student-b", book, first), /session changed/);
  switchSession();
  await assert.rejects(store.savePlan("student-a", book, first), /session changed/);
  assert.equal(writes.length, 0);
});

test("combined drafts reopen independently of saved grades and preserve other sessions",()=>{
 const year={semester:0,levelCode:"200",sessionLabel:"2026/2027",courses:[course("GET205","Mechanics",3,"A")]};
 const first={...year,semester:1,sessionLabel:"2025/2026"};
 const kept=grades.keepResultDraft([first],year);
 const changed=grades.keepResultDraft(kept,{...year,courses:[course("MTH201","Maths",2,"B")]});
 assert.equal(changed.length,2);assert.equal(changed[0].courses[0].grade,"B");assert.equal(changed[1].sessionLabel,first.sessionLabel);
 assert.throws(()=>grades.resultDrafts([first,first]));
 assert.throws(()=>grades.resultDrafts([{...year,courses:[null]}]));
 assert.throws(()=>grades.keepResultDraft(Array.from({length:20},(_,i)=>({...year,sessionLabel:String(2090+i)})),year));
});
