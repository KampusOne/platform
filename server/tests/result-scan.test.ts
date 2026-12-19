import { expect, it } from "vitest";
import { photoInput, readResults, resultPrompt } from "../src/lib/result-scan";

const row = {
  row: 64,
  courses: [
    { code: "cve 211", units: 3, grade: "b" },
    { code: "MTH101", units: null, grade: null },
  ],
};
it("only returns editable course fields for the requested row and leaves missing grades empty", () => {
  expect(readResults(JSON.stringify(row), 64)).toEqual({
    row: 64,
    courses: [
      { course_code: "CVE 211", title: "CVE 211", units: 3, grade: "B" },
      { course_code: "MTH101", title: "MTH101", units: null, grade: null },
    ],
  });
  expect(resultPrompt(64)).toContain("serial number 64");
});
it("rejects a wrong student, extra details, duplicate identities and unsupported values", () => {
  for (const invalid of [
    { ...row, row: 65 },
    { ...row, row: null },
    { ...row, matric: "123" },
    { ...row, courses: [...row.courses, { code: "CVE211", units: 4, grade: "A" }] },
    { ...row, courses: [{ code: "ABC 205", units: 0, grade: "70" }] },
    { ...row, courses: [] },
  ]) {
    expect(() => readResults(JSON.stringify(invalid), 64)).toThrow(/verify row 64/);
  }
  expect(() => readResults(JSON.stringify(row), null)).toThrow();
  expect(() => readResults("malformed", null)).toThrow();
});
it("requires consent and bounded jpeg input", () => {
  const input = { row: 64, image: "/9j/" + "A".repeat(200), requestId: crypto.randomUUID(), consent: true };
  expect(photoInput.safeParse(input).success).toBe(true);
  for (const change of [
    { consent: false },
    { row: -1 },
    { image: "invalid" },
    { image: "/9j/" + "A".repeat(2800000) },
  ]) {
    expect(photoInput.safeParse({ ...input, ...change }).success).toBe(false);
  }
});
it("normalises exact numeric strings without accepting score text as units", () => {
  const quoted = { row: "064", courses: [{ code: "get205", units: "2.5", grade: "b+" }] };
  expect(readResults(JSON.stringify(quoted), 64).courses[0]).toMatchObject({
    course_code: "GET205",
    units: 2.5,
    grade: "B+",
  });
  quoted.courses[0]!.units = "65 marks";
  expect(() => readResults(JSON.stringify(quoted), 64)).toThrow(/verify row 64/);
});
