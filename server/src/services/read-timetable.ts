import { timetableEntrySchema, type TimetableEntryInput } from "@kampusone/contracts";
import type { AIMedia } from "../lib/ai-provider";
import { compareLooks, levelProblem, listPrompt, readTimetableCopy, tablePrompt, type CopiedClass, type TimetableCopy } from "../lib/timetable-copy";
import type { TimetableScope } from "../lib/timetable-extraction";
import type { Bindings } from "../types";
import { ownLook } from "./read-result";

/** The same shape as every other import, so installed apps show it in their review list. */
export type ReadTimetable = { documentType: "class_timetable"; entries: TimetableEntryInput[]; events: never[]; warnings: string[]; sure: boolean; problem: string };
export const asksAboutTimetable = (text: string) => /\btime\s?-?table|\b(?:class|lecture|week(?:ly)?) (?:schedule|times?|plan)\b|\bmy (?:classes|lectures)\b/i.test(text);

function together(first: TimetableCopy, second: TimetableCopy | null, scope: TimetableScope): ReadTimetable | null {
  const { classes, warnings, sure } = compareLooks(first, second), entries = classes.flatMap((item: CopiedClass) => { const valid = timetableEntrySchema.safeParse(item); return valid.success ? [valid.data] : []; }), wrong = [first, second].find((look) => look?.wrongLevel);
  if (entries.length) return { documentType: "class_timetable", entries: entries.slice(0, 60), events: [], warnings, sure, problem: "" };
  return wrong ? { documentType: "class_timetable", entries: [], events: [], warnings: [], sure: false, problem: levelProblem(wrong.levels, scope.level) } : null;
}
/** Looks at the picture twice, asks differently each time, and works the week out in code. It never throws: no answer means nothing could be read. */
export async function readTimetablePicture(env: Bindings, media: AIMedia, scope: TimetableScope, deadline: number): Promise<ReadTimetable | null> {
  try {
    // The spare picture model has room for one look a minute. It goes to the table, which holds everything.
    const [table, list] = await Promise.all([ownLook(env, media, tablePrompt, deadline, 3600), ownLook(env, media, listPrompt, deadline, 3000, false)]);
    const read = together(readTimetableCopy(table ?? "", scope), list ? readTimetableCopy(list, scope) : null, scope);
    console.log(JSON.stringify({ event: "timetable.copy", table: Boolean(table), list: Boolean(list), classes: read?.entries.length ?? 0, sure: read?.sure ?? false, doubts: read?.warnings.length ?? 0, wrongLevel: Boolean(read?.problem) }));
    return read;
  } catch (error) {
    console.warn(JSON.stringify({ event: "timetable.copy_failed", name: error instanceof Error ? error.name : "unknown" }));
    return null;
  }
}
/** The text of a PDF often still holds its lines. Reading them costs nothing. */
export function readTimetableText(text: string, scope: TimetableScope): ReadTimetable | null {
  const read = together(readTimetableCopy(text.slice(0, 60_000), scope), null, scope);
  return read && (read.entries.length >= 3 || read.problem) ? read : null;
}
const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** The week in words, for a question in the chat. */
export const timetableFacts = (read: ReadTimetable) => ["The classes on the attached timetable, read and worked out for you. Use exactly these days and hours, and do not mention a copy:", ...read.entries.map((entry) => `${dayNames[entry.dayOfWeek]} ${entry.startsAt} to ${entry.endsAt}: ${[entry.courseCode, entry.title === entry.courseCode ? "" : entry.title, entry.venue, entry.lecturer].filter(Boolean).join(", ")}`), ...read.warnings.map((warning) => "Say this to the student: " + warning)].join("\n");
