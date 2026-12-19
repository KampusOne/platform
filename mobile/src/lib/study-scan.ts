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

export function reviewResultText(text: string, scale: GradingScale) {
  const courses: Course[] = [];
  const check: number[] = [];
  const seen = new Map<string, number>();
  for (const { number, value } of lines(text)) {
    // Do not infer grades from scores, invent units, or match across OCR lines.
    const match =
      value.length <= 220 &&
      /^(?:\d{1,2}[.)]? )?([a-z]{2,8})[ _-]?(\d{3,4}[a-z]?) (.+?) (\d{1,2}(?:\.\d{1,2})?)(?: units?)? ([A-F][+-]?)$/i.exec(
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
      (scale && !Number.isFinite(scale[grade]))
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
  if (!scanned?.trim())
    throw Error("No clear text found. Choose a closer photo or enter the rows yourself.");
  const next = [existing.trim(), scanned.trim()].filter(Boolean).join("\n");
  if (next.length > 20000)
    throw Error("The text exceeds 20,000 characters. Crop the photo or shorten the draft first.");
  return next;
}
