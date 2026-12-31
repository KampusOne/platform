import { codesOnLine, type ResultCourse, type ResultSheet, type ResultTerm } from "./academic-result";

/**
 * A result sheet is looked at twice: once as a whole page, once in sharp strips. Here the two copies become one.
 * What both saw is certain. Where they differ, the totals printed on the page decide, then a third look, and
 * whatever is still open is told to the student. Nothing is dropped in silence.
 */
const letters = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "");
const cellsOf = (line: string) => line.split("|").map(letters).filter(Boolean);
const serialOf = (line: string) => { const first = line.split("|")[0]!.trim(); return line.includes("|") && /^\d{1,2}[.)]?$/.test(first) ? parseInt(first, 10) : null; };
/** "PHY 113" and "PHY 118" are one sign apart. */
export const near = (a: string, b: string) => { const one = letters(a), two = letters(b); if (one === two) return true; if (one.length !== two.length) return false; let apart = 0; for (let i = 0; i < one.length; i++) if (one[i] !== two[i]) apart++; return apart === 1; };
function sameLine(a: string, b: string) {
  const one = codesOnLine(a), two = codesOnLine(b);
  if (one.length !== two.length) return false;
  if (!one.length) { const left = letters(a), right = letters(b); return left.length > 3 && (left === right || left.length > 12 && (left.startsWith(right.slice(0, 14)) || right.startsWith(left.slice(0, 14))) && Math.abs(left.length - right.length) < 6); }
  const first = serialOf(a), second = serialOf(b);
  if (first !== null && second !== null && first !== second) return false;
  if (one.every((code, index) => code === two[index])) return true;
  // The same line with one sign read differently: the rest of it is the same.
  const cells = new Set(cellsOf(a)), shared = cellsOf(b).filter((cell) => cells.has(cell)).length;
  return one.every((code, index) => near(code, two[index]!)) && shared >= Math.max(2, cellsOf(b).length - 2);
}
/** Joins the copies of strips that overlap. A line at the edge may be cut in half, so the copy from further inside wins. */
export function stitch(parts: (string | null)[]): string {
  const lists = parts.map((part) => (part ?? "").split("\n").map((line) => line.trim()).filter((line) => line && !/^[\s|:=-]+$/.test(line) && !/^```/.test(line)));
  let whole = lists[0] ?? [];
  for (const next of lists.slice(1)) {
    let best: { up: number; down: number; inside: number } | null = null;
    for (let down = 0; down < Math.min(6, next.length); down++) for (let back = 0; back < Math.min(6, whole.length); back++) {
      const up = whole.length - 1 - back, inside = Math.min(back, down) * 10 - Math.abs(back - down);
      if (sameLine(whole[up]!, next[down]!) && (!best || inside > best.inside)) best = { up, down, inside };
    }
    if (!best) { whole = [...whole, ...next]; continue; }
    const { up, down } = best, kept = whole.length - 1 - up >= down ? whole[up]! : next[down]!;
    whole = [...whole.slice(0, up), kept, ...next.slice(down + 1)];
  }
  return whole.join("\n");
}

type Place = { term: ResultTerm; course: ResultCourse };
const placesOf = (sheet: ResultSheet): Place[] => sheet.terms.flatMap((term) => term.courses.map((course) => ({ term, course })));
/** A course that is not certain yet, with everything that was read for it. */
export type Doubt = { course: ResultCourse; term: ResultTerm; units: (number | null)[]; grades: (string | null)[]; /** Only one of the two copies has this line. */ lonely?: "page" | "strips" };
export type Joined = { sheet: ResultSheet; doubts: Doubt[] };
const copyOf = (sheet: ResultSheet): ResultSheet => ({ ...sheet, terms: sheet.terms.map((term) => ({ ...term, courses: term.courses.map((course) => ({ ...course })) })) });

/** The strips know the lines better, the page knows better which semester they belong to. */
export function join(page: ResultSheet | null, strips: ResultSheet | null): Joined {
  const count = (sheet: ResultSheet | null) => sheet ? placesOf(sheet).length : 0;
  if (!count(page) || !count(strips)) return { sheet: copyOf((count(page) ? page : strips) ?? page ?? strips!), doubts: [] };
  const sheet = copyOf(page!), held = placesOf(sheet), open = new Set(held), partner = new Map<ResultCourse, Place>(), sharp = placesOf(strips!);
  const pair = (test: (one: ResultCourse, two: ResultCourse) => boolean) => { for (const { course } of sharp) if (!partner.has(course)) { const found = [...open].find((place) => test(place.course, course)); if (found) { partner.set(course, found); open.delete(found); } } };
  pair((one, two) => one.code === two.code && one.grade === two.grade && one.score === two.score);
  pair((one, two) => one.code === two.code && (one.score !== null && one.score === two.score || one.grade !== null && one.grade === two.grade));
  pair((one, two) => one.code === two.code);
  pair((one, two) => near(one.code, two.code) && one.grade === two.grade && (one.score === two.score || one.units === two.units));
  const doubts: Doubt[] = [];
  let before: Place | null = null;
  for (const { course, term } of sharp) {
    const found = partner.get(course);
    if (!found) {
      // A line that only the sharp copy has. It belongs where its neighbour stands.
      const home: ResultTerm = before?.term ?? sheet.terms.find((item) => item.session === term.session && item.semester === term.semester && item.level === term.level) ?? sheet.terms[0]!, added = { ...course };
      home.courses.splice(before ? home.courses.indexOf(before.course) + 1 : 0, 0, added);
      before = { term: home, course: added };
      doubts.push({ course: added, term: home, units: [course.units], grades: [course.grade], lonely: "strips" });
      continue;
    }
    const own = found.course, units = [course.units, own.units], grades = [course.grade, own.grade];
    if (own.code !== course.code) own.code = course.code;
    own.title = course.title.length > own.title.length ? course.title : own.title;
    own.units = course.units ?? own.units; own.grade = course.grade ?? own.grade; own.score = course.score ?? own.score;
    if (!own.grade) delete own.fromScore; else if (course.fromScore) own.fromScore = true;
    if (units[0] !== null && units[1] !== null && units[0] !== units[1] || grades[0] !== null && grades[1] !== null && grades[0] !== grades[1]) doubts.push({ course: own, term: found.term, units, grades });
    before = found;
  }
  for (const place of open) doubts.push({ course: place.course, term: place.term, units: [place.course.units], grades: [place.course.grade], lonely: "page" });
  sheet.printedUnits = [...new Set([...page!.printedUnits, ...strips!.printedUnits])]; sheet.printedAverages = [...new Set([...page!.printedAverages, ...strips!.printedAverages])];
  sheet.points = { ...strips!.points, ...page!.points }; sheet.holes = strips!.holes.length && page!.holes.length ? strips!.holes : [];
  return { sheet, doubts };
}

const worth: Record<string, number> = { A: 5, B: 4, C: 3, D: 2, E: 1, F: 0 };
const unitSum = (courses: ResultCourse[]) => courses.reduce((sum, course) => sum + (course.units ?? 0), 0);
/** The average the way the page would print it. Two scales are tried, because the page does not always say which it uses. */
const averagesOf = (courses: ResultCourse[], points: Record<string, number>) => {
  const units = unitSum(courses); if (!units || courses.some((course) => !course.grade || course.units === null)) return [];
  return [{ ...worth, ...points }, { A: 4, B: 3, C: 2, D: 1, E: 0, F: 0, ...points }].map((scale) => courses.reduce((sum, course) => sum + (course.units ?? 0) * ((scale as Record<string, number>)[course.grade!] ?? (scale as Record<string, number>)[course.grade![0]!] ?? 0), 0) / units);
};
const printed = (values: number[], wanted: number[]) => wanted.some((want) => values.some((value) => Math.abs(value - want) < 0.0151));
/** Which totals of the page a semester meets: 0 none, 1 the units, 2 the units and the average. */
export function proof(term: Pick<ResultTerm, "courses">, sheet: ResultSheet): 0 | 1 | 2 {
  if (!term.courses.length || !sheet.printedUnits.includes(unitSum(term.courses))) return 0;
  return sheet.printedAverages.length && printed(averagesOf(term.courses, sheet.points), sheet.printedAverages) ? 2 : 1;
}
/** Tries what was read for the open lines until the printed totals agree. Returns the doubts that remain. */
export function settleByTotals({ sheet, doubts }: Joined): Doubt[] {
  if (!sheet.printedUnits.length) return doubts;
  const left: Doubt[] = [];
  for (const term of sheet.terms) {
    const own = doubts.filter((doubt) => doubt.term === term);
    if (!own.length) continue;
    const choices = own.map((doubt) => {
      const units = [...new Set(doubt.units.filter((value): value is number => value !== null))], grades = [...new Set(doubt.grades.filter((value): value is string => value !== null))];
      const real = (units.length ? units : [null]).flatMap((unit) => (grades.length ? grades : [null]).map((grade) => ({ unit, grade, there: true })));
      return doubt.lonely ? [...real, { unit: null, grade: null, there: false }] : real;
    });
    const all = choices.reduce((product, list) => product * list.length, 1);
    let best: { pick: number[]; proof: 0 | 1 | 2; away: number } = { pick: own.map(() => 0), proof: 0, away: 0 };
    if (all <= 4096) for (let n = 0; n < all && best.proof < 2; n++) {
      let rest = n; const pick = choices.map((list) => { const at = rest % list.length; rest = Math.floor(rest / list.length); return at; });
      const trial = term.courses.flatMap((course) => { const at = own.findIndex((doubt) => doubt.course === course); if (at < 0) return [course]; const chosen = choices[at]![pick[at]!]!; return chosen.there ? [{ ...course, units: chosen.unit, grade: chosen.grade }] : []; });
      const found = proof({ courses: trial }, sheet), away = pick.filter(Boolean).length;
      // With several ways to reach the same total, the one that changes the least is taken.
      if (found > best.proof || found === best.proof && found > 0 && away < best.away) best = { pick, proof: found, away };
    }
    if (!best.proof) { left.push(...own); continue; }
    own.forEach((doubt, index) => {
      const chosen = choices[index]![best.pick[index]!]!;
      if (!chosen.there) { term.courses.splice(term.courses.indexOf(doubt.course), 1); return; }
      doubt.course.units = chosen.unit;
      // The units are proved by their total. A grade only by the average.
      if (best.proof === 2) doubt.course.grade = chosen.grade;
      else if (new Set(doubt.grades.filter(Boolean)).size > 1) left.push({ ...doubt, units: [chosen.unit] });
    });
  }
  return left;
}
/** A third look at the open lines. Two of three win. What nobody could confirm stays open. */
export function vote(doubts: Doubt[], again: ResultSheet[]): Doubt[] {
  const third = again.flatMap((sheet) => placesOf(sheet).map((place) => place.course)), most = <T>(values: (T | null)[]) => { const real = values.filter((value): value is T => value !== null); return real.find((value) => real.filter((other) => other === value).length > 1) ?? null; };
  return doubts.flatMap((doubt) => {
    const found = third.find((course) => course.code === doubt.course.code); if (!found) return [doubt];
    const units = [...doubt.units, found.units], grades = [...doubt.grades, found.grade], unit = most(units), grade = most(grades);
    if (unit !== null) doubt.course.units = unit;
    if (grade !== null) doubt.course.grade = grade;
    return unit !== null && grade !== null ? [] : [{ ...doubt, units, grades }];
  });
}
/** Semesters whose printed total is larger than what was read. A line is missing there. */
export function shortTerms(sheet: ResultSheet) {
  if (!sheet.printedUnits.length || sheet.terms.length !== sheet.printedUnits.length) return [];
  return sheet.terms.flatMap((term, index) => { const read = unitSum(term.courses), said = sheet.printedUnits[index]!; return read < said && term.courses.every((course) => course.units !== null) ? [{ term, read, said }] : []; });
}
