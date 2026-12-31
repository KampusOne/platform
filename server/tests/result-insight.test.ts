import { expect, it } from "vitest";
import { readResultSource, resultFacts } from "../src/services/read-result";
import { resultChecks, resultInsight, termName } from "../src/lib/result-insight";

const read = (text: string, school: Record<string, number> | null = null) => readResultSource(text, school)!;
const year = `2025/2026 100 LEVEL FIRST SEMESTER
MTH 110 | ALGEBRA | 3 | A
PHY 111 | MECHANICS | 3 | B
CHM 113 | ORGANIC CHEMISTRY | 3 | D
GST 111 | ENGLISH | 2 | B
SECOND SEMESTER
MTH 125 | DIFFERENTIAL EQUATIONS | 3 | E
PHY 124 | MODERN PHYSICS | 4 | B
CHM 124 | ORGANIC CHEMISTRY II | 3 | F
CSC 110 | COMPUTER STUDIES | 3 | A`;

it("says in which class a CGPA stands and what the next one takes", () => {
  // 15+12+6+8+3+16+0+15 = 75 points from 24 units, and (3.5 * 37 - 75) / 13 = 4.19.
  const sheet = read(year);
  expect(sheet.averages.total).toEqual({ units: 24, points: 75, average: 3.13 });
  expect(resultInsight(sheet)).toEqual([
    "Your CGPA of 3.13 stands in Second Class Lower (from 2.40 on the usual 5-point scale).",
    "Second Class Upper starts at 3.50, 0.37 away. With 13 more units, a semester GPA of 4.20 gets you there.",
    "These courses cost you the most points: CHM 124 (F, 3 units, 15 points), MTH 125 (E, 3 units, 12 points) and CHM 113 (D, 3 units, 9 points).",
    "Not passed yet: CHM 124. Passed later with a C, your CGPA would be 3.11 when both attempts count, or 3.50 when the new grade replaces the old one.",
    "Best semester: 2025/2026, 100 level, First semester with 3.73. Weakest: 2025/2026, 100 level, Second semester with 2.62.",
  ]);
});
it("does not promise a class that one semester cannot reach", () => {
  // Twenty courses of 3 units, 8 with C and 12 with D: 144 points from 60 units. (3.5 * 60 - 144) / (5 - 3.5) = 44.
  const insight = resultInsight(read("FIRST SEMESTER\n" + Array.from({ length: 20 }, (_, index) => `MTH ${101 + index} | TITLE | 3 | ${index < 8 ? "C" : "D"}`).join("\n")));
  expect(insight.slice(0, 2)).toEqual(["A GPA of 2.40 is at the level of Second Class Lower (from 2.40 on the usual 5-point scale).", "Second Class Upper starts at 3.50. That takes about 44 more units with nothing but A."]);
});
it("counts every attempt and shows the other way of counting", () => {
  const insight = resultInsight(read("FIRST SEMESTER\nCODE | TITLE | UNITS | SCORE | GRADE\nMTH 110 | ALGEBRA | 3 | 31 | F\nPHY 111 | MECHANICS | 3 | 61 | B\nMTH 110 | ALGEBRA | 3 | 55 | C"));
  expect(insight).toContain("Taken more than once: MTH 110 (F, then C). Every attempt is counted here. If your school counts only the last one, your GPA is 3.50.");
  expect(insight.join(" ")).not.toContain("Not passed yet");
});
it("knows the classes of a polytechnic, and claims none where schools differ", () => {
  expect(resultInsight(read("COM 111 | COMPUTING | 3 | AB\nCOM 112 | DIGITAL | 2 | B\nMTH 111 | LOGIC | 3 | CD\nGNS 101 | ENGLISH | 2 | C"))[0]).toBe("A GPA of 3.00 is at the level of Upper Credit (from 3.00 on the usual 4-point scale).");
  const four = resultInsight(read("MTH 110 | ALGEBRA | 3 | A\nPHY 111 | MECHANICS | 3 | B\nGST 111 | ENGLISH | 2 | C", { A: 4, B: 3, C: 2, D: 1, F: 0 }));
  expect(four.join(" ")).not.toMatch(/Class|Credit/); expect(four[0]).toContain("GST 111 (C, 2 units, 4 points)");
  expect(resultInsight(read("MTH 110 | ALGEBRA | 3 | A\nPHY 111 | MECHANICS | 3 | A\nGST 111 | ENGLISH | 2 | B"))).toEqual(["A GPA of 4.75 is at the level of First Class (from 4.50 on the usual 5-point scale).", "You keep it as long as the next 12 units average at least 4.34.", "Only GST 111 (B, 2 units, 2 points) cost you points."]);
});
it("tells the student what to compare with the page", () => {
  const sheet = read("FIRST SEMESTER\n1 | MTH 110 | ALGEBRA | 3 | A\n2 | PHY 111 | MECHANICS | 3 | B\n4 | GST 111 | ENGLISH | - | C\nTOTAL UNITS: 11");
  expect(resultChecks({ ...sheet, unsure: ["PHY 111"] })).toEqual(["Compare PHY 111 with your result. It was hard to read.", "Line 3 of the table could not be read.", "Not counted yet: GST 111 (unit)."]);
  expect(resultChecks(read("FIRST SEMESTER\nMTH 110 | ALGEBRA | 3 | A\nPHY 111 | MECHANICS | 3 | B\nGST 111 | ENGLISH | 2 | C\nTOTAL UNITS: 11"))).toEqual(["First semester: the page says 11 units, and the courses that could be read add up to 8. A course may be missing."]);
});
it("hands Kira the finished meaning, and a repeated course in the table it was printed in", () => {
  const facts = resultFacts(read(year + "\nTOTAL UNITS: 13"));
  expect(facts).toContain("CGPA over everything above: 3.13 (75 points from 24 units)"); expect(facts).toContain("- Second Class Upper starts at 3.50");
  const twice = resultFacts(read("FIRST SEMESTER\nMTH 110 | ALGEBRA | 3 | F\nPHY 111 | MECHANICS | 3 | B\nMTH 110 | ALGEBRA | 3 | C\nTOTAL UNITS: 9 | GPA: 2.33"));
  expect(twice).toContain("| MTH 110 (taken again) | ALGEBRA | 3 | C |"); expect(twice.match(/\nGPA: /g)).toHaveLength(1); expect(twice).toContain("GPA: 2.33 (21 points from 9 units)"); expect(twice).toContain("so every course was read");
  expect(termName({ session: null, semester: 1, level: null, repeated: true })).toBe("First semester, courses taken again");
});
