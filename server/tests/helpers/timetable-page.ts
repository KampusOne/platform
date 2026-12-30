import type { GreyImage, WordBox } from "../../../packages/contracts/src/ruled-lines";
import type { Place } from "../../src/lib/timetable-places";

/** A page with days across the top, 1010 by 900. Boxes grow downwards and cover one to three hours. */
const week: [first: number, last: number, code: string, room: string][][] = [
  [[0, 2, "NSC 301", "LH 4"], [3, 4, "ANA 303", "LAB 2"], [6, 9, "NSC 305", "CLINIC"]], [[1, 2, "PIO 301", "LH 1"], [2, 4, "NSC 307", "LH 4"], [7, 9, "BCH 311", "LT 5"]], [[0, 3, "NSC 309", "CLINIC"], [4, 5, "GST 311", "HALL C"]],
  [[2, 3, "ANA 303", "LAB 2"], [3, 5, "PIO 301", "LH 1"], [6, 8, "NSC 301", "LH 4"]], [[0, 1, "BCH 311", "LT 5"], [1, 4, "NSC 311", "LH 2"], [7, 8, "GST 311", "HALL C"]],
];
const X = (day: number) => 150 + day * 166, Y = (hour: number) => 120 + hour * 84, clock = (hour: number) => String(8 + hour).padStart(2, "0") + ":00";
export const truth = week.flatMap((day, i) => day.map(([first, last, code, room]) => `${i + 1} ${clock(first)}-${clock(last)} ${code} ${room}`));
export function page(lines = true): GreyImage {
  const width = 1010, height = 900, data = new Uint8Array(width * height).fill(246), ink = (x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data[y * width + x] = 40; };
  const box = (x0: number, y0: number, x1: number, y1: number) => { if (!lines) return; ink(x0, y0, x1, y0 + 2); ink(x0, y1, x1 + 2, y1 + 2); ink(x0, y0, x0 + 2, y1); ink(x1, y0, x1 + 2, y1); };
  // Every letter is a straight stroke, the kind that looks most like a ruled line.
  const words = (text: string, x0: number, x1: number, y: number) => { const left = Math.round((x0 + x1 - text.length * 12) / 2); for (const [i, letter] of [...text].entries()) if (letter !== " ") ink(left + i * 12, y, left + i * 12 + 3, y + 14); };
  box(10, 80, 150, 120); ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"].forEach((day, i) => { box(X(i), 80, X(i + 1), 120); words(day, X(i), X(i + 1), 93); });
  for (let hour = 0; hour < 9; hour++) { box(10, Y(hour), 150, Y(hour + 1)); words("8.00-9.00", 10, 150, Y(hour) + 34); }
  week.forEach((day, i) => { let at = 0; for (const [first, last, code, room] of [...day, [9, 9, "", ""] as const]) { for (; at < first; at++) box(X(i), Y(at), X(i + 1), Y(at + 1)); if (!code) break; box(X(i), Y(first), X(i + 1), Y(last)); const middle = Math.round((Y(first) + Y(last)) / 2); words(code, X(i), X(i + 1), middle - 22); words(room, X(i), X(i + 1), middle + 6); at = last; } });
  return { width, height, data };
}
/** What Gemma 4 answered for this page on 30 December 2026: where the words stand, to the point. */
export const places: Place[] = `105,46,126,95 TIME;105,197,126,277 MONDAY;105,354,126,427 TUESDAY;105,497,126,601 WEDNESDAY;105,664,126,761 THURSDAY;105,834,126,901 FRIDAY;161,27,182,125 8.00-9.00;197,185,218,267 NSC 301;233,208,254,245 LH 4;158,834,179,927 BCH 311;194,851,215,908 LT 5;257,27,278,137 9.00-10.00;244,351,265,433 PIO 301;279,368,300,416 LH 1;244,514,265,586 NSC 309;279,511,300,589 CLINIC;350,27,371,137 10.00-11.00;387,351,407,433 NSC 307;423,368,444,416 LH 4;347,673,368,755 ANA 303;383,689,404,741 LAB 2;347,834,368,927 NSC 311;383,851,404,908 LH 2;430,27,451,137 11.00-12.00;430,185,451,267 ANA 303;466,201,487,253 LAB 2;466,673,487,755 PIO 301;502,689,523,741 LH 1;543,27,564,137 12.00-1.00;524,514,545,586 GST 311;560,511,581,589 HALL C;625,27,646,125 1.00-2.00;717,27,738,125 2.00-3.00;798,185,819,267 NSC 305;834,192,855,260 CLINIC;834,351,855,433 BCH 311;870,368,891,416 LT 5;765,673,786,755 NSC 301;801,689,822,741 LH 4;814,834,835,927 GST 311;850,834,871,921 HALL C;834,27,855,125 3.00-4.00;915,27,936,125 4.00-5.00`
  .split(";").map((line) => { const [box, ...text] = line.split(" "); return { text: text.join(" "), box: box!.split(",").map(Number) as WordBox }; });
/** The copy of the same page. The words are right, but only two of the fourteen boxes have the right hours. */
export const copy = `# DEPARTMENT OF NURSING SCIENCE
# 300 LEVEL SECOND SEMESTER
TIME | MONDAY | TUESDAY | WEDNESDAY | THURSDAY | FRIDAY
8.00-9.00 | NSC 301 LH 4 | PIO 301 LH 1 | NSC 309 CLINIC | - | BCH 311 LT 5
9.00-10.00 | NSC 301 LH 4 | PIO 301 LH 1 | NSC 309 CLINIC | - | BCH 311 LT 5
10.00-11.00 | NSC 301 LH 4 | NSC 307 LH 4 | NSC 309 CLINIC | ANA 303 LAB 2 | NSC 311 LH 2
11.00-12.00 | ANA 303 LAB 2 | NSC 307 LH 4 | NSC 309 CLINIC | ANA 303 LAB 2 | NSC 311 LH 2
12.00-1.00 | - | NSC 307 LH 4 | GST 311 HALL C | PIO 301 LH 1 | -
1.00-2.00 | - | - | GST 311 HALL C | PIO 301 LH 1 | -
2.00-3.00 | NSC 305 CLINIC | BCH 311 LT 5 | - | NSC 301 LH 4 | -
3.00-4.00 | NSC 305 CLINIC | BCH 311 LT 5 | - | NSC 301 LH 4 | GST 311 HALL C
4.00-5.00 | NSC 305 CLINIC | BCH 311 LT 5 | - | NSC 301 LH 4 | GST 311 HALL C`;
