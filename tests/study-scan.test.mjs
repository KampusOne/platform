import test from "node:test";
import assert from "node:assert/strict";
import { appendScan, reviewResultText, reviewSchedule } from "../mobile/src/lib/study-scan.ts";

test("academic scans keep titles, zero-point fails and fractional units without converting marks to grades", () => {
  const { courses, check } = reviewResultText(
    "1. ECP 281 · Computing II · 2.5 · F\nMTH201 Calculus 3 C\nCSC100 Maths 2 70%\nEEE200 Circuits 2 E",
    { A: 5, C: 3, F: 0 },
  );
  assert.deepEqual(courses, [
    { course_code: "ECP281", title: "Computing II", units: 2.5, grade: "F" },
    { course_code: "MTH201", title: "Calculus", units: 3, grade: "C" },
  ]);
  assert.deepEqual(check, [3, 4]);
});
test("duplicates, unrelated rows, interleaved columns and ambiguous units prevent confirmation", () => {
  const s =
    "MTH201 Calculus 3 B\nMTH-201 Calculus 2 B\nCourse title units grade\nGET205 English 3 55 C\nCVE211 Mechanics 0 A";
  assert.deepEqual(reviewResultText(s, null).check, [1, 2, 3, 4, 5]);
});
test("on-device class rows accept day first or code first and keep venue and 24-hour times", () => {
  const result = reviewSchedule("Mon · MTH 201 · 8:00–10:00 · LT 1\nGET205 Sunday 13:00 to 14:00", "class");
  assert.equal(result.error, "");
  assert.equal(result.entries[0].venue, "LT 1");
  assert.equal(result.entries[0].startsAt, "08:00");
  assert.equal(result.entries[1].dayOfWeek, 0);
});
test("local timetable review rejects partial output, ambiguous times, repeats and invalid calendar dates", () => {
  for (const bad of [
    "MTH201 11:00-12:00",
    "Mon MTH201 10:00-08:00",
    "Tue MTH201 12:10-13:80",
    "Mon MTH201 8:00-10:00 PM",
    "Monday MTH201 08:00-10:00",
  ]) {
    const result = reviewSchedule("Mon MTH201 08:00-10:00\n" + bad, "class");
    assert.deepEqual(result.entries, []);
    assert.match(result.error, /line 2/);
  }
  assert.equal(reviewSchedule("2028-02-29 MTH201 12:00–14:00", "exam").entries[0].date, "2028-02-29");
  assert.deepEqual(reviewSchedule("MTH201 2026-02-29 12:00–14:00", "exam").entries, []);
});
test("empty or too large readings never truncate an existing timetable", () => {
  assert.throws(() => appendScan("A", null));
  assert.throws(() => appendScan("B".repeat(19999), "X"));
  assert.equal(appendScan("early", "late"), "early\nlate");
});
