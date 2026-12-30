import { describe, expect, it } from "vitest";
import { codesOf, dayOf, levelProblem, levelsOf, printedTime, readTimetableCopy, settle, withMeasuredHours, joinedBoxes } from "./timetable-copy";

const week = (text: string, scope = {}) => readTimetableCopy(text, scope).classes.map((item) => `${item.dayOfWeek} ${item.startsAt}-${item.endsAt} ${item.courseCode || item.title}${item.venue ? " @" + item.venue : ""}${item.lecturer ? " /" + item.lecturer : ""}`);
const slots = (...cells: string[]) => settle(cells.map((cell) => printedTime(cell)!)).map((slot) => `${slot.from / 60}-${slot.to / 60}`);

describe("times, days and levels as they are really printed", () => {
  it("puts every way of writing an hour on the same clock", () => {
    expect(slots("8-9", "9-10", "10-11", "11-12", "12-1", "1-2", "2-3")).toEqual(["8-9", "9-10", "10-11", "11-12", "12-13", "13-14", "14-15"]);
    expect(slots("8.00am – 10.00am", "10.00am – 12.00noon", "12noon-2pm", "2:00 PM - 4:00 PM")).toEqual(["8-10", "10-12", "12-14", "14-16"]);
    expect(slots("0800-0900hrs", "0900-1000hrs", "1300-1400hrs")).toEqual(["8-9", "9-10", "13-14"]);
    expect(slots("8:00", "9:00", "10:00", "12:00", "1:00")).toEqual(["8-9", "9-10", "10-12", "12-13", "13-14"]);
    expect(slots("11-1pm", "1-3pm", "3 to 5")).toEqual(["11-13", "13-15", "15-17"]);
    expect(slots("4-5", "5-6", "6-7", "7-8")).toEqual(["16-17", "17-18", "18-19", "19-20"]);
    expect(slots("6-7", "7-8")).toEqual(["6-7", "7-8"]);
    expect(slots("8:30-9:30", "9:30-10:30")).toEqual(["8.5-9.5", "9.5-10.5"]);
  });
  it("does not take a course, a serial number or a level for a time", () => {
    for (const cell of ["COE 211", "1", "200", "LT 2", "MTH 201/203", "-", "", "BREAK", "100 LEVEL"]) expect(printedTime(cell), cell).toBeNull();
  });
  it("knows days in every shape", () => {
    expect(["MON", "Tues.", "WEDNESDAY", "Thur", "F R I", "Monday 12/01", "Sat"].map(dayOf)).toEqual([1, 2, 3, 4, 5, 1, 6]);
    expect(["MTH 201", "DAY", "LEVEL", "8-9"].map(dayOf)).toEqual([null, null, null, null]);
  });
  it("knows levels in every shape, and never in a course code", () => {
    expect(["200L", "LEVEL 200", "200 level", "Part II", "Year 2", "2nd Year", "ND 2", "HND II"].map((label) => levelsOf(label)[0])).toEqual(["200", "200", "200", "200", "200", "200", "200", "400"]);
    expect(levelsOf("100 & 200 LEVEL")).toEqual(["100", "200"]);
    expect(levelsOf("COE 200")).toEqual([]); expect(levelsOf("GROUP A")).toEqual([]);
  });
  it("finds codes, also when the subject is written once, and leaves rooms alone", () => {
    expect(codesOf("MTH201/203 (LT 201)")).toEqual(["MTH 201", "MTH 203"]);
    expect(codesOf("GST 111, 112")).toEqual(["GST 111", "GST 112"]);
    expect(codesOf("ELA 201")).toEqual([]);
  });
});

describe("a week from a copied page", () => {
  const across = `# DEPARTMENT OF COMPUTER ENGINEERING
| DAY | LEVEL | 8-9 | 9-10 | 10-11 | 11-12 | 12-1 | 1-2 | 2-3 | 3-4 |
|---|---|---|---|---|---|---|---|---|---|
| MON | 100 | MTH 111 | MTH 111 | - | GST 111 | - | - | CHM 113 LAB | CHM 113 LAB |
| MON | 200 | COE 211 (LT 2) | COE 211 (LT 2) | MTH 211 | - | BREAK | - | PHY 211 | - |
| TUE | 100 | - | PHY 111 | - | - | - | - | - | - |
| TUE | 200 | - | - | COE 213 Dr. Okoro | COE 213 Dr. Okoro | - | GST 211 | - | - |`;
  it("reads times across the top and joins boxes that cover several columns", () => {
    expect(week(across, { level: "200" })).toEqual(["1 08:00-10:00 COE 211 @LT 2", "1 10:00-11:00 MTH 211", "1 14:00-15:00 PHY 211", "2 10:00-12:00 COE 213 /Dr. Okoro", "2 13:00-14:00 GST 211"]);
    expect(week(across, { level: "100" })).toHaveLength(4);
  });
  it("says which levels are printed instead of failing without a reason", () => {
    const found = readTimetableCopy(across, { level: "300" });
    expect(found.classes).toEqual([]); expect(found.wrongLevel).toBe(true);
    expect(levelProblem(found.levels, "300")).toBe("This timetable shows 100 and 200 level, not 300. Choose the level and read it again.");
  });
  it("reads a day that is printed once beside its rows", () => {
    expect(week(`DAY | LEVEL | 8-10 | 10-12 | 12-2\nMONDAY | 100L | MTH 101 | - | -\n200L | - | EEE 201 | EEE 203\nTUESDAY | 100L | - | - | PHY 101\n200L | EEE 205 | - | -`, { level: "200" })).toEqual(["1 10:00-12:00 EEE 201", "1 12:00-14:00 EEE 203", "2 08:00-10:00 EEE 205"]);
  });
  it("reads days across the top and joins boxes that run down", () => {
    expect(week(`TIME | MON | TUE | WED | THU | FRI\n8:00-9:00 | ACC 201 | - | BUS 203 | - | ECO 205\n9:00-10:00 | ACC 201 | - | - | - | ECO 205\n10:00-11:00 | - | STA 201 | - | ACC 201 | -\n1:00-2:00 | LUNCH | LUNCH | LUNCH | LUNCH | JUMAT PRAYER\n2:00-3:00 | - | - | ENT 211 | - | -`)).toEqual(["1 08:00-10:00 ACC 201", "2 10:00-11:00 STA 201", "3 08:00-09:00 BUS 203", "3 14:00-15:00 ENT 211", "4 10:00-11:00 ACC 201", "5 08:00-10:00 ECO 205"]);
  });
  it("reads a list, with or without headings", () => {
    expect(week(`DAY | TIME | COURSE CODE | COURSE TITLE | VENUE | LECTURER\nMonday | 8am - 10am | LAW 201 | Nigerian Legal System | Moot Court | Prof. Ada Eze\n | 12 - 2pm | LAW 203 | Contract Law | LT 1 | Dr. Musa\nWednesday | 10:00 - 12:00 | LAW 205 | Constitutional Law | LT 1 | -`)).toEqual(["1 08:00-10:00 LAW 201 @Moot Court /Prof. Ada Eze", "1 12:00-14:00 LAW 203 @LT 1 /Dr. Musa", "3 10:00-12:00 LAW 205 @LT 1"]);
    expect(week(`MONDAY | 8:00 | 10:00 | 200 | COE 211 LT 2\nTUESDAY | 1:00 | 3:00 | 200 | GST 211`, { level: "200" })).toEqual(["1 08:00-10:00 COE 211 @LT 2", "2 13:00-15:00 GST 211"]);
  });
  it("uses the course list below the table for titles and lecturers", () => {
    const copy = readTimetableCopy(`DAY | 8-10 | 10-12 | 12-2\nMON | COE 211 | - | MTH 211\nTUE | - | COE 211 | -\n---\nCOE 211 | Circuit Theory I | Engr. Bello | LT 2 | 3\nMTH 211 | Mathematical Methods | Dr. Ojo`);
    expect(copy.classes[0]).toMatchObject({ title: "Circuit Theory I", lecturer: "Engr. Bello", venue: "LT 2", courseCode: "COE 211" });
    expect(copy.classes[1]).toMatchObject({ title: "Mathematical Methods", lecturer: "Dr. Ojo" });
  });
  it("tells one level from another by the codes when no level is printed", () => {
    const text = `DAY | 8-10 | 10-12 | 12-2\nMON | COE 211 | COE 311 | MTH 211\nTUE | COE 111 | PHY 211 | GST 111\nWED | COE 415 | - | COE 213`, copy = readTimetableCopy(text, { level: "200" });
    expect(copy.classes.map((item) => item.courseCode)).toEqual(["COE 211", "MTH 211", "PHY 211", "GST 111", "COE 213"]); expect(copy.note).toContain("200 level");
  });
  it("keeps only the courses that a student chose", () => {
    expect(week(`DAY | 8-10 | 10-12 | 12-2\nMON | MTH 201/PHY 201 | BIO 201 | -\nTUE | CHM 201 | - | MTH 201`, { courseCodes: ["MTH201", "BIO 201"] })).toEqual(["1 08:00-10:00 MTH 201", "1 10:00-12:00 BIO 201", "2 12:00-14:00 MTH 201"]);
  });
  it("reads one table for each level under its own heading", () => {
    const text = `# 100 LEVEL\nDAY | 8-9 | 9-10 | 10-11\nMON | MTH 101 | - | -\n# 200 LEVEL\nDAY | 8-9 | 9-10 | 10-11\nMON | - | MTH 201 | MTH 201`;
    expect(week(text, { level: "200" })).toEqual(["1 09:00-11:00 MTH 201"]);
  });
  it("marks a row that does not fit its headings and a character nobody can read", () => {
    const copy = readTimetableCopy(`DAY | 8-9 | 9-10 | 10-11 | 11-12\nMON | MTH 101 | -\nTUE | ?HM 101 | - | BIO 101 | -`);
    expect(copy.unsure.map((item) => item.dayOfWeek)).toEqual([1, 2]);
  });
});

describe("pages as students really send them", () => {
  it("a crowded faculty sheet with Year labels, slashes, capacity halls and Jumat", () => {
    expect(week(`# FACULTY OF ENGINEERING
| DAYS | YEAR | 8.00-9.00 | 9.00-10.00 | 10.00-11.00 | 11.00-12.00 | 12.00-1.00 | 1.00-2.00 | 2.00-3.00 | 3.00-4.00 | 4.00-5.00 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| MONDAY | YEAR 2 | EMA281 (1000 LT) | EMA281 (1000 LT) | MEE211/CVE211 (ELT 1) | - | - | - | EEE 211 LAB | EEE 211 LAB | EEE 211 LAB |
| MONDAY | YEAR 3 | - | PRE 371 | PRE 371 | - | - | - | - | - | - |
| FRIDAY | YEAR 2 | ENT201 | ENT201 | - | - | JUMAT | JUMAT | CHE 273 [250 LT] | - | - |`, { level: "200" })).toEqual(["1 08:00-10:00 EMA 281 @1000 LT", "1 10:00-11:00 MEE 211/CVE 211 @ELT 1", "1 14:00-17:00 EEE 211 @LAB", "5 08:00-10:00 ENT 201", "5 14:00-15:00 CHE 273 @250 LT"]);
  });
  it("a polytechnic sheet with single hours as headings", () => {
    expect(week(`DAY | CLASS | 8:00 | 9:00 | 10:00 | 11:00 | 12:00 | 1:00 | 2:00\nMON | ND I | STA 111 | STA 111 | - | COM 112 | BREAK | - | -\nMON | ND II | - | COM 211 | COM 211 | - | BREAK | COM 212 | COM 212`, { level: "200" })).toEqual(["1 09:00-11:00 COM 211", "1 13:00-15:00 COM 212"]);
  });
  it("a sheet with one table for the whole day split by a break column", () => {
    expect(week(`DAY | 8-10 | 10-12 | BREAK | 1-3 | 3-5\nMON | NSC 201 | NSC 203 | B | ANA 201 PRACTICAL | -\nTUE | - | PIO 201 | R | - | GST 211\nWED | NSC 201 | - | E | BCH 201 | -`)).toEqual(["1 08:00-10:00 NSC 201", "1 10:00-12:00 NSC 203", "1 13:00-15:00 ANA 201", "2 10:00-12:00 PIO 201", "2 15:00-17:00 GST 211", "3 08:00-10:00 NSC 201", "3 13:00-15:00 BCH 201"]);
  });
  it("a sheet without any code, only names of subjects", () => {
    expect(week(`TIME | MONDAY | TUESDAY | WEDNESDAY\n8-9 | Anatomy | Physiology | Anatomy\n9-10 | Anatomy | - | Biochemistry (Hall 3)`)).toEqual(["1 08:00-10:00 Anatomy", "2 08:00-09:00 Physiology", "3 08:00-09:00 Anatomy", "3 09:00-10:00 Biochemistry @Hall 3"]);
  });
  it("nothing that looks like a week", () => {
    expect(week("This is a picture of a cat.\nNo timetable here.")).toEqual([]);
    expect(week("COURSE | UNITS | GRADE\nMTH 201 | 3 | A\nPHY 201 | 2 | B")).toEqual([]);
  });
});

describe("the copied table and the measured week together", () => {
  const first = readTimetableCopy(`DAY | 8-9 | 9-10 | 10-11 | 11-12\nMON | MTH 101 | MTH 101 | - | GST 111\nTUE | - | PHY 101 | - | -\nWED | CHM 101 | - | - | -`);
  const hours = (classes: { dayOfWeek: number; startsAt: string; endsAt: string; courseCode: string }[]) => classes.map((item) => `${item.dayOfWeek} ${item.startsAt}-${item.endsAt} ${item.courseCode}`);
  it("is sure where both agree", () => {
    const second = readTimetableCopy(`MON | 8 am | 10 am | - | MTH 101\nMON | 11 am | 12 noon | - | GST 111\nTUE | 9 am | 10 am | - | PHY 101\nWED | 8 am | 9 am | - | CHM 101`);
    expect(withMeasuredHours(first, second)).toMatchObject({ sure: true, warnings: [] });
  });
  it("takes the hours that were measured, and names a class that only one of them saw", () => {
    const second = readTimetableCopy(`MON | 8:00 | 9:00 | - | MTH 101\nMON | 11:00 | 12:00 | - | GST 111\nTUE | 9:00 | 10:00 | - | PHY 101\nWED | 8:00 | 9:00 | - | CHM 101\nFRI | 8:00 | 9:00 | - | BIO 101`), both = withMeasuredHours(first, second);
    expect(hours(both.classes)).toEqual(["1 08:00-09:00 MTH 101", "1 11:00-12:00 GST 111", "2 09:00-10:00 PHY 101", "3 08:00-09:00 CHM 101", "5 08:00-09:00 BIO 101"]);
    expect(both.sure).toBe(false); expect(both.warnings).toEqual(["Look at these again: Friday 08:00 to 09:00, BIO 101."]);
  });
  it("keeps the day of the copy when the two put a class on different days, and says so", () => {
    const both = withMeasuredHours(first, readTimetableCopy(`MON | 8:00 | 10:00 | - | MTH 101\nMON | 11:00 | 12:00 | - | GST 111\nWED | 10:00 | 11:00 | - | PHY 101\nWED | 8:00 | 9:00 | - | CHM 101`));
    expect(hours(both.classes)).toEqual(["1 08:00-10:00 MTH 101", "1 11:00-12:00 GST 111", "2 10:00-11:00 PHY 101", "3 08:00-09:00 CHM 101"]);
    expect(both.warnings).toEqual(["Look at these again: Tuesday 10:00 to 11:00, PHY 101."]);
  });
  it("asks for a check when nothing was measured", () => {
    expect(withMeasuredHours(first, null)).toMatchObject({ sure: false, warnings: ["Compare the hours with your paper before you save."] });
  });

  it("says where two classes may share one box", () => {
    const box = (dayOfWeek: number, startsAt: string, endsAt: string, title: string) => ({ dayOfWeek, startsAt, endsAt, title });
    const week = [box(1, "12:00", "13:00", "CVE211"), box(2, "08:00", "10:00", "PRE211"), box(3, "08:00", "10:00", "MEE211/GET207"), box(4, "13:00", "15:00", "MEE211/ GET207")];
    expect(joinedBoxes(week)).toEqual([]);
    // CVE 211 also stands alone, so this is not one course with two names, whether or not a stroke was read between them.
    for (const title of ["GST212 CVE211", "GST212/CVE211"]) expect(joinedBoxes([...week, box(3, "15:00", "18:00", title)])).toEqual(["Look at Wednesday 15:00 to 18:00 again: GST 212 and CVE 211 may be two classes, one after the other."]);
    // Nothing joins the names. A box of one hour cannot hold two classes in a row.
    expect(joinedBoxes([box(5, "09:00", "11:00", "ACC 201 BUS 203")])).toHaveLength(1);
    expect(joinedBoxes([box(5, "09:00", "10:00", "ACC 201 BUS 203"), box(5, "10:00", "12:00", "MTH 201/203"), box(5, "12:00", "14:00", "Anatomy practical")])).toEqual([]);
  });
});
