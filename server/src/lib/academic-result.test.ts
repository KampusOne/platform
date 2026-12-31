import { describe, expect, it } from "vitest";
import { averages, looksLikeResult, readResultText, type ResultSheet } from "./academic-result";

const show = (sheet: ResultSheet) => sheet.terms.map((term) => `[${term.session ?? ""} ${term.level ?? ""} s${term.semester ?? "?"}] ` + term.courses.map((course) => `${course.code}:${course.units ?? "?"}${course.grade ?? "?"}${course.score !== null ? "/" + course.score : ""}`).join(" ")).join(" || ");
/** name, the page as text, what must be read, the average worked out from it */
const layouts: [string, string, string, number | null][] = [
  ["numbers without a heading, two semesters, and a printed CGPA that is wrong", `2023/2024
100 LEVEL
FIRST SEMESTER
MTH 110 | ALGEBRA AND TRIGONOMETRY | 3 | B
MTH 112 | CALCULUS AND REAL ANALYSIS | 3 | C
PHY 111 | MECHANICS THERMAL PHYSICS | 3 | A
GST 111 | USE OF ENGLISH I | 2 | A
SECOND SEMESTER
MTH 125 | DIFFERENTIAL EQUATIONS | 3 | C
PHY 124 | ELECTROMAGNETISM | 4 | B
CHM 122 | ORGANIC CHEMISTRY I | 3 | F
CGPA: 4.75`, "[2023/2024 100 s1] MTH 110:3B MTH 112:3C PHY 111:3A GST 111:2A || [2023/2024 100 s2] MTH 125:3C PHY 124:4B CHM 122:3F", 3.38],
  ["courses across the page with units in the row below", `THIRD YEAR FIRST SEMESTER 2024/2025
COURSE | EEE 311 | EEE 313 | EEE 315 | MEE 311 | ENS 301 | EMA 381
CU | 3 | 2 | 3 | 2 | 2 | 3
SCORE | 64 | 71 | 48 | 55 | 39 | 81
GRADE | B | A | D | C | F | A`, "[2024/2025 300 s1] EEE 311:3B/64 EEE 313:2A/71 EEE 315:3D/48 MEE 311:2C/55 ENS 301:2F/39 EMA 381:3A/81", 3.27],
  ["courses across the page without any label", `MTH110 | PHY111 | CHM111 | GST111
3 | 3 | 3 | 2
B | A | C | A`, "[  s?] MTH 110:3B PHY 111:3A CHM 111:3C GST 111:2A", 4.18],
  ["every column of a full table, headings lost", `1 | CSC 201 | COMPUTER PROGRAMMING I | 3 | 67 | B | 4 | 12
2 | CSC 203 | DISCRETE STRUCTURES | 2 | 72 | A | 5 | 10
3 | MAT 201 | MATHEMATICAL METHODS I | 3 | 45 | D | 2 | 6
4 | GST 201 | NIGERIAN PEOPLES AND CULTURE | 2 | 38 | F | 0 | 0`, "[  s?] CSC 201:3B/67 CSC 203:2A/72 MAT 201:3D/45 GST 201:2F/38", 2.8],
  ["the unit after the grade", `ACC 101 | PRINCIPLES OF ACCOUNTING | B | 3
ECO 101 | PRINCIPLES OF ECONOMICS | A | 3
BUS 101 | INTRODUCTION TO BUSINESS | C | 2
GST 101 | USE OF ENGLISH | A | 2`, "[  s?] ACC 101:3B ECO 101:3A BUS 101:2C GST 101:2A", 4.3],
  ["the unit before the code", `3 | ACC 101 | PRINCIPLES OF ACCOUNTING | B
3 | ECO 101 | PRINCIPLES OF ECONOMICS | A
2 | BUS 101 | INTRODUCTION TO BUSINESS | C
2 | GST 101 | USE OF ENGLISH | A`, "[  s?] ACC 101:3B ECO 101:3A BUS 101:2C GST 101:2A", 4.3],
  ["plain lines read on a phone", `MTH201 Calculus 3 B
PHY 201 Modern Physics 2 A
CHM201 Physical Chemistry 1 3 C
GST 211 Vitamin Studies 2 D`, "[  s?] MTH 201:3B PHY 201:2A CHM 201:3C GST 211:2D", 3.5],
  ["units in brackets", `MTH 110 (3) B
PHY 111 (3) A
GST 111 (2) C`, "[  s?] MTH 110:3B PHY 111:3A GST 111:2C", 4.13],
  ["mark and letter in one cell", `COURSE | TITLE | CU | RESULT
BCH 201 | GENERAL BIOCHEMISTRY I | 3 | 67B
BCH 203 | GENERAL BIOCHEMISTRY II | 2 | 71 A
MCB 201 | GENERAL MICROBIOLOGY | 3 | 52 (C)`, "[  s?] BCH 201:3B/67 BCH 203:2A/71 MCB 201:3C/52", 3.88],
  ["a core and elective column that looks like grades", `LAW 201 | LEGAL METHODS | 4 | C | 21 | 40 | 61 | B
LAW 203 | NIGERIAN LEGAL SYSTEM | 4 | C | 25 | 50 | 75 | A
LAW 205 | LAW OF CONTRACT | 4 | C | 25 | 30 | 55 | C
PHL 201 | LOGIC | 2 | E | 10 | 32 | 42 | E`, "[  s?] LAW 201:4B/61 LAW 203:4A/75 LAW 205:4C/55 PHL 201:2E/42", 3.57],
  ["text cut out of a PDF, one cell on every line", `Statement of Result
2022/2023 Session First Semester
CHM 211
Organic Chemistry II
3
58
C
CHM 213
Analytical Chemistry
2
66
B
MTH 211
Set Theory
3
81
A

Total Units: 8`, "[2022/2023  s1] CHM 211:3C/58 CHM 213:2B/66 MTH 211:3A/81", 4],
  ["two semesters side by side", `FIRST SEMESTER | SECOND SEMESTER
CODE | UNIT | GRADE | CODE | UNIT | GRADE
MTH 110 | 3 | B | MTH 125 | 3 | C
PHY 111 | 3 | A | PHY 124 | 4 | B
CHM 111 | 3 | D | CHM 122 | 3 | F`, "[  s1] MTH 110:3B PHY 111:3A CHM 111:3D || [  s2] MTH 125:3C PHY 124:4B CHM 122:3F", 3.05],
  ["polytechnic letters", `COM 111 | INTRODUCTION TO COMPUTING | 3 | AB
COM 112 | DIGITAL ELECTRONICS | 3 | B
MTH 111 | LOGIC AND LINEAR ALGEBRA | 2 | CD
GNS 101 | USE OF ENGLISH | 2 | A`, "[  s?] COM 111:3AB COM 112:3B MTH 111:2CD GNS 101:2A", 3.33],
  ["a four point university that prints what a grade is worth", `CODE | TITLE | CREDIT UNITS | GRADE | GRADE POINT | QP
SEN 201 | SOFTWARE ENGINEERING | 3 | A | 4.0 | 12.0
SEN 203 | ALGORITHMS | 3 | B | 3.0 | 9.0
GST 203 | PEACE STUDIES | 2 | C | 2.0 | 4.0`, "[  s?] SEN 201:3A SEN 203:3B GST 203:2C", 3.13],
  ["scores without letters", `STA 201 | PROBABILITY | 3 | 71
STA 203 | STATISTICAL INFERENCE | 3 | 44
STA 205 | COMPUTING | 2 | 63`, "[  s?] STA 201:3A/71 STA 203:3E/44 STA 205:2B/63", 3.25],
  ["a course that still waits for its grade", `CSC 301 | COMPILERS | 3 | A
CSC 303 | OPERATING SYSTEMS | 3 | NR
CSC 305 | NETWORKS | 3 | B
CSC 307 | SIWES | 6 | A`, "[  s?] CSC 301:3A CSC 303:3? CSC 305:3B CSC 307:6A", 4.75],
];
describe("reading a result", () => {
  it.each(layouts)("understands %s", (_name, page, courses, average) => {
    const sheet = readResultText(page);
    expect(show(sheet)).toBe(courses);
    expect(averages(sheet).total.average).toBe(average);
  });
  it("never takes the worth of a grade for the units", () => {
    const sheet = readResultText("MTH 110 | ALGEBRA | B | 4\nPHY 111 | MECHANICS | A | 5\nCHM 111 | CHEMISTRY | D | 2\nGST 111 | ENGLISH | C | 3");
    expect(sheet.terms[0]!.courses.every((course) => course.units === null)).toBe(true);
    const sums = averages(sheet);
    expect(sums.total.average).toBeNull();
    expect(sums.missing).toHaveLength(4);
    expect(sums.missing[0]).toEqual({ code: "MTH 110", needs: "unit" });
  });
  it("reads one student from a class list and says when nobody said which", () => {
    const page = `S/N | MATRIC NO | NAME | MTH110 | PHY111 | CHM111 | GST111
 | | UNITS | 3 | 3 | 3 | 2
1 | ENG2301 | ADE A | 67B | 45D | 71A | 50C
2 | ENG2302 | BOLA B | 72A | 61B | 39F | 66B
3 | ENG2303 | CHIDI C | 40E | 55C | 58C | 70A`;
    expect(show(readResultText(page, 2))).toBe("[  s?] MTH 110:3A/72 PHY 111:3B/61 CHM 111:3F/39 GST 111:2B/66");
    expect(readResultText(page).classList).toBe(true);
    expect(show(readResultText("COURSE | MTH 110 | PHY 111 | CHM 111\nUNITS | 3 | 3 | 2\n64 | B | - | 71A", 64))).toBe("[  s?] MTH 110:3B PHY 111:3? CHM 111:2A/71");
  });
  it("uses the school's own scale before any other", () => {
    const sheet = readResultText("MTH 110 | ALGEBRA | 3 | A\nPHY 111 | MECHANICS | 3 | B\nGST 111 | ENGLISH | 2 | C");
    expect(averages(sheet, { A: 4, B: 3, C: 2, D: 1, F: 0 })).toMatchObject({ scale: 4, total: { average: 3.13, units: 8 } });
    expect(averages(sheet)).toMatchObject({ scale: 5, total: { average: 4.13 } });
  });
  it("tells a result from a timetable and from ordinary text", () => {
    expect(looksLikeResult(layouts[0]![1])).toBe(true);
    expect(looksLikeResult("MTH 110 Mon 8:00-10:00 LT1\nPHY 111 Tue 10:00-12:00 LT2\nCHM 111 Wed 12:00-1:00 LAB\nGST 111 Fri 8:00-9:00")).toBe(false);
    expect(looksLikeResult("Read the notes for MTH 110, PHY 111 and CHM 111 before Friday.")).toBe(false);
  });
  it("counts a course with two names once", () => {
    expect(show(readResultText("EEE 211/GET 201 | APPLIED ELECTRICITY | 3 | B\nMEE211 / GET207 | MECHANICS | 3 | A\nMTH 201/203 | MATHS | 2 | C"))).toBe("[  s?] EEE 211:3B MEE 211:3A MTH 201:2C");
  });
  it("keeps every line of a course that was taken more than once", () => {
    const sheet = readResultText("CODE | TITLE | UNITS | SCORE | GRADE\nMTH 110 | ALGEBRA | 3 | 31 | F\nPHY 111 | MECHANICS | 3 | 61 | B\nMTH 110 | ALGEBRA | 3 | 38 | F\nMTH 110 | ALGEBRA | 3 | 52 | C");
    expect(sheet.terms.map((term) => [term.repeated ?? false, ...term.courses.map((course) => course.code + course.grade)])).toEqual([[false, "MTH 110F", "PHY 111B"], [true, "MTH 110F"], [true, "MTH 110C"]]);
    expect(averages(sheet).total).toMatchObject({ units: 12 });
    // A slip and its summary print the same mark twice. That is still one course.
    expect(readResultText("MTH 110 | ALGEBRA | 3 | 72 | A\nPHY 111 | MECHANICS | 3 | 61 | B\n\nMTH 110 | 3 | 72 | A").terms.flatMap((term) => term.courses)).toHaveLength(2);
  });
  it("knows codes that are also ordinary words", () => {
    expect(show(readResultText("1 | AGE 111 | FARM POWER | 2 | B\n2 | MAR 201 | MARINE SCIENCE | 3 | A\n3 | SET 302 | SURVEYING | 2 | C"))).toBe("[  s?] AGE 111:2B MAR 201:3A SET 302:2C");
    expect(readResultText("MTH 110 | ALGEBRA | 3 | A\nPRINTED ON 12 MAR 2026 AT 10:15\nAGE 21").terms.flatMap((term) => term.courses)).toHaveLength(1);
  });
  it("puts signs right that a camera confuses", () => {
    expect(show(readResultText("MTH 1l0 | ALGEBRA | 3 | A\n6ST 111 | ENGLISH | 2 | B\nPHY 1O9 | PRACTICAL | 2 | A"))).toBe("[  s?] MTH 110:3A GST 111:2B PHY 109:2A");
  });
  it("says which printed number was skipped", () => {
    const page = (numbers: number[]) => readResultText(numbers.map((number) => `${number} | MTH ${110 + number} | TITLE | 3 | A`).join("\n")).holes;
    expect(page([1, 2, 4, 5, 7])).toEqual([3, 6]); expect(page([1, 2, 3, 4])).toEqual([]);
    expect(page([2, 3, 4, 5])).toEqual([1]);
    // Units in front of the code are not serial numbers.
    expect(readResultText("3 | MTH 110 | TITLE | A\n2 | GST 111 | TITLE | B\n3 | PHY 111 | TITLE | C\n1 | ENG 101 | TITLE | A").holes).toEqual([]);
  });
  it("remembers under which semester a total is printed", () => {
    const sheet = readResultText("2025/2026 FIRST SEMESTER\nMTH 110 | ALGEBRA | 3 | A\nTNU: 3 GPA: 5.00 CTNU: 3 CGPA: 5.00\nSECOND SEMESTER\nMTH 123 | VECTORS | 4 | C\nTNU: 4 GPA: 3.00 CTNU: 7 CGPA: 3.86");
    expect(sheet.terms.map((term) => term.printed)).toEqual([{ units: [3], averages: [5] }, { units: [4], averages: [3] }]);
  });
});
