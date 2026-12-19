import type { CalendarDate } from "./calendar-recovery";

// WAT is UTC+1 year round. Keep date-only calendar values independent of the phone's timezone.
export function campusDay(now = Date.now()) {
  return new Date(now + 3600000).toISOString().slice(0, 10);
}
export function trailFocus(rows: CalendarDate[], day: string) {
  let active = -1,
    next = -1,
    last = -1;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.starts_on <= day && r.ends_on >= day) {
      // Prefer the most specific overlapping period (a break inside a longer semester).
      if (
        active < 0 ||
        Date.parse(r.ends_on) - Date.parse(r.starts_on) <
          Date.parse(rows[active]!.ends_on) - Date.parse(rows[active]!.starts_on)
      )
        active = i;
    } else if (r.starts_on > day) {
      if (next < 0 || r.starts_on < rows[next]!.starts_on) next = i;
    } else if (last < 0 || r.ends_on > rows[last]!.ends_on) last = i;
  }
  return {
    index: active >= 0 ? active : next >= 0 ? next : last,
    status: active >= 0 ? "Now" : next >= 0 ? "Up next" : last >= 0 ? "Last date" : "No dates",
  };
}

// Each bend is a quarter circle, a straight section and a second quarter circle.
// Sample the same geometry for the runner and the lane, including along the straight.
export function bendPoints(span: number, r: number) {
  const a = span - 2 * r;
  return Array.from({ length: 19 }, (_, i) => {
    const t = i / 18,
      theta = Math.min(t, 1 - t) * Math.PI * 1.5;
    if (i <= 6) return { x: r * (1 - Math.cos(theta)), y: r * Math.sin(theta) };
    if (i >= 12) return { x: span - r * (1 - Math.cos(theta)), y: r * (2 - Math.sin(theta)) };
    return { x: r + (a * (i - 6)) / 6, y: r };
  });
}

// Give each segment time proportional to its actual length. The wide crossing
// used to receive only one third of the bend time, making the runner jump.
export function trailInputs(x: number[], y: number[], offset: number, step: number) {
  const distances = [0];
  for (let i = 1; i < x.length; i++) {
    distances.push(distances[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, y[i]! - y[i - 1]!));
  }
  const length = distances[distances.length - 1]!;
  return distances.map((distance) => offset + step * (distance / length));
}

export function trailDestination(start: number, end: number, step: number, count: number, velocity = 0) {
  const moved = end - start;
  const flick = Math.abs(moved) > 7 && Math.abs(velocity) > 0.32;
  const direction = Math.sign(moved);
  const goal = Math.round(start / step);
  const nearest = Math.round(end / step);
  const advance = flick || Math.abs(moved) >= step * 0.23;
  const target = advance && goal === nearest ? goal + direction : nearest;
  return Math.max(0, Math.min(count - 1, target));
}

// A brief pause absorbs the last native scroll event. Smoothstep has zero
// velocity at departure and arrival and cannot overshoot short distances.
export function trailProgress(elapsed: number, distanceInStops: number) {
  const duration = Math.min(1450, 440 + 520 * Math.sqrt(Math.abs(distanceInStops)));
  const t = Math.min(1, Math.max(0, (elapsed - 55) / duration));
  return t * t * (3 - 2 * t);
}

// A single runner crosses two mirrored lanes before the path repeats. Subtract
// the scroll distance from world Y once since the runner is above the list.
export function runnerPath(width: number, step: number) {
  const span = Math.max(1, width - 86);
  const r = Math.min(50, span * 0.24);
  const bend = bendPoints(span, r);
  const x = [0, ...bend.map((p) => p.x), span];
  const y = [0, ...bend.map((p) => p.y + step / 2 - r), step];
  const times = trailInputs(x, y, 0, step);
  const dy = y.map((value, i) => value - times[i]!);
  return {
    input: times.concat(times.slice(1).map((n) => step + n)),
    horizontal: x.concat(x.slice(1).map((n) => span - n)),
    vertical: dy.concat(dy.slice(1)),
  };
}

// Rows are ordered by start date. A long running semester may contain a
// holiday. Keep moving forward after that holiday instead of returning to
// the semester's starting point. Leave a multi-day stop in its last quarter.
export function trailPosition(rows: CalendarDate[], day: string) {
  const current = Date.parse(day);
  if (!Number.isFinite(current) || !rows.length) return 0;
  let i = 0;
  while (i + 1 < rows.length && rows[i + 1]!.starts_on <= day) i++;
  const event = rows[i]!;
  const next = rows[i + 1];
  if (!next || day <= event.starts_on) return i;
  const start = Date.parse(event.starts_on);
  const arrival = Date.parse(next.starts_on);
  const end = Math.max(start, Math.min(Date.parse(event.ends_on), arrival - 86_400_000));
  const departure = end - Math.min(4 * 86_400_000, (end - start) * .25);
  if (current <= departure || arrival <= departure) return i;
  return i + Math.min(1, (current - departure) / (arrival - departure));
}
