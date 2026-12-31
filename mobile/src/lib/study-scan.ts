// A flat text reader cannot reconstruct arbitrary tables. Accept one unambiguous
// row per line and always let the owner review the draft before saving.
import type { Course, GradingScale } from "./grade-record";

function lines(text: string) {
  return text
    .split(/\r\n?|\n/)
    .map((raw, i) => ({
      number: i + 1,
      value: raw
        .replace(/[|·•\t]/g, " ")
        .trim()
        .replace(/\s+/g, " "),
    }))
    .filter(({ value }) => value);
}

// Preserve empty cells and match printed headings, never a score, grade point,
// earned-credit total, or a row counted from the top of a class list.
const field = (name = "") => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const codes = ["course", "code", "coursecode", "subject", "subjectcode", "modulecode"];
const credits = [
  "units",
  "unit",
  "credit",
  "credits",
  "creditunit",
  "creditunits",
  "cu",
  "hours",
  "hrs",
  "creditload",
  "credithour",
  "credithours",
  "credithrs",
  "crhr",
  "crhrs",
  "ch",
  "courseunits",
  "courseunit", "cr", "crh", "creditvalue", "modulecredits", "coursecredits", "ects", "creditweight", "unt", "coursehours",
];
const grades = ["obtainedgrade","gradeletter","lettergrades","resultgrade","grade", "grades", "lettergrade", "gr", "letter", "finalgrade"];
const serials = ["sn", "sno", "serial", "serialno", "serialnumber", "no"];
const codeOf = (text = "") => {
  const code = text.toUpperCase().replace(/[ _-]/g, "");
  return /^[A-Z]{2,8}\d{2,4}[A-Z]?$/.test(code) ? code : "";
};
const creditOf = (text = "") => {
  const n = Number(/^(\d{1,2}(?:\.\d{1,2})?)(?:\s*(?:units?|hrs?|hours?|cu|credits?))?$/i.exec(text)?.[1]);
  return n > 0 && n <= 30 ? n : null;
};
const letterOf = (value: string, scale: GradingScale) => {
  const v = value.trim().toUpperCase();
  if (/^(?:ABS|ABSENT)$/.test(v)) return "ABS";
  return /^[A-F][+-]?$/.test(v) && (!scale || Number.isFinite(scale[v])) ? v : null;
};
const courseHeading = (raw: string) => {
  const match =
    /^(.{2,32}?)\s*[(\[]\s*(\d+(?:\.\d+)?(?:\s*(?:units?|hrs?|hours?|cu|credits?))?)\s*[)\]]$/i.exec(raw);
  return { code: codeOf(match?.[1] ?? raw), units: creditOf(match?.[2]) };
};

function tabularResults(text: string, scale: GradingScale, serial: number | null) {
  const rows = text
    .split(/\r\n?|\n/)
    .map((line, i) => ({
      number: i + 1,
      cells: line.split(/\t|\|/).map((cell) => cell.trim()),
    }))
    .filter((row) => row.cells.some(Boolean));
  const flagged = (n: number, issue: string) => ({ courses: [] as Course[], check: [n], issue });
  const unique = (cells: string[], fields: string[]) => {
    const idx = cells.findIndex((cell) => fields.includes(field(cell)));
    return idx >= 0 && !cells.slice(idx + 1).some((cell) => fields.includes(field(cell))) ? idx : -1;
  };
  const courseGrid = rows.filter(
    ({ cells }) =>
      cells.some((cell) => !!courseHeading(cell).code) &&
      (serials.includes(field(cells[0])) ||
        codes.includes(field(cells[0])) ||
        cells.filter((cell) => !!courseHeading(cell).code).length >= 2),
  );
  const grid = courseGrid[0];
  if (grid) {
    if (courseGrid.length !== 1) return flagged(grid.number, "Choose one table at a time.");
    // Some exports omit the top-left corner and put a label on subsequent rows.
    const titles =
      grid.cells.every((cell) => !!courseHeading(cell).code) &&
      rows.some((row) => grades.includes(field(row.cells[0])) && row.cells.length === grid.cells.length + 1)
        ? ["Course", ...grid.cells]
        : grid.cells;
    if (titles.length > 65) return flagged(grid.number, "Choose up to 40 courses at once.");
    const serialCol = unique(titles, serials);
    const unitRows = rows.filter(({ cells }) => cells.some(c=>credits.includes(field(c))) && !cells.some(c=>!!courseHeading(c).code));
    const gradeRows = rows.filter(({ cells }) => grades.includes(field(cells[0])));
    const isClass =
      serialCol >= 0 ||
      rows.some(({ cells }) =>
        cells.some((c) => /^(?:matric(?:ulation)?(?:no|number)?|studentid)$/.test(field(c))),
      );
    if (isClass && serial === null)
      return flagged(grid.number, "Enter your printed serial number to read this class list.");
    const matches =
      serial !== null
        ? rows.filter(
            ({ cells, number }) =>
              number > grid.number &&
              serialCol >= 0 &&
              /^\d{1,6}$/.test(cells[serialCol] ?? "") &&
              Number(cells[serialCol]) === serial,
          )
        : gradeRows;
    const data = matches[0];
    const courseColumns=titles.flatMap((v,i)=>courseHeading(v).code?[i]:[]);
    const possibleRows=rows.filter(row=>row.number!==grid.number && (!isClass || !row.cells[serialCol] || /^(?:wt|load|weight)$/i.test(row.cells[serialCol]!)) && row.cells.length===titles.length &&
      courseColumns.length>=3 && courseColumns.every(i=>/^[1-6]$/.test(row.cells[i]??"")) &&
      row.cells.every((v,i)=>courseColumns.includes(i)||!v||/^(?:wt|load|weight)$/i.test(v)) &&
      new Set(courseColumns.map(i=>row.cells[i])).size>1 &&
      !courseColumns.every((i,k)=>Number(row.cells[i])===k+1) &&
      !courseColumns.every((i,k)=>Number(row.cells[i])===courseColumns.length-k));
    const unitRow = unitRows[0] ?? (possibleRows.length===1?possibleRows[0]:undefined);
    if (
      !data ||
      matches.length !== 1 ||
      unitRows.length > 1 ||
      data.cells.length !== titles.length ||
      (unitRow && unitRow.cells.length !== titles.length)
    )
      return flagged(
        grid.number,
        serial
          ? "Check your serial number and the page. Keep the whole row and headers visible."
          : "Check the course, credit and grade rows.",
      );
    const courses: Course[] = [];
    for (const [i, heading] of titles.entries()) {
      const { code, units } = courseHeading(heading);
      if (!code) {
        if (i !== serialCol && !/^(?:category|class|degreeclass|remark|remarks|classification|status|mode)$/.test(field(heading)) && letterOf(data.cells[i]!, scale))
          return flagged(grid.number, "One course heading is unclear.");
        continue;
      }
      const explicit = creditOf(unitRow?.cells[i]);
      const value = data.cells[i]!;
      const grade = letterOf(value, scale);
      if (courses.some((c) => c.course_code === code) || (units && explicit && explicit !== units))
        return flagged(grid.number, "Check repeated courses or conflicting units.");
      courses.push({ course_code: code, title: code, units: units ?? explicit, grade });
    }
    return { courses, check: [] as number[], ...(!unitRows.length&&unitRow?{issue:"Check the suggested units against the unlabelled row."}:{}) };
  }
  if (serial !== null)
    return flagged(1, "Couldn’t match that serial to course headings. Try Kira with a clearer page.");
  const start = rows.findIndex(({ cells }) => unique(cells, codes) >= 0 && unique(cells, grades) >= 0);
  if (start < 0) {
    if (
      rows.some(({ cells }) =>
        cells.some((cell) => /^(matric(ulation)?(no|number)?|studentid)$/.test(field(cell))),
      )
    )
      return flagged(1, "Enter your printed serial number to read a class list.");
    return;
  }
  const header = rows[start]!.cells;
  const code = unique(header, codes),
    labelled = unique(header, credits),
    grade = unique(header, grades),
    title = unique(header, ["title", "coursetitle", "subjecttitle", "coursename", "description"]);
  if (header.some((cell) => /^(matric(ulation)?(no|number)?|studentid)$/.test(field(cell))))
    return flagged(start + 1, "Use a personal result or select your serial on the class list.");
  // Infer a single consistent small-number column only. Never reinterpret
  // a labelled score, serial or grade-point column, or move across a blank.
  const validRows=rows.slice(start+1).filter(r=>!!courseHeading(r.cells[code]??"").code);
  const candidates=header.flatMap((h,i)=>{
    if(!["","load","wt","weight"].includes(field(h))||validRows.length<3)return [];
    const values=validRows.map(r=>r.cells[i]);
    return values.every(v=>/^[1-6]$/.test(v??""))&&new Set(values).size>1&&
      !values.every((v,k)=>Number(v)===k+1)&&!values.every((v,k)=>Number(v)===values.length-k)?[i]:[];
  });
  const units=labelled<0&&candidates.length===1&&!header.some(h=>credits.includes(field(h)))?candidates[0]!:labelled;
  const courses: Course[] = [],
    check: number[] = [];
  const seen = new Map<string, number>();
  for (const { cells: row, number } of rows.slice(start + 1)) {
    if (row.every((cell, i) => field(cell) === field(header[i])) && row.length === header.length) continue;
    if (
      /^(?:total(?:\s+(?:credits?|units?|hours?|points?))?|gpa|cgpa)(?:\s*[:=]?\s*[\d.]+)?$/i.test(
        row[0] ?? "",
      ) &&
      !row.some((cell) => !!courseHeading(cell).code)
    )
      continue;
    if (row.length !== header.length) {
      check.push(number);
      continue;
    }
    const { code: key, units: inline } = courseHeading(row[code]!);
    const letter = letterOf(row[grade]!, scale);
    const credit = units >= 0 ? creditOf(row[units]) : inline;
    const name = title >= 0 ? row[title]! : key;
    if (
      !key ||
      !letter ||
      (!credit && units >= 0 && !!row[units]) ||
      (inline && credit !== inline) ||
      !name ||
      name.length > 160 ||
      name.includes("[unclear]")
    ) {
      check.push(number);
      continue;
    }
    if (seen.has(key)) {
      check.push(seen.get(key)!, number);
      continue;
    }
    seen.set(key, number);
    courses.push({ course_code: key, title: name, units: credit, grade: letter });
  }
  return { courses, check: [...new Set(check)].sort((a, b) => a - b), ...(units>=0&&labelled<0?{issue:"Check the suggested units against the unlabelled column."}:{}) };
}
export function reviewResultText(
  text: string,
  scale: GradingScale,
  serial: number | null = null,
): { courses: Course[]; check: number[]; issue?: string } {
  // A transposed broadsheet has the printed S/N down the first column.
  // Rotate only if the selected serial is present across the header.
  if(serial!==null && /[|\t]/.test(text)){
    const grid=text.split(/\r?\n/).filter(s=>s.trim()).map(line=>line.split(/[|\t]/).map(s=>s.trim()));
    const top=grid.find(row=>serials.includes(field(row[0])) && row.slice(1).some(s=>/^\d+$/.test(s)&&Number(s)===serial));
    if(top && top.length<=500 && grid.length<=80 && grid.filter(r=>courseHeading(r[0]??"").code).length>=2 && grid.every(r=>r.length===top.length))
      text=top.map((_,i)=>grid.map(r=>r[i]).join("\t")).join("\n");
  }
  const table = tabularResults(text, scale, serial);
  if (table) return table;
  const courses: Course[] = [];
  const check: number[] = [];
  const seen = new Map<string, number>();
  for (const { number, value } of lines(text)) {
    const compact =
      /^([a-z]{2,8}[ _-]?\d{2,4}[a-z]?) (\d{1,2}(?:\.\d{1,2})?)(?: (?:units?|hrs?|hours?|cu))? (ABS|[A-F][+-]?)$/i.exec(
        value,
      );
    if (compact) {
      const key = codeOf(compact[1]);
      const credit = creditOf(compact[2]);
      const letter = letterOf(compact[3]!, scale);
      if (!key || !credit || !letter || seen.has(key)) {
        if (seen.has(key)) check.push(seen.get(key)!);
        check.push(number);
        continue;
      }
      seen.set(key, number);
      courses.push({ course_code: key, title: key, units: credit, grade: letter });
      continue;
    }
    // Do not infer grades from scores, invent units, or match across OCR lines.
    const match =
      value.length <= 220 &&
      /^(?:\d{1,2}[.)]? )?([a-z]{2,8})[ _-]?(\d{3,4}[a-z]?) (.+?) (\d{1,2}(?:\.\d{1,2})?)(?: units?)? (ABS|[A-F][+-]?)$/i.exec(
        value,
      );
    if (!match) {
      check.push(number);
      continue;
    }
    const code = (match[1]! + match[2]!).toUpperCase();
    const title = match[3]!.trim(),
      units = Number(match[4]!),
      grade = match[5]!.toUpperCase();
    if (
      title.length < 2 ||
      title.length > 160 ||
      !/[a-z]/i.test(title) ||
      /\d|%|@/.test(title) ||
      !(units > 0 && units <= 30) ||
      (grade !== "ABS" && scale && !Number.isFinite(scale[grade]))
    ) {
      check.push(number);
      continue;
    }
    if (seen.has(code)) {
      check.push(seen.get(code)!, number);
      continue;
    }
    seen.set(code, number);
    courses.push({ course_code: code, title, units, grade });
  }
  return { courses, check: [...new Set(check)].sort((a, b) => a - b) };
}

const weekdays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const classDay =
  /^(sun(?:day)?|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?) /i;
const examDay = /^(20\d{2}-\d{2}-\d{2}) /;
const course = /^([a-z]{2,8})[ _-]?(\d{3,4}[a-z]?) /i;
type Base = { courseCode: string; title: string; startsAt: string; endsAt: string; venue: string };
type Lesson = Base & {
  lecturer: string;
  dayOfWeek: number;
  reminderMinutes: number;
  reminderEnabled: boolean;
};
type Exam = Base & { date: string };
type Schedule<T> = { entries: T[]; error: string };
export function reviewSchedule(text: string, kind: "class"): Schedule<Lesson>;
export function reviewSchedule(text: string, kind: "exam"): Schedule<Exam>;
export function reviewSchedule(text: string, kind: "class" | "exam"): Schedule<Lesson | Exam> {
  const entries: Array<Lesson | Exam> = [];
  const seen = new Set<string>();
  const rows = lines(text);
  if (!rows.length || rows.length > (kind === "exam" ? 80 : 40))
    return { entries: [], error: kind === "exam" ? "Choose 1 to 80 papers." : "Choose 1 to 40 classes." };
  for (const { number, value } of rows) {
    const example = kind === "exam" ? "MTH201 2026-11-05" : "Mon MTH201";
    const invalid = {
      entries: [],
      error: "Check line " + number + ". Use one row per line, like " + example + " 08:00–10:00 LT 1.",
    };
    if (value.length > 200) return invalid;
    let raw = value;
    const date = kind === "exam" ? examDay : classDay;
    const firstDay = date.exec(raw);
    if (firstDay) raw = raw.slice(firstDay[0].length);
    const code = course.exec(raw);
    if (!code) return invalid;
    raw = raw.slice(code[0].length);
    const day = firstDay ?? date.exec(raw);
    if (!day) return invalid;
    if (!firstDay) raw = raw.slice(day[0].length);
    const time = /^([01]?\d|2[0-3]):([0-5]\d) *(?:-|–|—|to) *([01]?\d|2[0-3]):([0-5]\d)(?: (.+))?$/i.exec(
      raw,
    );
    if (!time) return invalid;
    const courseCode = (code[1]! + code[2]!).toUpperCase(),
      venue = time[5] || "";
    const startsAt = time[1]!.padStart(2, "0") + ":" + time[2]!;
    const endsAt = time[3]!.padStart(2, "0") + ":" + time[4]!;
    if (
      startsAt >= endsAt ||
      venue.length > 120 ||
      /^(?:a\.?m|p\.?m)\b|\d:\d|\d{4}-\d\d-|\b[a-z]{2,8} ?\d{3,4}\b/i.test(venue)
    )
      return invalid;
    const dayOfWeek = weekdays.indexOf(day[1]!.toLowerCase().slice(0, 3));
    const id = [courseCode, kind === "exam" ? day[1]! : dayOfWeek, startsAt].join("/");
    if (seen.has(id)) return { entries: [], error: "Check the repeated session on line " + number + "." };
    seen.add(id);
    const base = { courseCode, title: courseCode, startsAt, endsAt, venue };
    if (kind === "exam") {
      const stamp = Date.parse(day[1]! + "T00:00:00Z");
      if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== day[1]!) return invalid;
      entries.push({ ...base, date: day[1]! });
    } else {
      entries.push({ ...base, dayOfWeek, lecturer: "", reminderMinutes: 15, reminderEnabled: true });
    }
  }
  return { entries, error: "" };
}

export function appendScan(existing: string, scanned: string | null) {
  if (!scanned?.trim()) throw Error("No clear text found. Choose a closer photo or enter the rows yourself.");
  const next = [existing.trim(), scanned.trim()].filter(Boolean).join("\n");
  if (next.length > 20000)
    throw Error("The text exceeds 20,000 characters. Crop the photo or shorten the draft first.");
  return next;
}
