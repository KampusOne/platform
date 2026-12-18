// Pure, dependency-free parsing and validation for official university calendars.
// It never guesses: a date that is missing, ambiguous or inconsistent is left empty
// or flagged, and publication is blocked until a staff member resolves it.

export type CalendarFlag =
  | "MISSING_DATE"
  | "MISSING_YEAR"
  | "AMBIGUOUS_DATE"
  | "INVALID_DATE"
  | "WEEKDAY_MISMATCH"
  | "RANGE_ORDER"
  | "DUPLICATE"
  | "MISSING_TITLE";

export type CalendarCategory =
  | "REGISTRATION"
  | "LECTURES"
  | "EXAMINATIONS"
  | "HOLIDAY"
  | "RESUMPTION"
  | "CEREMONY"
  | "DEADLINE"
  | "OTHER";

export type CalendarDraftItem = {
  key: string;
  title: string;
  startsOn: string | null;
  endsOn: string | null;
  semester: string;
  category: CalendarCategory;
  flags: CalendarFlag[];
  sourceText: string;
  excluded: boolean;
  reviewed: boolean;
};

export type PublishedCalendarItem = {
  key: string;
  title: string;
  startsOn: string;
  endsOn: string;
  semester: string;
  category: CalendarCategory;
};

export const CALENDAR_FLAG_LABELS: Record<CalendarFlag, string> = {
  MISSING_DATE: "No date found in the source",
  MISSING_YEAR: "The source does not state the year",
  AMBIGUOUS_DATE: "Day and month could be read either way",
  INVALID_DATE: "This date does not exist",
  WEEKDAY_MISMATCH: "The printed weekday does not match the date",
  RANGE_ORDER: "The end date is before the start date",
  DUPLICATE: "Repeats an earlier row",
  MISSING_TITLE: "No activity name was found",
};

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};
const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const MONTH_NAME = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAY_NAME = "(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)";
const ORD = "(?:st|nd|rd|th)?";

type DatePart = { day: number | null; month: number | null; year: number | null; weekday: number | null; ambiguous: boolean; index: number; length: number };

function iso(year: number, month: number, day: number): string | null {
  const value = new Date(Date.UTC(year, month - 1, day));
  if (value.getUTCFullYear() !== year || value.getUTCMonth() !== month - 1 || value.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  return iso(y, m, d) === value;
}

function weekdayOf(value: string): number {
  return new Date(`${value}T00:00:00Z`).getUTCDay();
}

/** Find every date-like token in a segment, left to right, without filling gaps. */
function findDates(segment: string): DatePart[] {
  const found: DatePart[] = [];
  const taken = (index: number, length: number) => found.some((p) => index < p.index + p.length && p.index < index + length);
  const weekdayBefore = (index: number) => {
    const before = segment.slice(Math.max(0, index - 14), index).toLowerCase();
    const match = new RegExp(`\\b${WEEKDAY_NAME}\\.?,?\\s*$`, "i").exec(before);
    return match ? WEEKDAYS[match[1]!.toLowerCase().replace(/\.$/, "")] ?? null : null;
  };
  const patterns: { re: RegExp; read: (m: RegExpExecArray) => Omit<DatePart, "index" | "length" | "weekday"> }[] = [
    // 2027-01-11
    { re: /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, read: (m) => ({ year: +m[1]!, month: +m[2]!, day: +m[3]!, ambiguous: false }) },
    // 11/01/2027, 11-01-2027, 11.01.2027 (Nigerian day-first, but flagged when it could be read either way)
    { re: /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/g, read: (m) => {
      const a = +m[1]!, b = +m[2]!, rawYear = m[3]!;
      const year = rawYear.length === 4 ? +rawYear : null;
      return { day: a, month: b, year, ambiguous: a <= 12 && b <= 12 && a !== b };
    } },
    // 12th January, 2027 / 12 Jan 2027 / 12th January
    { re: new RegExp(`\\b(\\d{1,2})${ORD}\\s+(?:of\\s+)?${MONTH_NAME}\\.?,?(?:\\s+(\\d{4}))?\\b`, "gi"), read: (m) => ({ day: +m[1]!, month: MONTHS[m[2]!.toLowerCase()] ?? null, year: m[3] ? +m[3] : null, ambiguous: false }) },
    // January 12th, 2027 / Jan 12
    { re: new RegExp(`\\b${MONTH_NAME}\\.?\\s+(\\d{1,2})${ORD}\\b,?(?:\\s+(\\d{4}))?`, "gi"), read: (m) => ({ day: +m[2]!, month: MONTHS[m[1]!.toLowerCase()] ?? null, year: m[3] ? +m[3] : null, ambiguous: false }) },
    // Bare ordinal day that shares the month of a following date: "12th – 23rd January, 2027"
    { re: new RegExp(`\\b(\\d{1,2})${ORD}(?=\\s*(?:-|–|—|to|till|until)\\s*(?:${WEEKDAY_NAME}\\.?,?\\s*)?\\d{1,2}${ORD}\\s+${MONTH_NAME})`, "gi"), read: (m) => ({ day: +m[1]!, month: null, year: null, ambiguous: false }) },
  ];
  for (const { re, read } of patterns) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(segment))) {
      if (taken(m.index, m[0].length)) continue;
      found.push({ ...read(m), weekday: weekdayBefore(m.index), index: m.index, length: m[0].length });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

const CATEGORY_RULES: [RegExp, CalendarCategory][] = [
  [/\bexam(?:ination)?s?\b|\bassessment\b|\btest(?:s)?\b/i, "EXAMINATIONS"],
  [/\bregistration\b|\bregister\b|\bclearance\b/i, "REGISTRATION"],
  [/\blectures?\b|\bteaching\b|\bclasses\b|\brevision\b/i, "LECTURES"],
  [/\bholiday\b|\bbreak\b|\bvacation\b|\brecess\b/i, "HOLIDAY"],
  [/\bresumption\b|\bresume\b|\barrival\b/i, "RESUMPTION"],
  [/\bmatriculation\b|\bconvocation\b|\bceremony\b|\borientation\b|\binaugural\b/i, "CEREMONY"],
  [/\bdeadline\b|\blast day\b|\bclosing\b|\bsubmission\b/i, "DEADLINE"],
];
export function categoryFor(title: string): CalendarCategory {
  return CATEGORY_RULES.find(([re]) => re.test(title))?.[1] ?? "OTHER";
}

const EVENT_WORDS = /\b(registration|lectures?|exam(?:ination)?s?|holiday|break|vacation|resumption|matriculation|convocation|orientation|revision|deadline|senate|semester ends|end of)\b/i;
const NO_DATE = /\b(tba|tbd|to be (?:announced|determined|communicated)|date later)\b/i;
const ABBREVIATION_END = /\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|no|st|dr|prof|mr|mrs|vol)$/i;

/** Repair PDF wraps that split dates, then split into one candidate row per segment. */
export function calendarSegments(text: string): string[] {
  const repaired = text
    .replace(/\r\n?/g, "\n")
    .replace(/\[Page \d+\]/g, "\n")
    .replace(/\[No extractable text[^\]]*\]/g, "\n")
    // "2026\n-11-02", "202\n7-02-15" and "2026-\n11-02" are one date split by a wrap;
    // "...2027\n3. Lectures" is two rows and must stay apart.
    .replace(/(\d{4})[ \t]*\n[ \t]*(?=[-/.]\d)/g, "$1")
    .replace(/(\b\d{1,3})[ \t]*\n[ \t]*(?=\d{1,3}[-/.]\d)/g, "$1")
    .replace(/(\d[-/.])[ \t]*\n[ \t]*(?=\d)/g, "$1");
  const rows: string[] = [];
  for (const line of repaired.split("\n")) {
    let start = 0;
    const re = /\.\s+(?=[A-Z(])/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      const before = line.slice(start, m.index);
      if (ABBREVIATION_END.test(before.trim())) continue;
      rows.push(line.slice(start, m.index));
      start = m.index + m[0].length;
    }
    rows.push(line.slice(start));
  }
  return rows.map((row) => row.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/^\s*(?:\(?[0-9ivx]{1,4}[.)]|[•·*-])\s*/i, "")
    .replace(new RegExp(`\\b${WEEKDAY_NAME}\\.?,?\\s*$`, "i"), "")
    .replace(/\b(?:from|on|between)\s*$/i, "")
    .replace(/[\s.:;,–—_-]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 160);
}

function semesterFrom(segment: string): string | null {
  if (/\bfirst\s+semester\b|\b1st\s+semester\b|\bharmattan\b/i.test(segment)) return "First semester";
  if (/\bsecond\s+semester\b|\b2nd\s+semester\b|\brain\b/i.test(segment)) return "Second semester";
  return null;
}

/**
 * Turn extracted calendar text into editable draft rows. Every uncertainty is a flag.
 * A date is only filled when the source states day, month and year for it, directly
 * or as part of the same printed range ("12th – 23rd January, 2027").
 */
export function parseOfficialCalendarText(text: string): CalendarDraftItem[] {
  const items: CalendarDraftItem[] = [];
  let semester = "";
  const seen = new Map<string, string>();
  calendarSegments(text).forEach((segment, index) => {
    const header = semesterFrom(segment);
    const dates = findDates(segment);
    if (header && !dates.length) {
      semester = header;
      return;
    }
    if (header) semester = header;
    const hasEventWords = EVENT_WORDS.test(segment) || NO_DATE.test(segment);
    if (!dates.length && !hasEventWords) return;
    const flags = new Set<CalendarFlag>();
    const titleSource = dates.length ? segment.slice(0, dates[0]!.index) : segment.replace(NO_DATE, "");
    const title = cleanTitle(titleSource);
    if (!title) flags.add("MISSING_TITLE");
    // Only the first two dates in a row describe it; more are flagged for review.
    const [first, second] = dates;
    const resolved: (string | null)[] = [];
    if (first) {
      // A shared range ("12th – 23rd January, 2027") inherits month/year from its partner only.
      const start = { ...first };
      if (second && start.month === null) start.month = second.month;
      if (second && start.year === null && start.month !== null && second.year !== null && (start.month <= (second.month ?? 12))) start.year = second.year;
      const end = second ? { ...second } : null;
      if (end && end.year === null && first.year !== null) end.year = first.year;
      for (const part of end ? [start, end] : [start]) {
        if (part.ambiguous) { flags.add("AMBIGUOUS_DATE"); resolved.push(null); continue; }
        if (part.month === null || part.day === null) { flags.add("MISSING_DATE"); resolved.push(null); continue; }
        if (part.year === null) { flags.add("MISSING_YEAR"); resolved.push(null); continue; }
        const value = iso(part.year, part.month, part.day);
        if (!value) { flags.add("INVALID_DATE"); resolved.push(null); continue; }
        if (part.weekday !== null && weekdayOf(value) !== part.weekday) flags.add("WEEKDAY_MISMATCH");
        resolved.push(value);
      }
      if (dates.length > 2) flags.add("AMBIGUOUS_DATE");
    } else {
      flags.add("MISSING_DATE");
    }
    const startsOn = resolved[0] ?? null;
    const endsOn = resolved.length > 1 ? resolved[1] ?? null : startsOn;
    if (startsOn && endsOn && endsOn < startsOn) flags.add("RANGE_ORDER");
    const signature = `${title.toLowerCase()}|${startsOn}|${endsOn}`;
    if (title && seen.has(signature)) flags.add("DUPLICATE");
    seen.set(signature, `r${index + 1}`);
    items.push({
      key: `r${index + 1}`,
      title,
      startsOn,
      endsOn,
      semester,
      category: categoryFor(title),
      flags: [...flags],
      sourceText: segment.slice(0, 400),
      excluded: false,
      reviewed: false,
    });
  });
  return items;
}

/** Blocking problems for one row. Excluded rows never block publication. */
export function calendarItemIssues(item: CalendarDraftItem): string[] {
  if (item.excluded) return [];
  const issues: string[] = [];
  if (!item.title.trim()) issues.push("Add the activity name");
  if (!isIsoDate(item.startsOn)) issues.push("Add a valid start date");
  if (!isIsoDate(item.endsOn)) issues.push("Add a valid end date");
  if (isIsoDate(item.startsOn) && isIsoDate(item.endsOn) && item.endsOn < item.startsOn) issues.push("End date is before start date");
  if (item.flags.length && !item.reviewed) issues.push("Confirm the flagged row against the source");
  return issues;
}

export function draftReadiness(items: CalendarDraftItem[]) {
  const included = items.filter((item) => !item.excluded);
  const blocked = included.filter((item) => calendarItemIssues(item).length);
  return { included: included.length, blocked: blocked.length, flagged: included.filter((i) => i.flags.length && !i.reviewed).length, ready: included.length > 0 && blocked.length === 0 };
}

export function publishedItems(items: CalendarDraftItem[]): PublishedCalendarItem[] {
  return items
    .filter((item) => !item.excluded)
    .map((item) => ({ key: item.key, title: item.title.trim(), startsOn: item.startsOn!, endsOn: item.endsOn!, semester: item.semester.trim(), category: item.category }))
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.title.localeCompare(b.title));
}

/** The same countdown for everyone at an institution; personal schedules are not consulted. */
export function officialCountdown(items: PublishedCalendarItem[], today: string) {
  const ongoing = items.find((item) => item.startsOn <= today && item.endsOn >= today) ?? null;
  const next = items.find((item) => item.startsOn > today) ?? null;
  const days = next ? Math.round((Date.parse(`${next.startsOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000) : null;
  return { today, ongoing, next, daysUntilNext: days };
}

const CATEGORIES: CalendarCategory[] = ["REGISTRATION", "LECTURES", "EXAMINATIONS", "HOLIDAY", "RESUMPTION", "CEREMONY", "DEADLINE", "OTHER"];
const FLAGS = Object.keys(CALENDAR_FLAG_LABELS) as CalendarFlag[];

/** Validate an edited draft coming back from the portal. Throws a readable message. */
export function normalizeDraftItems(input: unknown): CalendarDraftItem[] {
  if (!Array.isArray(input) || input.length > 300) throw new Error("A calendar draft can hold up to 300 rows.");
  const keys = new Set<string>();
  return input.map((raw, position) => {
    if (!raw || typeof raw !== "object") throw new Error(`Row ${position + 1} is not readable.`);
    const row = raw as Record<string, unknown>;
    const key = typeof row.key === "string" && /^[a-z0-9-]{1,40}$/i.test(row.key) ? row.key : `m${position + 1}`;
    if (keys.has(key)) throw new Error(`Row ${position + 1} repeats an earlier row key.`);
    keys.add(key);
    const date = (value: unknown) => (value === null || value === "" || value === undefined ? null : isIsoDate(value) ? value : (() => { throw new Error(`Row ${position + 1} has an invalid date.`); })());
    const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
    return {
      key,
      title: text(row.title, 160),
      startsOn: date(row.startsOn),
      endsOn: date(row.endsOn),
      semester: text(row.semester, 60),
      category: CATEGORIES.includes(row.category as CalendarCategory) ? (row.category as CalendarCategory) : "OTHER",
      flags: Array.isArray(row.flags) ? [...new Set(row.flags.filter((flag): flag is CalendarFlag => FLAGS.includes(flag as CalendarFlag)))] : [],
      sourceText: text(row.sourceText, 400),
      excluded: row.excluded === true,
      reviewed: row.reviewed === true,
    };
  });
}

/** Synthetic, clearly labelled OCR fixture used only outside production when no OCR provider is configured. */
export const OFFICIAL_CALENDAR_OCR_FIXTURE = [
  "SYNTHETIC FIXTURE — NOT A REAL UNIBEN PUBLICATION",
  "UNIVERSITY OF BENIN ACADEMIC CALENDAR 2026/2027 SESSION",
  "FIRST SEMESTER",
  "1. Resumption of Staff Monday, 4th January, 2027",
  "2. Registration of Students 11th – 22nd January, 2027",
  "3. Lectures begin Monday 25th January, 2027",
  "4. Matriculation Ceremony TBA",
  "5. First Semester Examinations Mon 3rd May – Fri 21st May 2027",
  "6. Mid-semester break 05/03/2027",
  "SECOND SEMESTER",
  "7. Second Semester Lectures begin Monday 7th June 2027",
  "8. Second Semester Examinations 6th September, 2027 – 24th September, 2027",
  "9. End of Session Vacation Friday 1st October",
].join("\n");
