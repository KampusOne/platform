import { afterEach, expect, it, vi } from "vitest";
import { averages, readResultText } from "../src/lib/academic-result";
import { editableCourses, photoInput, textInput } from "../src/lib/result-scan";
import { againPrompt, asksAboutResult, copyPrompt, mergeLook, readResultPicture, readResultSource, resultFacts, rowPrompt } from "../src/services/read-result";
import type { Bindings } from "../src/types";

afterEach(() => vi.restoreAllMocks());
const picture = { mimeType: "image/jpeg", data: "/9j/" + "A".repeat(200) };
const reader = (...pages: string[]) => {
  const run = vi.fn(async (_model: string, _request: Record<string, unknown>) => ({ choices: [{ message: { content: pages.shift() ?? "" }, finish_reason: "stop" }] }));
  return { run, env: { AI: { run }, AI_ASSISTANT_ENABLED: "true" } as unknown as Bindings };
};
const asked = (call: unknown[]) => (call[1] as { messages: { content: { text?: string }[] }[] }).messages[0]!.content[0]!.text!;

it("reads a clean page with one look and works the average out itself", async () => {
  const { env, run } = reader("2023/2024 FIRST SEMESTER\nMTH 110 | ALGEBRA | 3 | B\nPHY 111 | MECHANICS | 3 | A\nGST 111 | ENGLISH | 2 | C\nCGPA 4.90");
  const read = await readResultPicture(env, picture, { deadline: Date.now() + 60_000, school: null });
  expect(run).toHaveBeenCalledTimes(1);
  expect(asked(run.mock.calls[0]!)).toBe(copyPrompt);
  expect(read!.averages.total).toEqual({ units: 8, points: 33, average: 4.13 });
  expect(editableCourses(read!.sheet)[0]).toEqual({ course_code: "MTH 110", title: "ALGEBRA", units: 3, grade: "B" });
});
it("looks a second time only for what is missing", async () => {
  const { env, run } = reader("MTH 110 | ALGEBRA | - | B\nPHY 111 | MECHANICS | 3 | A\nGST 111 | ENGLISH | 2 | C", "MTH 110 | 3 | B");
  const read = await readResultPicture(env, picture, { deadline: Date.now() + 60_000, school: null });
  expect(run).toHaveBeenCalledTimes(2);
  expect(asked(run.mock.calls[1]!)).toBe(againPrompt(["MTH 110"]));
  expect(read!.sheet.terms[0]!.courses[0]).toMatchObject({ code: "MTH 110", units: 3, grade: "B" });
});
it("lets a printed total of units decide between two readings", () => {
  const sheet = mergeLook(readResultText("MTH 110 | ALGEBRA | 3 | B\nPHY 111 | MECHANICS | 8 | A\nTotal Units: 6"), readResultText("MTH 110 | 3 | B\nPHY 111 | 3 | A"));
  expect(sheet.terms[0]!.courses.map((course) => course.units)).toEqual([3, 3]);
  const sure = mergeLook(readResultText("MTH 110 | ALGEBRA | 3 | B\nPHY 111 | MECHANICS | 3 | A\nTotal Units: 6"), readResultText("MTH 110 | 2 | B\nPHY 111 | 3 | A"));
  expect(sure.terms[0]!.courses.map((course) => course.units)).toEqual([3, 3]);
});
it("reads only the asked row of a class list, and never another student's", async () => {
  const ask = reader("COURSE | MTH 110 | PHY 111 | CHM 111\nUNITS | 3 | 3 | 2\n64 | B | - | 71A");
  const read = await readResultPicture(ask.env, picture, { serial: 64, deadline: Date.now() + 60_000, school: null });
  expect(asked(ask.run.mock.calls[0]!)).toBe(rowPrompt(64));
  expect(editableCourses(read!.sheet).map(({ course_code, units, grade }) => [course_code, units, grade])).toEqual([["MTH 110", 3, "B"], ["PHY 111", 3, null], ["CHM 111", 2, "A"]]);
  const other = await readResultPicture(reader("COURSE | MTH 110 | PHY 111 | CHM 111\nUNITS | 3 | 3 | 2\n65 | B | A | A").env, picture, { serial: 64, deadline: Date.now() + 60_000, school: null });
  expect(editableCourses(other!.sheet).every((course) => course.grade === null)).toBe(true);
  expect(await readResultPicture(reader("NOT FOUND").env, picture, { serial: 64, deadline: Date.now() + 60_000, school: null })).toBeNull();
});
it("gives Kira finished numbers and forbids the printed average", () => {
  const read = readResultSource("2023/2024 FIRST SEMESTER\nMTH 110 | ALGEBRA | 3 | B\nPHY 111 | MECHANICS | 3 | A\nGST 111 | ENGLISH | - | C\nCGPA 1.23", null)!;
  const facts = resultFacts(read);
  expect(facts).toContain("GPA: 4.50 (27 points from 6 units)");
  expect(facts).toContain("GST 111 (unit)");
  expect(facts).not.toContain("1.23");
  expect(facts).toContain("Never quote a GPA or CGPA printed on the page");
  expect(averages(read.sheet).missing).toHaveLength(1);
});
it("only takes the result road for questions about results or files sent without a question", () => {
  for (const question of ["calculate my cgpa", "What is my GPA?", "read this", "", "How many units did I pass"]) expect(asksAboutResult(question)).toBe(true);
  expect(asksAboutResult("Explain photosynthesis from this diagram and label the parts")).toBe(false);
});
it("requires consent and bounded input", () => {
  const input = { row: 64, image: "/9j/" + "A".repeat(200), requestId: crypto.randomUUID(), consent: true };
  expect(photoInput.safeParse(input).success).toBe(true);
  for (const change of [{ consent: false }, { row: -1 }, { image: "invalid" }, { image: "/9j/" + "A".repeat(2800000) }]) expect(photoInput.safeParse({ ...input, ...change }).success).toBe(false);
  expect(textInput.safeParse({ text: "x".repeat(40_001) }).success).toBe(false);
  expect(textInput.parse({ text: "MTH 110 | ALGEBRA | 3 | B" }).row).toBeNull();
});
