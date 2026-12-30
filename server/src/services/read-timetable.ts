import { timetableEntrySchema, type TimetableEntryInput } from "@kampusone/contracts";
import type { AIMedia } from "../lib/ai-provider";
import { remoteLinesAround, remoteTimetableLayout } from "../lib/remote-timetable-image";
import { boxesOf, crowdedProblem, joinedBoxes, levelProblem, tablePrompt, weekOf, withMeasuredHours, type CopiedClass, type TimetableCopy } from "../lib/timetable-copy";
import type { TimetableScope } from "../lib/timetable-extraction";
import { climbOf, placedBoxes, placesPrompt, placeWeek, readPlaces, withPlacedLevels } from "../lib/timetable-places";
import type { Bindings } from "../types";
import { ownLook } from "./read-result";

/** The same shape as every other import, so installed apps show it in their review list. */
export type ReadTimetable = { documentType: "class_timetable"; entries: TimetableEntryInput[]; events: never[]; warnings: string[]; /** Every box was measured on the printed lines. */ sure: boolean; /** Why there is no week, in words for the student. */ problem: string; /** The page holds several levels and could not be read. */ crowded?: true };
/** Reads one level of a crowded page row by row. It answers only when it could cut out every box. */
export type RowReader = () => Promise<unknown[] | null>;
export const asksAboutTimetable = (text: string) => /\btime\s?-?table|\b(?:class|lecture|week(?:ly)?) (?:schedule|times?|plan)\b|\bmy (?:classes|lectures)\b/i.test(text);

const valid = (items: unknown[]) => items.flatMap((item) => { const found = timetableEntrySchema.safeParse(item); return found.success ? [found.data] : []; }).slice(0, 60);
const none = (problem: string): ReadTimetable => ({ documentType: "class_timetable", entries: [], events: [], warnings: [], sure: false, problem });
function together(copied: TimetableCopy, measured: TimetableCopy | null, scope: TimetableScope, picture: boolean): ReadTimetable | null {
  if (copied.wrongLevel) return none(levelProblem(copied.levels, scope.level));
  // A model that copies a crowded page puts classes into the wrong rows. Without measured rows nobody should plan a week with it.
  if (picture && scope.level && copied.levels.length > 1 && !measured?.classes.length) return { ...none(crowdedProblem(scope.level)), crowded: true };
  const { classes, warnings, sure } = withMeasuredHours(copied, measured), entries = valid(classes);
  // Nobody has many classes at the same time. Then the rows of several levels were taken for one.
  const clashing = entries.filter((item) => entries.some((other) => other !== item && other.dayOfWeek === item.dayOfWeek && other.startsAt < item.endsAt && item.startsAt < other.endsAt)).length;
  if (picture && clashing > 6 && clashing > entries.length * 0.4) return { ...none(crowdedProblem(scope.level)), crowded: true };
  return entries.length ? { documentType: "class_timetable", entries, events: [], warnings, sure, problem: "" } : null;
}
/**
 * Looks at the picture twice: once for the words, once for where they stand. The hours are then measured on the printed lines,
 * because a model cannot count joined boxes. A page with several levels has too many places for one look, and there a model
 * draws a tidy table of its own. The pixels tell such a page apart at once, and then only the row reader counts.
 * It never throws: no answer means nothing could be read.
 */
export async function readTimetablePicture(env: Bindings, media: AIMedia, scope: TimetableScope, deadline: number, rows?: RowReader): Promise<ReadTimetable | null> {
  try {
    // The spare picture model has room for one look a minute. It goes to the table, which holds everything.
    const byRows = async (level: string) => {
      const from = Date.now(), week = valid(await rows!().catch(() => null) ?? []);
      console.log(JSON.stringify({ event: "timetable.rows", classes: week.length, ms: Date.now() - from }));
      if (week.length < 3) return { ...none(crowdedProblem(level)), crowded: true as const };
      const warnings = joinedBoxes(week);
      return { documentType: "class_timetable" as const, entries: week, events: [], warnings, sure: !warnings.length, problem: "" };
    };
    if (rows && scope.level && await remoteTimetableLayout(env, media, Math.min(deadline, Date.now() + 9000)).catch(() => undefined)) return await byRows(scope.level);
    const placing = ownLook(env, media, placesPrompt(scope.level), deadline - 6000, 3800, false, 60_000), table = await ownLook(env, media, tablePrompt, deadline, 3600), copied = boxesOf(table ?? "");
    if (rows && scope.level && new Set(copied.boxes.flatMap((box) => box.level)).size > 1) { const week = await byRows(scope.level); if (week.entries.length) return week; }
    const places = readPlaces(await placing ?? ""), lines = places.length >= 6 ? await remoteLinesAround(env, media, places.map((place) => place.box), climbOf(places), Math.min(deadline, Date.now() + 9000)) : null, week = placeWeek(places, lines), placed = week ? placedBoxes(week, copied.boxes) : [];
    // Which row a class stands in is only known where most boxes were found between printed lines.
    const lined = week && (new Set(copied.boxes.flatMap((box) => box.level)).size < 2 || week.classes.filter((item) => item.exact).length >= week.classes.length / 2);
    const read = together(weekOf({ ...copied, boxes: withPlacedLevels(copied.boxes, placed) }, scope), lined ? weekOf({ boxes: placed, known: copied.known }, scope) : null, scope, true);
    console.log(JSON.stringify({ event: "timetable.copy", table: Boolean(table), places: places.length, lines: lines?.lines.filter((line) => line.x.length + line.y.length > 3).length ?? 0, measured: week?.classes.filter((item) => item.exact).length ?? 0, classes: read?.entries.length ?? 0, sure: read?.sure ?? false, doubts: read?.warnings.length ?? 0, wrongLevel: Boolean(read?.problem) }));
    return read;
  } catch (error) {
    console.warn(JSON.stringify({ event: "timetable.copy_failed", name: error instanceof Error ? error.name : "unknown" }));
    return null;
  }
}
/** The text of a PDF often still holds its lines. Reading them costs nothing. */
export function readTimetableText(text: string, scope: TimetableScope): ReadTimetable | null {
  const read = together(weekOf(boxesOf(text.slice(0, 60_000)), scope), null, scope, false);
  return read && (read.entries.length >= 3 || read.problem) ? read : null;
}
const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** The week in words, for a question in the chat. */
export const timetableFacts = (read: ReadTimetable) => ["The classes on the attached timetable, read and worked out for you. Use exactly these days and hours, and do not mention a copy:", ...read.entries.map((entry) => `${dayNames[entry.dayOfWeek]} ${entry.startsAt} to ${entry.endsAt}: ${[entry.courseCode, entry.title === entry.courseCode ? "" : entry.title, entry.venue, entry.lecturer].filter(Boolean).join(", ")}`), ...read.warnings.map((warning) => "Say this to the student: " + warning)].join("\n");
