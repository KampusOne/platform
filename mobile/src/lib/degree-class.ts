import type { ImportedGrade } from "./grade-import";
import type { GradeTotal, GradingScale } from "./grade-record";

/**
 * Where a CGPA stands and what moves it. The limits are the ones most universities use on five points and
 * polytechnics on four. Schools with another scale get no class, because their handbooks differ.
 * The server words the same facts for a scanned result in lib/result-insight.ts.
 */
type Step = [name: string, from: number];
const university: Step[] = [["First Class", 4.5], ["Second Class Upper", 3.5], ["Second Class Lower", 2.4], ["Third Class", 1.5], ["Pass", 1]];
const diploma: Step[] = [["Distinction", 3.5], ["Upper Credit", 3], ["Lower Credit", 2.5], ["Pass", 2]];
const highest = (scale: GradingScale) => (scale ? Math.max(0, ...Object.values(scale)) : 0);
const up = (value: number) => (Math.ceil(value * 100 - 1e-6) / 100).toFixed(2);
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** The class of a CGPA and what the next one takes. The units of the last semester are the best guess for the next. */
export function standing(total: GradeTotal, scale: GradingScale, lastUnits = 20): { name: string; next: string } | null {
  const top = highest(scale), ladder = top === 5 ? university : top === 4 && scale && "AB" in scale ? diploma : null;
  if (!ladder || total.gpa === null || !(total.units > 0) || total.gpa > top) return null;
  const gpa = round(total.gpa), load = Math.min(24, Math.max(12, Math.round(lastUnits) || 20)), at = ladder.findIndex(([, from]) => gpa >= from), step = ladder[at];
  const needed = (from: number) => (from * (total.units + load) - total.points) / load;
  if (at === 0 && step) return { name: step[0], next: `You stay there while your next ${load} units average ${up(Math.max(0, needed(step[1])))} or better.` };
  const [name, from] = at < 0 ? ladder[ladder.length - 1]! : ladder[at - 1]!;
  return {
    name: step ? step[0] : "Below " + name,
    next: needed(from) <= top
      ? `${round(from - gpa).toFixed(2)} below ${name}. A ${up(Math.max(from, needed(from)))} over your next ${load} units gets you there.`
      : `${name} starts at ${from.toFixed(2)}. That takes about ${Math.ceil((from * total.units - total.points) / (top - from))} more units of straight A.`,
  };
}
const list = (names: string[]) => (names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names[names.length - 1]);
/** The courses that weigh most. Terms come newest first, so an old attempt never hides the last one. */
export function whatMoves(terms: { results: ImportedGrade[] }[], total: GradeTotal, scale: GradingScale): string[] {
  const top = highest(scale), last = new Map<string, ImportedGrade>(), lines: string[] = [];
  if (!top || total.gpa === null || !(total.units > 0)) return lines;
  for (const term of terms.slice().reverse())
    for (const row of Array.isArray(term.results) ? term.results : [])
      if (Number(row.units) > 0 && row.gradePoint != null) last.set(row.courseCode.toUpperCase().replace(/[\s_-]+/g, ""), row);
  const lost = (row: ImportedGrade) => Number(row.units) * (top - Number(row.gradePoint)), rows = [...last.values()];
  const costly = rows.filter((row) => lost(row) > 0).sort((a, b) => lost(b) - lost(a)).slice(0, 3);
  if (costly.length) lines.push(`${list(costly.map((row) => `${row.courseCode} (${row.grade})`))} cost you the most points.`);
  const failed = rows.filter((row) => Number(row.gradePoint) === 0), pass = scale?.C ?? 0, units = failed.reduce((sum, row) => sum + Number(row.units), 0);
  if (failed.length && pass > 0) {
    const won = total.points + units * pass;
    lines.push(`Pass ${list(failed.slice(0, 4).map((row) => row.courseCode))}${failed.length > 4 ? " and the others" : ""} with a C and your CGPA becomes ${round(won / (total.units + units)).toFixed(2)}, or ${round(won / total.units).toFixed(2)} where a new grade replaces the old one.`);
  }
  return lines;
}
