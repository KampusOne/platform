/**
 * Reads any school's result from plain text: a photo that was copied out by the
 * vision model, the text of a PDF, or text read on the phone. The model only
 * copies what is printed. Which number is the unit, which letter is the grade
 * and what the average is are decided here, where it can be tested.
 *
 * It never uses a printed GPA or CGPA. The average is always worked out from
 * the units and grades of the courses.
 */
export type ResultCourse = {
  code: string; title: string; units: number | null; grade: string | null; score: number | null;
  /** The grade was worked out from the score because no letter is printed. */
  fromScore?: boolean;
};
export type ResultTerm = {
  session: string | null; semester: 1 | 2 | 3 | null; level: number | null; courses: ResultCourse[];
  /** The same courses taken again. The page prints them in the same table, and every attempt counts. */
  repeated?: true;
  /** The totals printed under this semester. They only serve to check the reading. */
  printed?: { units: number[]; averages: number[] };
};
export type ResultSheet = {
  terms: ResultTerm[];
  /** What each grade is worth, when the page itself prints it. */
  points: Record<string, number>;
  /** Totals of units printed on the page. They only serve to check the reading. */
  printedUnits: number[];
  /** Averages printed on the page. They only serve to check the reading too, and are never shown. */
  printedAverages: number[];
  /** Printed serial numbers that no line was read for, such as 4 between 3 and 5. */
  holes: number[];
  /** Several students share the page and nobody said which row to read. */
  classList: boolean;
};
type Cell = { text: string; number: number | null; grade: string | null; score: number | null };
type Row = { table: number; line: number; term: ResultTerm; code: string; before: Cell[]; cells: Cell[]; inline: number | null; roles: Role[] | null };
type Role = "code" | "title" | "units" | "score" | "grade" | "point" | "quality" | "status" | "serial" | "other";

const fivePoint: Record<string, number> = { A: 5, B: 4, C: 3, D: 2, E: 1, F: 0 };
const polytechnic: Record<string, number> = { A: 4, AB: 3.5, B: 3.25, BC: 3, C: 2.75, CD: 2.5, D: 2.25, E: 2, F: 0 };
const notCourses = new Set("LEVEL LEVELS YEAR YR PAGE ROOM HALL BLOCK TEL PHONE DATE NO NOS REG REGNO TOTAL SUM UNIT UNITS CREDIT CREDITS GPA CGPA GP WGP CGP TGP TNU TCU TCE TCR TUR TUP TLU CTNU SESSION SEMESTER PART CLASS SERIAL JAMB OF AND TO AT BY FOR THE JUNE JULY SEPT SCORE MARK MARKS GRADE POINT POINTS PMB CODE CODES NAME STATE LGA MATRIC MATNO UPTO FROM ABOVE BELOW OVER".split(" "));
/** Words in a sentence, but course codes somewhere: AGE is agricultural engineering, MAR is marine science. They count when they stand where a code stands. */
const seldom = new Set("AGE MAR SET SEM IN AS IS ID JAN FEB APR MAY JUN JUL AUG SEP OCT NOV DEC MON TUE WED THU FRI SAT SUN BOX VOL SEX".split(" "));
const codeSource = "(?:([A-Z]{2,8})-)?([A-Z]{2,8})[ ._-]{0,3}(\\d{3,4})(?:\\.\\d)?([A-Z]{0,2})(?![A-Z0-9])";
const heads: [Role, RegExp][] = [
  ["code", /^(?:course|subject)?\s*(?:code|codes|no\.?|number|num)$|^courses?$|^c\/code$|^subjects?$/],
  ["title", /title|description|course name|name of course|subject name|courses? offered/],
  ["quality", /quality|weighted|w\.?g\.?p|q\.?p|t\.?g\.?p|unit\s*x|cu\s*[x*]|total\s*(?:grade\s*)?points?|^(?:cp|tp|wp|px)$|c\.?g\.?p\b|points? earned|gp\s*x/],
  ["point", /grade\s*points?|^g\.?p\.?$|^points?$|^pts?$|^gpt$|^g\/p$|^p$/],
  ["units", /units?|credits?|^c\.?\s*u\.?r?$|^c\.?h\.?$|^cr\.?(?:\s*hrs?)?$|hours?|^hrs?$|^load$|^u$|^lu$|^cl$|^wt$|weight/],
  ["grade", /^(?:letter\s*)?grades?$|^gr\.?$|^grd$|^lg$|^l\/grade$|^remarks?$|^results?$/],
  ["score", /scores?|marks?|total|exams?|percent|^%$|^ca$|c\.a|test|assessment|^ex$/],
  ["status", /status|type|category|core|^c\/e$|elective/],
  ["serial", /^s\/?\s*n(?:o|\/o)?\.?$|^no\.?$|^#$|serial/],
];

const clean = (text: string) => text.replace(/[\u00a0\u2000-\u200b]/g, " ").replace(/[‐‑‒–—−]/g, "-").replace(/[*_`]{1,3}/g, "").trim();
const letter = (text: string) => /^(?:AB|BC|CD|DE|[A-F][+-]?)$/.test(text) ? text : null;
/** Letters that say a course has no grade yet. They count for nothing and are never guessed. */
const pending = /^(?:NR|AR|ABS|AE|INC|I|IP|W|WD|NA|N\/A|NG|P|PASS|S|US|EX|EXM|MAL|DNW|Q|SICK|PENDING|AWAITING)$/;
function cell(raw: string): Cell {
  const text = clean(raw).replace(/^[-.]+$/, ""), upper = text.toUpperCase().replace(/\s+/g, " ");
  const plain = /^\+?(\d{1,4}(?:\.\d{1,2})?)\s*%?$/.exec(upper);
  if (plain) return { text, number: Number(plain[1]), grade: null, score: null };
  // One cell may hold the mark and the letter: 67B, 67 B, 67 (B), B 67, B(67).
  const both = /^(\d{1,3}(?:\.\d{1,2})?)\s*[/,(-]?\s*(AB|BC|CD|[A-F][+-]?)\)?$/.exec(upper) ?? null;
  if (both) return { text, number: null, grade: both[2]!, score: Number(both[1]) };
  const turned = /^(AB|BC|CD|[A-F][+-]?)\s*[/,(-]?\s*(\d{1,3}(?:\.\d{1,2})?)\)?$/.exec(upper);
  if (turned) return { text, number: null, grade: turned[1]!, score: Number(turned[2]) };
  const unit = /^(\d{1,2})\s*(?:UNITS?|CU|CRS?|CREDITS?|HRS?|C\.U\.?)$/.exec(upper);
  if (unit) return { text, number: Number(unit[1]), grade: null, score: null };
  return { text, number: null, grade: letter(upper.replace(/[*#.]+$/, "").replace(/^"|"$/g, "")), score: null };
}
const asDigit: Record<string, string> = { O: "0", Q: "0", I: "1", L: "1", S: "5", Z: "2", B: "8" }, asLetter: Record<string, string> = { 0: "O", 1: "I", 5: "S", 6: "G", 7: "T", 8: "B" };
/** A phone reads "MTH 1l0" and "6ST 111". The signs are put right without moving anything, so every position stays the same. */
const mended = (text: string) => text.toUpperCase()
  .replace(/(?<![A-Z0-9])([A-Z]{2,4}[ ._-]?)([0-9OQILSZB]{3})(?![A-Z0-9])/g, (whole, name: string, digits: string) => (digits.match(/\d/g) ?? []).length >= 2 ? name + digits.replace(/\D/g, (sign) => asDigit[sign]!) : whole)
  .replace(/(?<![A-Z0-9])([A-Z0-9]{3})(?=[ ._-]?\d{3}(?![A-Z0-9]))/g, (name) => (name.match(/[A-Z]/g) ?? []).length === 2 && !/^(?:1ST|2ND|3RD|\dTH)$/.test(name) ? name.replace(/\d/, (sign) => asLetter[sign] ?? sign) : name);
/** "EEE211/GET201" is one course under two names, and "MTH 201/203" too. The first name is kept. */
const otherName = /^\s*\/\s*(?:(?:[A-Z]{2,8}-)?[A-Z]{2,8}[ ._-]{0,3})?\d{3,4}[A-Z]{0,2}(?![A-Z0-9])/;
function codesIn(text: string) {
  const found: { code: string; from: number; to: number; inline: number | null }[] = [], source = mended(text);
  for (const match of source.matchAll(new RegExp("(?<![A-Z0-9])" + codeSource, "g"))) {
    const [whole, , prefix, digits, tail] = match as unknown as [string, string | undefined, string, string, string];
    if (match.index < (found.at(-1)?.to ?? 0) || notCourses.has(prefix) || /^(?:19|20)\d\d$/.test(digits) && !/^[A-Z]{3}$/.test(prefix)) continue;
    let to = match.index + whole.length, inline: number | null = null;
    if (seldom.has(prefix)) {
      const cellStart = source.lastIndexOf("|", match.index) + 1, cellEnd = source.indexOf("|", to), alone = source.includes("|") && !source.slice(cellStart, match.index).trim() && !source.slice(to, cellEnd < 0 ? undefined : cellEnd).trim();
      if (!alone && !(/^\s*(?:\d{1,3}[.)]?\s+)?$/.test(source.slice(0, match.index)) && /\s\d{1,3}\s*[A-F]?\s*$/.test(source.slice(to)))) continue;
    }
    to += otherName.exec(source.slice(to))?.[0].length ?? 0;
    const units = /^\s*[([{]\s*(\d{1,2})\s*(?:UNITS?|CU|CR|CREDITS?|HRS?|U)?\s*[)\]}]/.exec(text.toUpperCase().slice(to));
    if (units && Number(units[1]) <= 30) { inline = Number(units[1]); to += units[0].length; }
    found.push({ code: prefix + " " + digits + tail, from: match.index, to, inline });
  }
  return found;
}
/** The course codes on one line, each course once. */
export const codesOnLine = (line: string) => codesIn(line).map((found) => found.code);
const word: Record<string, 1 | 2 | 3> = { first: 1, "1st": 1, harmattan: 1, alpha: 1, second: 2, "2nd": 2, rain: 2, omega: 2, third: 3, "3rd": 3, summer: 3 };
const years: Record<string, number> = { one: 100, two: 200, three: 300, four: 400, five: 500, six: 600, first: 100, second: 200, third: 300, fourth: 400, fifth: 500, sixth: 600, "1": 100, "2": 200, "3": 300, "4": 400, "5": 500, "6": 600 };
/** Session, semester and level from a heading. Two semesters on one line belong to tables side by side. */
function heading(text: string) {
  const lower = text.toLowerCase();
  const semesters = [...lower.matchAll(/\b(first|1st|second|2nd|third|3rd|harmattan|rain|alpha|omega|summer)\s+(?:semester|sem)\b/g)].map((m) => word[m[1]!]!);
  for (const m of lower.matchAll(/\bsem(?:ester)?\s*[:.-]?\s*(one|two|three|i{1,3}|[123])\b/g)) semesters.push(({ one: 1, two: 2, three: 3, i: 1, ii: 2, iii: 3, "1": 1, "2": 2, "3": 3 } as Record<string, 1 | 2 | 3>)[m[1]!]!);
  const session = /\b((?:19|20)\d\d)\s*[/-]\s*((?:19|20)?\d\d)\b/.exec(lower);
  const level = /\b([1-9]00)\s*(?:level|lvl|l)\b|\blevel\s*[:.-]?\s*([1-9]00)\b/.exec(lower), year = /\b(?:year|yr|part)\s*[:.-]?\s*(one|two|three|four|five|six|[1-6])\b|\b(first|second|third|fourth|fifth|sixth)\s+year\b/.exec(lower);
  return {
    semesters: [...new Set(semesters)],
    session: session ? session[1] + "/" + (session[2]!.length === 2 ? session[1]!.slice(0, 2) + session[2] : session[2]) : null,
    level: level ? Number(level[1] ?? level[2]) : year ? years[year[1] ?? year[2]!] ?? null : null,
  };
}
const roleOf = (text: string): Role => { const plain = clean(text).toLowerCase().replace(/[:?]+$/, "").replace(/\s+/g, " "); for (const [role, test] of heads) if (test.test(plain)) return role; return "other"; };
const split = (line: string) => {
  if (line.includes("|")) { const cells = line.split("|"); if (!cells[0]!.trim()) cells.shift(); if (cells.length && !cells.at(-1)!.trim()) cells.pop(); return cells.map((part) => part.trim()); }
  return line.split(/\t+| {2,}/).map((part) => part.trim()).filter(Boolean);
};
/** The end of a line of plain text holds its numbers and grade. What stands before them is the title. */
function loose(text: string) {
  const words = clean(text).replace(/\s+/g, " ").split(" ").filter(Boolean), tail: string[] = [];
  while (words.length) {
    const last = words.at(-1)!, value = cell(last);
    if (value.number === null && !value.grade && !pending.test(last.toUpperCase()) && last !== "-") break;
    // "Vitamin A" or "Programming in C" alone at the end is a title, not a grade, when no number stands beside it.
    if (value.grade && !tail.length && words.length > 1 && !/\d/.test(words.at(-2)!) && !/^[A-F]$/.test(last)) break;
    tail.unshift(words.pop()!);
  }
  return [words.join(" "), ...tail];
}

export function readResultText(source: string, serial: number | null = null): ResultSheet {
  const lines = source.replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/\u00a0/g, " ").trimEnd());
  const terms: ResultTerm[] = [], rows: Row[] = [], printedUnits: number[] = [], printedAverages: number[] = [], pointsSeen: Record<string, number> = {};
  const totals: { side: number; term: ResultTerm; units?: number; average?: number }[] = [];
  let session: string | null = null, level: number | null = null, semesters: (1 | 2 | 3 | null)[] = [null], roles: Role[] | null = null, table = 0, students = 0, classList = false;
  const termFor = (side: number) => {
    const semester = semesters.length > 1 ? semesters[Math.min(side, semesters.length - 1)]! : semesters[0]!;
    const same = terms.find((term) => term.session === session && term.semester === semester && term.level === level);
    if (same) return same;
    const next: ResultTerm = { session, semester, level, courses: [] };
    terms.push(next);
    return next;
  };
  const across = (term: ResultTerm, courses: ResultCourse[], parts: string[], label: string) => {
    const values = parts.map(cell), role = label ? roleOf(label) : "other", filled = values.filter((value) => value.text);
    if (!filled.length) return false;
    const numbers = values.filter((value) => value.number !== null), letters = values.filter((value) => value.grade);
    const small = numbers.length >= Math.max(1, filled.length * 0.6) && numbers.every((value) => Number.isInteger(value.number) && value.number! >= 0 && value.number! <= 12);
    const untouched = courses.every((course) => course.units === null);
    if (role === "units" || (role === "other" && small && untouched && !letters.length)) courses.forEach((course, n) => { course.units ??= values[n]?.number ?? null; });
    else if (role === "point") courses.forEach((course, n) => { if (course.grade && values[n]?.number != null) pointsSeen[course.grade] ??= values[n]!.number!; });
    else if (role === "quality" || role === "status" || role === "serial" || role === "title") return true;
    else if (letters.length || role === "grade") courses.forEach((course, n) => { course.grade ??= values[n]?.grade ?? null; course.score ??= values[n]?.score ?? null; });
    else if (role === "score" || numbers.length) courses.forEach((course, n) => { course.score ??= values[n]?.number ?? null; });
    else return false;
    void term;
    return true;
  };

  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    if (!line.trim() || /^[\s|:=-]+$/.test(line)) continue;
    const codes = codesIn(line), parts = split(line);
    if (!codes.length || codes.length === 1 && /\bC?GPA\b/i.test(line)) {
      const found = [...line.matchAll(/\b(c?)gpa\b[^\d\n]{0,14}(\d\.\d{1,2})(?!\d)/gi)], own = found.filter((item) => !item[1]);
      printedAverages.push(...found.map((item) => Number(item[2])));
      own.slice(0, semesters.length > 1 ? semesters.length : 1).forEach((item, side) => totals.push({ side, term: termFor(side), average: Number(item[2]) }));
    }
    if (!codes.length) {
      const found = heading(line);
      if (found.session || found.level || found.semesters.length) {
        if (found.session) session = found.session;
        if (found.level) level = found.level;
        if (found.semesters.length) semesters = found.semesters;
        else if (found.session) semesters = [null];
        roles = null; table++;
      }
      const sums = [...line.matchAll(/\b(?:total\s*(?:number\s*of\s*)?(?:credit\s*)?units?|tnu|tcu|tur|tlu|units?\s*(?:registered|taken|offered)|credit\s*load|total\s*credits?(?:\s*(?:units?|load|registered))?)\b[^\d]{0,24}(\d{1,3})\b/gi)];
      printedUnits.push(...sums.map((item) => Number(item[1])));
      // Under two tables side by side stand two totals. Otherwise the first one is this semester's, and the next one may count everything so far.
      sums.slice(0, semesters.length > 1 ? semesters.length : 1).forEach((item, side) => totals.push({ side, term: termFor(side), units: Number(item[1]) }));
      const names = parts.map(roleOf), known = names.filter((name) => name !== "other");
      if (parts.length > 1 && new Set(known).size >= 2) { roles = names; table++; }
      continue;
    }
    // Courses run across the page: one line of codes, their units and grades in the lines below.
    const filled = parts.filter(Boolean), first = parts.findIndex((part) => codesIn(part).length), codeCells = parts.filter((part) => codesIn(part).length === 1 && codesIn(part)[0]!.to - codesIn(part)[0]!.from >= clean(part).length - 6);
    if (codes.length >= 3 && (codeCells.length >= Math.max(3, filled.length - first - 6) || !line.includes("|") && codes.length >= 4 && line.replace(new RegExp(codeSource, "gi"), "").replace(/[\s()[\]\d,;:|-]/g, "").length < 12)) {
      const list = codeCells.length >= 3 ? parts.map((part, index) => ({ index, ...(codesIn(part)[0] ?? { code: "", inline: null }) })).filter((item) => item.code) : codes.map((item, index) => ({ index, ...item }));
      const term = termFor(0), courses: ResultCourse[] = list.map((item) => ({ code: item.code, title: "", units: item.inline, grade: null, score: null }));
      let used = 0, reading = true;
      while (reading && at + 1 < lines.length) {
        const next = lines[at + 1]!;
        if (!next.trim() || /^[\s|:=-]+$/.test(next)) { at++; continue; }
        const cells = split(next);
        // An empty first cell looks like the border of the table. The line of codes shows which it is.
        if (cells.length === parts.length - 1 && /^\s*\|/.test(next) && !/^\s*\|/.test(line)) cells.unshift("");
        // A short matric number such as ENG2301 stands before the courses. It is not a course.
        if (codesIn(next).length && (first <= 0 || cells.length < parts.length - 1 || cells.slice(list[0]!.index).some((part) => codesIn(part).length))) break;
        const label = first > 0 ? cells.slice(0, list[0]!.index).join(" ") : "", student = cells.slice(0, Math.max(1, list[0]!.index)).map(cell).find((value) => value.number !== null)?.number ?? null;
        const names = first > 0 && /[a-z]/i.test(label) ? roleOf(label) : "other";
        const picked = codeCells.length >= 3 ? list.map((item) => cells[item.index + (cells.length === parts.length + 1 && first === 0 ? 1 : 0)] ?? "") : cells.slice(-list.length);
        if (cells.length < Math.min(3, list.length)) break;
        const values = picked.map(cell), person = names === "other" && first > 0 && student !== null && values.some((value) => value.grade || (value.number ?? 0) > 12 || value.score !== null);
        if (person) {
          students++;
          if (serial !== null ? student === serial : students === 1) across(term, courses, picked, "");
        } else reading = across(term, courses, picked, label);
        used++; at++;
        if (used > 400) break;
      }
      if (students > 1 && serial === null) classList = true;
      for (const course of courses) if (!term.courses.some((item) => item.code === course.code)) term.courses.push(course);
      table++; roles = null;
      continue;
    }
    // One course to a row, or two tables side by side.
    codes.forEach((item, side) => {
      const next = codes[side + 1], rest = line.slice(item.to, next ? next.from : undefined), front = side ? "" : line.slice(0, item.from);
      let values = rest.includes("|") ? rest.replace(/^\s*\|/, "").split("|").map((part) => part.trim()) : / {2,}|\t/.test(rest.trim()) ? split(rest.trim()) : loose(rest);
      if (rest.includes("|") && next && !values.at(-1)) values.pop();
      if (rest.includes("|") && /\|\s*$/.test(line) && !next && !values.at(-1)) values.pop();
      // Text cut out of a PDF can put every cell on a line of its own.
      if (codes.length === 1 && !values.some(Boolean)) {
        values = [];
        while (values.length < 9 && at + 1 < lines.length) {
          const below = lines[at + 1]!.trim();
          if (!below) { at++; if (values.length > 1) break; continue; }
          if (codesIn(below).length || heading(below).semesters.length || heading(below).session || below.length > 90 || /\b(?:total|gpa|cgpa)\b/i.test(below)) break;
          values.push(...(split(below).length > 1 ? split(below) : [below])); at++;
        }
      }
      const cells = values.map(cell), before = front ? split(front.replace(/\|\s*$/, "")).map(cell) : [];
      let own: Role[] | null = null;
      if (roles) {
        const start = roles.indexOf("code"), later = side ? roles.indexOf("code", start + 1) : start, from = later >= 0 ? later : start;
        if (from >= 0) { const until = roles.indexOf("code", from + 1), names = roles.slice(from + 1, until > 0 ? until : undefined); if (names.length === cells.length) own = names; }
        else if (roles.length === cells.length) own = roles;
      }
      rows.push({ table: table * 10 + side, line: at, term: termFor(side), code: item.code, before, cells, inline: item.inline, roles: own });
    });
  }

  // Rows of one table share their columns, so what a column holds is decided from all of them together.
  const tables = new Map<number, Row[]>();
  for (const row of rows) tables.set(row.table, [...(tables.get(row.table) ?? []), row]);
  for (const group of tables.values()) for (const [row, course] of settle(group, pointsSeen)) {
    const twin = row.term.courses.find((item) => item.code === course.code);
    // A slip and its summary may print the same course twice. Keep the fuller one. Another mark means another attempt.
    if (!twin) row.term.courses.push(course);
    else if (twin.grade && course.grade && twin.grade !== course.grade || twin.score !== null && course.score !== null && twin.score !== course.score) {
      let next = terms.indexOf(row.term) + 1;
      while (terms[next]?.repeated && terms[next]!.courses.some((item) => item.code === course.code)) next++;
      if (!terms[next]?.repeated) terms.splice(next, 0, { session: row.term.session, semester: row.term.semester, level: row.term.level, courses: [], repeated: true });
      terms[next]!.courses.push(course);
    }
    else { twin.title ||= course.title; twin.units ??= course.units; twin.grade ??= course.grade; twin.score ??= course.score; }
  }
  const kept = terms.filter((term) => term.courses.length);
  for (const { term, units, average } of totals) {
    const printed = term.printed ??= { units: [], averages: [] };
    if (units && !printed.units.includes(units)) printed.units.push(units);
    if (average && !printed.averages.includes(average)) printed.averages.push(average);
  }
  for (const course of kept.flatMap((term) => term.courses)) if (!course.grade && course.score !== null && course.score <= 100) {
    const known = Object.keys(pointsSeen).some((name) => name.length > 1 && !/[+-]/.test(name));
    if (!known) { course.grade = course.score >= 70 ? "A" : course.score >= 60 ? "B" : course.score >= 50 ? "C" : course.score >= 45 ? "D" : course.score >= 40 ? "E" : "F"; course.fromScore = true; }
  }
  return { terms: kept, points: pointsSeen, printedUnits, printedAverages, holes: holesIn([...tables.values()]), classList };
}
/** Lines are numbered 1, 2, 3 on most results. A number that is missing in between is a line that was skipped. */
function holesIn(groups: Row[][]) {
  return groups.flatMap((group) => {
    const numbers = group.map((row) => row.before.find((value) => value.number !== null)?.number ?? null), known = numbers.filter((value): value is number => value !== null && Number.isInteger(value));
    // They must really count upwards. Units before the code do not.
    if (known.length < 3 || known.length < group.length * 0.7 || known.some((value, index) => index > 0 && value <= known[index - 1]!) || known.at(-1)! > 90 || known.at(-1)! - known[0]! > known.length * 2) return [];
    return Array.from({ length: known.at(-1)! }, (_, index) => index + 1).filter((number) => !known.includes(number) && (number > known[0]! || known[0]! <= 4));
  });
}

function settle(group: Row[], pointsSeen: Record<string, number>): [Row, ResultCourse][] {
  const width = Math.max(...group.map((row) => row.cells.length)), last = (row: Row, index: number) => row.cells[row.cells.length - width + index];
  // Counted from the end, because a title with a number in it only shifts what stands before it.
  const column = (index: number) => group.map((row) => last(row, index));
  const share = (values: (Cell | undefined)[], test: (value: Cell) => boolean) => { const real = values.filter((value): value is Cell => Boolean(value?.text)); return real.length ? real.filter(test).length / group.length : 0; };
  let gradeAt = -1, best = 0;
  for (let index = 0; index < width; index++) {
    const values = column(index), letters = values.flatMap((value) => value?.grade ? [value.grade] : []), rate = letters.length / group.length;
    // A column of only C, E and R says core, elective or required.
    const status = letters.length > 1 && letters.every((name) => name === "C" || name === "E") && width - index > 1 && column(index + 1).some((value) => value?.number !== null || value?.grade);
    const value = (status ? rate * 0.3 : rate) + new Set(letters).size * 0.02 + index * 0.001;
    if (rate >= 0.3 && value > best) { best = value; gradeAt = index; }
  }
  const gradeOf = (row: Row) => row.roles && row.roles.includes("grade") ? row.cells[row.roles.indexOf("grade")]?.grade ?? null : gradeAt >= 0 ? last(row, gradeAt)?.grade ?? null : null;
  const scales = [fivePoint, { A: 4, B: 3, C: 2, D: 1, E: 0, F: 0 } as Record<string, number>, polytechnic];
  const agrees = (values: (number | null | undefined)[], scale: Record<string, number>) => { let seen = 0, right = 0; group.forEach((row, n) => { const grade = gradeOf(row)?.[0] === undefined ? null : gradeOf(row)!; if (grade && values[n] != null && scale[grade] !== undefined) { seen++; if (scale[grade] === values[n]) right++; } }); return seen >= Math.min(3, group.length) && right / seen >= 0.8 ? right / seen : 0; };
  const numbers = Array.from({ length: width }, (_, index) => index).filter((index) => share(column(index), (value) => value.number !== null) >= 0.5);
  const at = (index: number) => column(index).map((value) => value?.number ?? null);
  const small = numbers.filter((index) => at(index).every((value) => value === null || (Number.isInteger(value) && value >= 0 && value <= 20)) && at(index).filter((value) => value !== null && value <= 6).length >= at(index).filter((value) => value !== null).length * 0.7);
  const pointAt = numbers.find((index) => scales.some((scale) => agrees(at(index), scale)) && new Set(column(index).map((value) => value?.number)).size > 1 && small.concat(numbers).length > 1) ?? -1;
  const serials = (values: (number | null)[]) => values.length > 2 && values.every((value, n) => n === 0 || (value !== null && values[n - 1] !== null && value === values[n - 1]! + 1));
  let unitsAt = -1, high = -Infinity;
  for (const index of small) {
    const values = at(index); if (serials(values)) continue;
    // Units times the worth of the grade gives the points column. Nothing else on a result does.
    const proved = numbers.some((other) => other !== index && scales.some((scale) => agrees(at(other).map((value, n) => value === null || !values[n] ? null : value / values[n]!), scale)));
    const score = (proved ? 6 : 0) + (index === pointAt ? -4 : 2) - index * 0.1 + (values.every((value) => value === null || (value >= 1 && value <= 6)) ? 1 : 0);
    if (score > high) { high = score; unitsAt = index; }
  }
  // Everything that looks like a unit is really the worth of the grade: the page prints no units.
  if (unitsAt === pointAt && unitsAt >= 0 && group.length >= 3 && small.length === 1 && agrees(at(unitsAt), fivePoint) === 1 && new Set(at(unitsAt)).size > 2) unitsAt = -1;
  // Some schools print the units before the code.
  const wide = Math.max(0, ...group.map((row) => row.before.length));
  let frontAt = -1;
  if (unitsAt < 0) for (let index = wide - 1; index >= 0 && frontAt < 0; index--) {
    const values = group.map((row) => row.before[row.before.length - wide + index]?.number ?? null);
    if (values.filter((value) => value !== null && Number.isInteger(value) && value >= 1 && value <= 12).length >= group.length * 0.6 && !serials(values)) frontAt = index;
  }
  return group.map((row) => {
    const named = (role: Role) => row.roles && row.roles.includes(role) ? row.cells[row.roles.indexOf(role)] ?? null : null;
    const titled = named("title")?.text ?? row.cells.find((value) => value.number === null && !value.grade && /[a-z]{2}/i.test(value.text) && !pending.test(value.text.toUpperCase()))?.text ?? "";
    const grade = gradeOf(row), mark = row.cells.find((value) => value.score !== null)?.score ?? null;
    const plausible = (value: number | null | undefined) => value != null && value >= 0 && value <= 30 && Number.isFinite(value) ? value : null;
    let units = row.inline ?? (row.roles?.includes("units") ? plausible(named("units")?.number) : null) ?? (unitsAt >= 0 ? plausible(last(row, unitsAt)?.number) : null) ?? (frontAt >= 0 ? plausible(row.before[row.before.length - wide + frontAt]?.number) : null);
    const spelled = /(\d{1,2})\s*(?:units?|cu|crs?|credits?)\b/i.exec(row.cells.map((value) => value.text).join("  "));
    if (units === null && spelled) units = plausible(Number(spelled[1]));
    const point = row.roles?.includes("point") ? named("point")?.number ?? null : pointAt >= 0 && pointAt !== unitsAt ? last(row, pointAt)?.number ?? null : null;
    if (grade && point !== null && point <= 7) pointsSeen[grade] ??= point;
    const quality = row.roles?.includes("quality") ? named("quality")?.number ?? null : null, worth = point ?? (grade ? fivePoint[grade] ?? null : null);
    if (units === null && quality !== null && worth) { const made = quality / worth; if (Number.isInteger(made) && made >= 1 && made <= 12) units = made; }
    const scoreAt = numbers.filter((index) => index !== unitsAt && index !== pointAt && at(index).every((value) => value === null || value <= 100) && at(index).some((value) => value !== null && value > 20));
    // The last mark before the grade is the total. Test and exam marks stand before it.
    const nearest = scoreAt.filter((index) => gradeAt < 0 || index < gradeAt).at(-1) ?? scoreAt[0];
    const score = mark ?? (row.roles?.includes("score") ? row.cells[row.roles.lastIndexOf("score")]?.number ?? null : nearest !== undefined ? last(row, nearest)?.number ?? null : null);
    const waiting = row.cells.some((value) => pending.test(value.text.toUpperCase()));
    return [row, { code: row.code, title: titled.replace(/^[\s:.,-]+|[\s:.,-]+$/g, "").replace(/\s+/g, " ").slice(0, 160), units, grade, score: waiting && !grade ? null : score }];
  });
}

export type Average = { units: number; points: number; average: number | null };
export type ResultAverages = { scale: 4 | 5 | 7; terms: Average[]; total: Average; /** Courses left out because their unit or grade is missing. */ missing: { code: string; needs: "unit" | "grade" | "unit and grade" }[] };
/** What each grade is worth on this result: the school's own scale, then the one printed on the page, then the usual one. */
export function gradeWorth(sheet: Pick<ResultSheet, "terms"> & { points?: Record<string, number> }, school?: Record<string, number> | null) {
  const grades = sheet.terms.flatMap((term) => term.courses.flatMap((course) => course.grade ? [course.grade] : [])), diploma = grades.some((grade) => ["AB", "BC", "CD"].includes(grade));
  const base = school && Object.keys(school).length ? school : diploma ? polytechnic : fivePoint, printed = sheet.points ?? {};
  return { worth: (grade: string) => (school ? school[grade] : undefined) ?? printed[grade] ?? base[grade] ?? base[grade[0]!], top: Math.max(...Object.values(base), ...Object.values(school ? {} : printed)), diploma };
}
/** Works out every semester's GPA and the CGPA. A failed course counts its units with zero points. */
export function averages(sheet: Pick<ResultSheet, "terms"> & { points?: Record<string, number> }, school?: Record<string, number> | null): ResultAverages {
  const { worth, top } = gradeWorth(sheet, school);
  const missing: ResultAverages["missing"] = [], total = { units: 0, points: 0 };
  const terms = sheet.terms.map((term) => {
    let units = 0, points = 0;
    for (const course of term.courses) {
      const value = course.grade ? worth(course.grade) : undefined;
      if (course.units === null || value === undefined) { missing.push({ code: course.code, needs: course.units === null && value === undefined ? "unit and grade" : course.units === null ? "unit" : "grade" }); continue; }
      units += course.units; points += course.units * value;
    }
    total.units += units; total.points += points;
    return { units, points: round(points), average: units ? round(points / units) : null };
  });
  return { scale: top > 5 ? 7 : top > 4 ? 5 : 4, terms, total: { units: total.units, points: round(total.points), average: total.units ? round(total.points / total.units) : null }, missing };
}
export const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** True when a page or text holds course codes with units or grades beside them. */
export function looksLikeResult(text: string) {
  const codes = codesIn(text.slice(0, 60_000));
  if (codes.length < 3) return false;
  const words = /\b(?:grade|gpa|cgpa|result|statement of result|transcript|credit unit|units? passed|carry\s*over|total units|semester result)\b/i.test(text), clock = (text.match(/\b\d{1,2}[:.]\d{2}\s*(?:am|pm|-|–|to)/gi) ?? []).length;
  if (clock >= 3 && !/\bgrade\b/i.test(text)) return false;
  const { terms } = readResultText(text), courses = terms.flatMap((term) => term.courses);
  return courses.length >= 3 && courses.filter((course) => course.grade).length >= courses.length * (words ? 0.3 : 0.6);
}
