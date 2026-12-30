/** A picture in shades of grey, one byte for each point. */
export type GreyImage = { width: number; height: number; data: Uint8Array };
/** Top, left, bottom, right, from 0 to 1000 across the whole picture. */
export type WordBox = [number, number, number, number];
/** The printed lines met when walking from the words to all four sides, on the same scale as the box. */
export type LinesAround = { x: number[]; y: number[] };

type Span = { lo: number; hi: number };
/**
 * The lines that cut a strip of the picture. `upright` finds the ones that run from top to bottom, while walking from
 * left to right through the middle of the words. On a page that was photographed at an angle the walk follows the row.
 * The strip holds the words and a margin on both sides of them. A stroke of a letter ends with the word, a ruled line
 * goes on through a margin. One margin is enough, because a line may end where the next row begins. Without a margin the
 * strip is the whole side of a cell.
 */
function cutting(image: GreyImage, upright: boolean, strip: Span, margin: number, start: number, tilt: number): number[] {
  const long = upright ? image.width : image.height, wide = upright ? image.height : image.width, { data, width } = image, middle = (strip.lo + strip.hi) / 2;
  const first = Math.round(strip.lo - margin), last = Math.round(strip.hi + margin), inFrom = Math.round(strip.lo), inTo = Math.round(strip.hi), climb = upright ? tilt : -tilt;
  const step = Math.max(2, Math.round(long / 450)), reach = Math.max(1, Math.round(long / 700)), zones = [0, 1, 2].map(() => new Uint16Array(long)), rows = [0, 0, 0], row = new Float32Array(long);
  const inside = (value: number, size: number) => value < 1 ? 1 : value > size - 2 ? size - 2 : value;
  for (let j = first; j <= last; j++) {
    const zone = j < inFrom ? 0 : j <= inTo ? 1 : 2, hits = zones[zone]!, moved = -climb * (j - middle); rows[zone]!++;
    for (let i = 0; i < long; i++) {
      const along = inside(Math.round(i + moved), long), beside = inside(Math.round(j + climb * (i - start)), wide);
      row[i] = upright ? (data[(beside - 1) * width + along]! + 2 * data[beside * width + along]! + data[(beside + 1) * width + along]!) / 4 : (data[along * width + beside - 1]! + 2 * data[along * width + beside]! + data[along * width + beside + 1]!) / 4;
    }
    let marked = -1;
    for (let i = 2 * step; i < long - 2 * step; i++) {
      const here = row[i]!, before = row[i - step]!, after = row[i + step]!, start = row[i - 2 * step]!, end = row[i + 2 * step]!;
      const line = here < Math.min(before, after) - 10 || here < Math.min(start, end) - 10 || here > Math.max(before, after) + 10;
      // Two coloured boxes can also meet without a line between them.
      const meet = Math.abs(before - after) > 20 && Math.abs(before - start) < 7 && Math.abs(after - end) < 7;
      if (!line && !meet) continue;
      for (let k = Math.max(i - reach, marked + 1); k <= i + reach; k++) hits[k]!++;
      marked = i + reach;
    }
  }
  if (rows[1]! < 3) return [];
  const goesOn = (i: number) => margin ? zones[1]![i]! >= rows[1]! * 0.86 && [0, 2].some((zone) => rows[zone]! >= 3 && zones[zone]![i]! >= rows[zone]! * 0.8) : zones[1]![i]! >= rows[1]! * 0.9;
  const lines: number[] = [], most = 8 * step;
  for (let i = 0; i < long; i++) {
    if (!goesOn(i)) continue;
    let end = i; while (end < long && goesOn(end)) end++;
    if (end - i <= most) lines.push((i + end - 1) / 2);
    i = end;
  }
  return lines;
}
/**
 * Where to look for a line once the cell is known: along its whole side, beside the words and a good deal beyond them.
 * In a tight cell the letters are nearly as high as the cell, so there the line also has to go on in the next cell.
 */
function besideWords(lines: number[], words: Span): { strip: Span; margin: number } | null {
  const size = words.hi - words.lo, before = lines.filter((line) => line <= words.lo + size / 3).at(-1), after = lines.find((line) => line >= words.hi - size / 3);
  if (before === undefined || after === undefined || after - before < 12) return null;
  const more = Math.max(size * 0.8, 12), lo = Math.max(before + 4, words.lo - more), hi = Math.min(after - 4, words.hi + more);
  if (hi - lo < Math.max(14, size * 1.4)) return { strip: { lo: before + 3, hi: after - 3 }, margin: Math.max(8, (after - before) * 0.6) };
  const extra = size < 100 ? Math.max(0, (hi - lo - 150) / 2) : 0;
  return { strip: { lo: lo + extra, hi: hi - extra }, margin: 0 };
}
const scaled = (values: number[], size: number) => values.map((value) => Math.round(value * 10_000 / size) / 10);

/**
 * A picture model says well where words stand, and badly how many hours a joined box covers.
 * The printed lines around the words know. This walks from every box of words to the lines around it.
 * `climb` says how much a level row of the page goes down from left to right, on the scale of the boxes.
 */
export function linesAround(image: GreyImage, boxes: WordBox[], climb = 0): LinesAround[] {
  const { width: w, height: h } = image, tilt = Math.max(-0.2, Math.min(0.2, climb * h / w));
  if (image.data.length < w * h) return boxes.map(() => ({ x: [], y: [] }));
  return boxes.map(([top, left, bottom, right]) => {
    const y = (top + bottom) * h / 2000, x = (left + right) * w / 2000, tall = (bottom - top) * h / 1000, broad = (right - left) * w / 1000;
    if (!(tall > 0 && broad > 0)) return { x: [], y: [] };
    // The box around tilted words is larger than the words.
    const high = Math.max(tall * 0.35, tall - broad * Math.abs(tilt)), wide = Math.max(broad * 0.6, broad - tall * Math.abs(tilt)), down = { lo: y - high / 2, hi: y + high / 2 }, over = { lo: x - wide / 2, hi: x + wide / 2 };
    const upright = cutting(image, true, down, Math.max(5, h / 220, Math.min(high * 0.4, h / 60)), x, tilt), level = cutting(image, false, over, Math.max(6, w / 180, Math.min(wide * 0.15, w / 60)), y, tilt);
    // The first walk finds the cell. The second one asks for lines along its whole side, which a letter can hardly pretend to be.
    const sideX = besideWords(level, down), sideY = besideWords(upright, over);
    return { x: scaled(sideX ? cutting(image, true, sideX.strip, sideX.margin, x, tilt) : upright, w), y: scaled(sideY ? cutting(image, false, sideY.strip, sideY.margin, y, tilt) : level, h) };
  });
}
