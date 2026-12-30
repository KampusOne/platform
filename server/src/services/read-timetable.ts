import { timetableEntrySchema, type TimetableEntryInput } from "@kampusone/contracts";
import type { AIMedia } from "../lib/ai-provider";
import { remoteLinesAround } from "../lib/remote-timetable-image";
import { boxesOf, levelProblem, tablePrompt, weekOf, withMeasuredHours, type CopiedClass, type TimetableCopy } from "../lib/timetable-copy";
import type { TimetableScope } from "../lib/timetable-extraction";
import { climbOf, placedBoxes, placesPrompt, placeWeek, readPlaces } from "../lib/timetable-places";
import type { Bindings } from "../types";
import { ownLook } from "./read-result";

/** The same shape as every other import, so installed apps show it in their review list. */
export type ReadTimetable = { documentType: "class_timetable"; entries: TimetableEntryInput[]; events: never[]; warnings: string[]; sure: boolean; problem: string };
export const asksAboutTimetable = (text: string) => /\btime\s?-?table|\b(?:class|lecture|week(?:ly)?) (?:schedule|times?|plan)\b|\bmy (?:classes|lectures)\b/i.test(text);

function together(copied: TimetableCopy, measured: TimetableCopy | null, scope: TimetableScope): ReadTimetable | null {
  const { classes, warnings, sure } = withMeasuredHours(copied, measured), entries = classes.flatMap((item: CopiedClass) => { const valid = timetableEntrySchema.safeParse(item); return valid.success ? [valid.data] : []; });
  if (entries.length) return { documentType: "class_timetable", entries: entries.slice(0, 60), events: [], warnings, sure, problem: "" };
  return copied.wrongLevel ? { documentType: "class_timetable", entries: [], events: [], warnings: [], sure: false, problem: levelProblem(copied.levels, scope.level) } : null;
}
/**
 * Looks at the picture twice: once for the words, once for where they stand. The hours are then measured on the printed lines,
 * because a model cannot count joined boxes. It never throws: no answer means nothing could be read.
 */
export async function readTimetablePicture(env: Bindings, media: AIMedia, scope: TimetableScope, deadline: number): Promise<ReadTimetable | null> {
  try {
    // The spare picture model has room for one look a minute. It goes to the table, which holds everything.
    const [table, spots] = await Promise.all([ownLook(env, media, tablePrompt, deadline, 3600), ownLook(env, media, placesPrompt(scope.level), deadline - 6000, 3800, false, 60_000)]);
    const copied = boxesOf(table ?? ""), places = readPlaces(spots ?? ""), lines = places.length >= 6 ? await remoteLinesAround(env, media, places.map((place) => place.box), climbOf(places), Math.min(deadline, Date.now() + 9000)) : null, week = placeWeek(places, lines);
    const read = together(weekOf(copied, scope), week ? weekOf({ boxes: placedBoxes(week, copied.boxes), known: copied.known }, scope) : null, scope);
    console.log(JSON.stringify({ event: "timetable.copy", table: Boolean(table), places: places.length, lines: lines?.lines.filter((line) => line.x.length + line.y.length > 3).length ?? 0, measured: week?.classes.filter((item) => item.exact).length ?? 0, classes: read?.entries.length ?? 0, sure: read?.sure ?? false, doubts: read?.warnings.length ?? 0, wrongLevel: Boolean(read?.problem) }));
    return read;
  } catch (error) {
    console.warn(JSON.stringify({ event: "timetable.copy_failed", name: error instanceof Error ? error.name : "unknown" }));
    return null;
  }
}
/** The text of a PDF often still holds its lines. Reading them costs nothing. */
export function readTimetableText(text: string, scope: TimetableScope): ReadTimetable | null {
  const read = together(weekOf(boxesOf(text.slice(0, 60_000)), scope), null, scope);
  return read && (read.entries.length >= 3 || read.problem) ? read : null;
}
const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** The week in words, for a question in the chat. */
export const timetableFacts = (read: ReadTimetable) => ["The classes on the attached timetable, read and worked out for you. Use exactly these days and hours, and do not mention a copy:", ...read.entries.map((entry) => `${dayNames[entry.dayOfWeek]} ${entry.startsAt} to ${entry.endsAt}: ${[entry.courseCode, entry.title === entry.courseCode ? "" : entry.title, entry.venue, entry.lecturer].filter(Boolean).join(", ")}`), ...read.warnings.map((warning) => "Say this to the student: " + warning)].join("\n");
