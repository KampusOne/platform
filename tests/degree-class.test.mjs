import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
const ts = createRequire(new URL("../mobile/package.json", import.meta.url))("typescript"), exports = {};
runInNewContext(ts.transpileModule(readFileSync(new URL("../mobile/src/lib/degree-class.ts", import.meta.url), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, { exports });
const { standing, whatMoves } = exports, scale = { A: 5, B: 4, C: 3, D: 2, E: 1, F: 0 }, of = (units, points) => ({ units, points, gpa: units ? points / units : null });
const same = (value, wanted) => assert.deepEqual(JSON.parse(JSON.stringify(value)), wanted);

test("a CGPA is told with its class and what the next one takes", () => {
  // 174 points from 50 units is 3.48. (3.5 x 74 - 174) / 24 = 3.54.
  same(standing(of(50, 174), scale, 25), { name: "Second Class Lower", next: "0.02 below Second Class Upper. A 3.55 over your next 24 units gets you there." });
  same(standing(of(50, 240), scale, 20), { name: "First Class", next: "You stay there while your next 20 units average 3.75 or better." });
  same(standing(of(60, 144), scale, 18), { name: "Second Class Lower", next: "Second Class Upper starts at 3.50. That takes about 44 more units of straight A." });
  assert.equal(standing(of(20, 12), scale, 20).name, "Below Pass");
});
test("no class is claimed where the limits differ from school to school", () => {
  assert.equal(standing(of(20, 60), { A: 4, B: 3, C: 2, D: 1, F: 0 }), null);
  assert.equal(standing(of(20, 60), { A: 4, AB: 3.5, B: 3.25, BC: 3, C: 2.75, CD: 2.5, D: 2.25, E: 2, F: 0 }).name, "Upper Credit");
  assert.equal(standing(of(0, 0), scale), null); assert.equal(standing(of(20, 60), null), null);
});
test("it names the courses that weigh most, and counts only the last attempt as open", () => {
  const row = (courseCode, units, grade) => ({ courseCode, courseTitle: courseCode, units, grade, gradePoint: scale[grade] });
  // Newest first, as the server sends them.
  const terms = [{ results: [row("CHM 124", 3, "F"), row("MTH 110", 3, "C")] }, { results: [row("MTH110", 3, "F"), row("MTH 125", 3, "E"), row("PHY 111", 3, "A")] }];
  same(whatMoves(terms, of(15, 27), scale), ["CHM 124 (F), MTH 125 (E) and MTH 110 (C) cost you the most points.", "Pass CHM 124 with a C and your CGPA becomes 2.00, or 2.40 where a new grade replaces the old one."]);
  same(whatMoves([{ results: [row("PHY 111", 3, "A")] }], of(3, 15), scale), []); same(whatMoves([], of(0, 0), scale), []);
});
