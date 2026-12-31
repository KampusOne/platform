import { expect, it } from "vitest";
import { averages, readResultText } from "../src/lib/academic-result";
import { join, near, oddCode, settleByTotals, shortBlocks, stitch, vote } from "../src/lib/result-looks";
import { sheetText } from "../src/services/read-result";

const flat = (sheet: ReturnType<typeof readResultText>) => sheet.terms.flatMap((term) => term.courses.map((course) => `${course.code} ${course.units ?? "?"}${course.grade ?? "?"}`));
const head = "S/N | CODE | TITLE | UNITS | SCORE | GRADE";
const first = ["1 | MTH 110 | Algebra | 3 | 72 | A", "2 | PHY 111 | Mechanics | 3 | 61 | B", "3 | PHY 113 | Waves | 3 | 53 | C", "4 | PHY 109 | Practical | 2 | 70 | A", "5 | CHM 111 | Chemistry | 3 | 55 | C"];

it("joins strips that overlap without doubling or losing a line", () => {
  const whole = stitch([["FIRST SEMESTER", head, ...first.slice(0, 3)].join("\n"), first.slice(2).join("\n") + "\nTOTAL UNITS: 14 | GPA: 4.00"]);
  expect(whole.split("\n")).toEqual(["FIRST SEMESTER", head, ...first, "TOTAL UNITS: 14 | GPA: 4.00"]);
});
it("keeps the copy of a line that stands further from the cut", () => {
  // The last line of the first strip is cut in half, so its units were guessed there.
  const whole = stitch([[head, first[0], first[1], "3 | PHY 118 | Waves | 8 | 53 | C"].join("\n"), [first[1], first[2], first[3]].join("\n")]);
  expect(whole).toContain(first[2]!); expect(whole).not.toContain("PHY 118"); expect(whole.split("\n")).toHaveLength(5);
});
it("joins strips that share no line, and skips a strip that failed", () => {
  expect(stitch([first.slice(0, 2).join("\n"), first.slice(2).join("\n")]).split("\n")).toEqual(first);
  expect(stitch([first.slice(0, 2).join("\n"), null, first.slice(3).join("\n")]).split("\n")).toHaveLength(4);
});
it("takes the values of the sharp strips and the semester of the page", () => {
  const page = readResultText(["2025/2026 FIRST SEMESTER", head, first[0], "2 | PHY 111 | Mechanics | 3 | 61 | B", "SECOND SEMESTER", head, "1 | CHM 122 | Chemistry II | 2 | 51 | C"].join("\n"));
  // The model wrote the heading of the second semester above the lines of the first one.
  const strips = readResultText(["2025/2026 SECOND SEMESTER", head, first[0], first[1], first[2], "1 | CHM 122 | Chemistry II | 3 | 51 | C"].join("\n"));
  const { sheet, doubts } = join(page, strips);
  expect(sheet.terms.map((term) => [term.semester, term.courses.map((course) => course.code)])).toEqual([[1, ["MTH 110", "PHY 111", "PHY 113"]], [2, ["CHM 122"]]]);
  expect(doubts.map((doubt) => [doubt.course.code, doubt.units, doubt.lonely])).toEqual([["PHY 113", [3], "strips"], ["CHM 122", [3, 2], undefined]]);
});
it("prefers letters that stand on the other lines too", () => {
  const { sheet } = join(readResultText(first.join("\n")), readResultText(first.join("\n").replace("PHY 113", "PHV 113")));
  expect(flat(sheet)).toContain("PHY 113 3C");
  expect(oddCode(readResultText(first.join("\n").replace("PHY 113", "PHV 113")))).toBe(false);
  expect(oddCode(readResultText([...first, "6 | PHV 124 | Modern Physics | 4 | 60 | B"].join("\n")))).toBe(true);
  expect(near("PHY 113", "PHV 113")).toBe(true); expect(near("PHY 113", "CHM 113")).toBe(false);
});
it("lets the printed totals decide between two readings", () => {
  const read = (units: number, total: string) => readResultText(["FIRST SEMESTER", head, first[0], first[1], `3 | PHY 113 | Waves | ${units} | 53 | C`, total].join("\n"));
  const joined = join(read(8, "TOTAL UNITS: 9 | GPA: 4.00"), read(3, "TOTAL UNITS: 9 | GPA: 4.00"));
  expect(joined.doubts).toHaveLength(1);
  expect(settleByTotals(joined)).toEqual([]);
  expect(flat(joined.sheet)).toEqual(["MTH 110 3A", "PHY 111 3B", "PHY 113 3C"]);
  // The sharp copy is wrong this time, and the total says so.
  const other = join(read(3, "TOTAL UNITS: 9 | GPA: 4.00"), read(2, "TOTAL UNITS: 9 | GPA: 4.00"));
  expect(settleByTotals(other)).toEqual([]);
  expect(flat(other.sheet)).toContain("PHY 113 3C");
});
it("uses the average for a grade, and leaves it open when no average is printed", () => {
  const read = (grade: string, total: string) => readResultText(["FIRST SEMESTER", "CODE | TITLE | UNITS | GRADE", "MTH 110 | Algebra | 3 | A", `PHY 111 | Mechanics | 3 | ${grade}`, total].join("\n"));
  const proved = join(read("B", "TOTAL UNITS: 6 | GPA: 4.50"), read("E", "TOTAL UNITS: 6 | GPA: 4.50"));
  expect(settleByTotals(proved)).toEqual([]); expect(flat(proved.sheet)).toContain("PHY 111 3B");
  const open = join(read("B", "TOTAL UNITS: 6"), read("E", "TOTAL UNITS: 6"));
  expect(settleByTotals(open).map((doubt) => doubt.course.code)).toEqual(["PHY 111"]);
});
it("drops a line that only one copy has when the total does not know it", () => {
  const joined = join(readResultText(["FIRST SEMESTER", head, ...first, "6 | GST 119 | Invented | 2 | 60 | B", "TOTAL UNITS: 14"].join("\n")), readResultText(["FIRST SEMESTER", head, ...first, "TOTAL UNITS: 14"].join("\n")));
  expect(settleByTotals(joined)).toEqual([]);
  expect(flat(joined.sheet)).toHaveLength(5);
});
it("counts two of three looks", () => {
  const { sheet, doubts } = join(readResultText("MTH 110 | Algebra | 3 | B\nPHY 111 | Mechanics | 2 | A\nCHM 111 | Chemistry | 3 | C"), readResultText("MTH 110 | Algebra | 3 | E\nPHY 111 | Mechanics | 3 | A\nCHM 111 | Chemistry | 3 | C"));
  expect(vote(doubts, [readResultText("MTH 110 | 3 | B\nPHY 111 | 4 | A\nCHM 111 | 3 | C")]).map((doubt) => doubt.course.code)).toEqual(["PHY 111"]);
  expect(flat(sheet)).toEqual(["MTH 110 3B", "PHY 111 3A", "CHM 111 3C"]);
});
it("notices that a line is missing, but not when the total counts earlier semesters too", () => {
  const page = (total: number) => readResultText(["FIRST SEMESTER", head, ...first.slice(0, 4), "TOTAL UNITS: " + total].join("\n"));
  expect(shortBlocks(page(14)).map(({ read, said }) => [read, said])).toEqual([[11, 14]]);
  expect(shortBlocks(page(11))).toEqual([]); expect(shortBlocks(page(96))).toEqual([]);
});
it("counts a course that was taken twice under the total of its own table", () => {
  const sheet = readResultText(["2025/2026 FIRST SEMESTER", head, "1 | MTH 110 | Algebra | 3 | 31 | F", "2 | PHY 111 | Mechanics | 3 | 61 | B", "3 | MTH 110 | Algebra | 3 | 55 | C", "TOTAL UNITS: 9 | GPA: 2.33"].join("\n"));
  expect(sheet.terms.map((term) => [term.repeated ?? false, term.courses.length])).toEqual([[false, 2], [true, 1]]);
  expect(shortBlocks(sheet)).toEqual([]);
  expect(averages(sheet).total).toEqual({ units: 9, points: 21, average: 2.33 });
  // The page of a transcript goes through plain text once more. Nothing may change on the way.
  const again = readResultText(sheetText(sheet));
  expect(flat(again)).toEqual(flat(sheet)); expect(again.terms.map((term) => [term.session, term.semester, term.printed])).toEqual(sheet.terms.map((term) => [term.session, term.semester, term.printed]));
});
it("gives each table on a page with two of them its own total", () => {
  const sheet = readResultText(["FIRST SEMESTER | SECOND SEMESTER", "CODE | TITLE | UNITS | GRADE | CODE | TITLE | UNITS | GRADE", "MTH 110 | Algebra | 3 | A | MTH 123 | Vectors | 4 | C", "PHY 111 | Mechanics | 2 | B | PHY 124 | Modern | 3 | B", "TOTAL UNITS: 5 | GPA: 4.60 | TOTAL UNITS: 7 | GPA: 3.43"].join("\n"));
  expect(sheet.terms.map((term) => term.printed)).toEqual([{ units: [5], averages: [4.6] }, { units: [7], averages: [3.43] }]);
});
