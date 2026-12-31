import { gradeWorth, round, type ResultAverages, type ResultCourse, type ResultSheet, type ResultTerm } from "./academic-result";
import { blocks, coursesOf, proof } from "./result-looks";

/**
 * What a result means, worked out in code: the class it stands in, how far the next one is and which courses weigh
 * most. The app shows these lines and Kira explains them. Nobody adds anything up from memory.
 */
type Step = { name: string; from: number };
/** The limits most universities use on the 5-point scale, and polytechnics on the 4-point one. A school's handbook goes first, so every line that uses them says "usual". */
const university: Step[] = [{ name: "First Class", from: 4.5 }, { name: "Second Class Upper", from: 3.5 }, { name: "Second Class Lower", from: 2.4 }, { name: "Third Class", from: 1.5 }, { name: "Pass", from: 1 }];
const diploma: Step[] = [{ name: "Distinction", from: 3.5 }, { name: "Upper Credit", from: 3 }, { name: "Lower Credit", from: 2.5 }, { name: "Pass", from: 2 }];

export type Judged = { sheet: ResultSheet; averages: ResultAverages; school: Record<string, number> | null };
const two = (value: number) => value.toFixed(2), up = (value: number) => Math.ceil(value * 100 - 1e-6) / 100;
const list = (names: string[]) => names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names.at(-1);
const semesterNames = ["", "First semester", "Second semester", "Third semester"];
export const termName = (term: Pick<ResultTerm, "session" | "semester" | "level" | "repeated">, index = 0) =>
  ([term.session, term.level ? term.level + " level" : "", semesterNames[term.semester ?? 0]].filter(Boolean).join(", ") || (index ? "Part " + (index + 1) : "This result")) + (term.repeated ? ", courses taken again" : "");

/** Semester by semester, the way the page prints them: a course that was taken twice in one table counts twice in it. */
export const semesters = ({ sheet, averages: sums }: Judged) => blocks(sheet).map(({ terms }) => {
  const own = terms.map((term) => sums.terms[sheet.terms.indexOf(term)]!), units = own.reduce((sum, item) => sum + item.units, 0), points = round(own.reduce((sum, item) => sum + item.points, 0));
  return { terms, units, points, average: units ? round(points / units) : null, name: termName(terms[0]!, sheet.terms.indexOf(terms[0]!)) };
});
/** Every attempt at a course, in the order of the page. */
function attempts(sheet: ResultSheet) {
  const found = new Map<string, ResultCourse[]>();
  for (const course of sheet.terms.flatMap((term) => term.courses)) if (course.units && course.grade) found.set(course.code, [...(found.get(course.code) ?? []), course]);
  return found;
}
export function resultInsight(read: Judged): string[] {
  const { sheet, averages: sums, school } = read, { units, points, average } = sums.total, terms = semesters(read);
  if (average === null || !units) return [];
  const { worth, top, diploma: polytechnic } = gradeWorth(sheet, school), value = (course: ResultCourse) => worth(course.grade!) ?? 0, lines: string[] = [], several = terms.length > 1, name = several ? "CGPA" : "GPA";
  const ladder = top === 5 ? university : top === 4 && polytechnic ? diploma : null, tried = attempts(sheet), last = [...tried.values()].map((all) => all.at(-1)!);
  // The load of the latest semester is the best guess for the next one. A page can hold a whole year, and nobody takes that many units at once.
  const load = Math.min(24, Math.max(12, terms.at(-1)?.units || 20));
  if (ladder) {
    const at = ladder.findIndex((step) => average >= step.from), step = ladder[at], next = at < 0 ? ladder.at(-1)! : ladder[at - 1];
    lines.push(step ? `${several ? "Your CGPA of" : "A GPA of"} ${two(average)} ${several ? "stands in" : "is at the level of"} ${step.name} (from ${two(step.from)} on the usual ${top}-point scale).` : `${two(average)} is below ${two(next!.from)}, where a ${next!.name} usually starts. Ask your department early what applies there, because the next semester can still turn it.`);
    if (next) {
      const needed = up((next.from * (units + load) - points) / load);
      lines.push(needed <= top ? `${next.name} starts at ${two(next.from)}, ${two(round(next.from - average))} away. With ${load} more units, a semester GPA of ${two(Math.max(needed, next.from))} gets you there.` : `${next.name} starts at ${two(next.from)}. That takes about ${Math.ceil((next.from * units - points) / (top - next.from))} more units with nothing but A.`);
    } else if (step) {
      const keep = up((step.from * (units + load) - points) / load);
      lines.push(`You keep it as long as the next ${load} units average at least ${two(Math.max(0, keep))}.`);
    }
  }
  const costly = last.map((course) => ({ course, lost: course.units! * (top - value(course)) })).filter((item) => item.lost > 0).sort((a, b) => b.lost - a.lost).slice(0, 3);
  const named = costly.map(({ course, lost }) => `${course.code} (${course.grade}, ${course.units} ${course.units === 1 ? "unit" : "units"}, ${round(lost)} ${lost === 1 ? "point" : "points"})`);
  if (named.length) lines.push(named.length > 1 ? `These courses cost you the most points: ${list(named)}.` : `Only ${named[0]} cost you points.`);
  const failed = last.filter((course) => value(course) === 0), pass = worth("C");
  if (failed.length && pass) {
    const more = failed.reduce((sum, course) => sum + course.units!, 0), won = more * pass;
    lines.push(`Not passed yet: ${list(failed.map((course) => course.code))}. Passed later with a C, your ${name} would be ${two(round((points + won) / (units + more)))} when both attempts count, or ${two(round((points + won) / units))} when the new grade replaces the old one.`);
  }
  const again = [...tried].filter(([, all]) => all.length > 1);
  if (again.length) {
    const fewer = last.reduce((sum, course) => sum + course.units!, 0), kept = last.reduce((sum, course) => sum + course.units! * value(course), 0);
    lines.push(`Taken more than once: ${list(again.slice(0, 6).map(([code, all]) => `${code} (${all.map((course) => course.grade).join(", then ")})`))}. Every attempt is counted here. If your school counts only the last one, your ${name} is ${two(round(kept / fewer))}.`);
  }
  const ranked = terms.filter((term) => term.average !== null).sort((a, b) => b.average! - a.average!), best = ranked[0], weakest = ranked.at(-1);
  if (best && weakest && best.average !== weakest.average) lines.push(`Best semester: ${best.name} with ${two(best.average!)}. Weakest: ${weakest.name} with ${two(weakest.average!)}.`);
  return lines;
}

export type Unclear = { unsure?: string[]; short?: { term: ResultTerm; read: number; said: number }[]; holes?: number[] };
/** What the student should compare with the page. Nothing that is uncertain stays silent. */
export function resultChecks({ sheet, averages: sums, unsure = [], short = [], holes = [] }: Judged & Unclear): string[] {
  const lines: string[] = [], named = (codes: string[]) => list(codes.slice(0, 8)) + (codes.length > 8 ? " and more" : "");
  if (unsure.length) lines.push(`Compare ${named(unsure)} with your result. ${unsure.length === 1 ? "It was" : "They were"} hard to read.`);
  for (const { term, read, said } of short.slice(0, 4)) lines.push(`${termName(term, sheet.terms.indexOf(term))}: the page says ${said} units, and the courses that could be read add up to ${read}. A course may be missing.`);
  if (holes.length) lines.push(`${holes.length === 1 ? "Line" : "Lines"} ${named(holes.map(String))} of the table could not be read.`);
  if (sums.missing.length) lines.push(`Not counted yet: ${named(sums.missing.map((item) => `${item.code} (${item.needs})`))}.`);
  return lines;
}
/** True when every semester adds up to the total that is printed under it. */
export const addsUp = (sheet: ResultSheet) => { const all = blocks(sheet); return all.length > 0 && all.every((block) => block.own && proof(coursesOf(block), block, sheet.points) > 0); };
