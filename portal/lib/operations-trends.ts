type Point = { x: string; y: number };

/** Server daily buckets use Nigerian local dates, independently of the operator's clock. */
export function fillDays<T extends { day: string }>(rows: T[], days: number, pick: (row: T) => number, now: number) {
  const byDay = new Map(rows.map(row => [row.day, Number(pick(row))]));
  // Never parse a localized date string. Browsers can choose different separators.
  const parts = new Intl.DateTimeFormat("en-NG", { timeZone: "Africa/Lagos", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(now);
  const value = (type: "year" | "month" | "day") => Number(parts.find(part => part.type === type)?.value);
  const today = Date.UTC(value("year"), value("month") - 1, value("day"), 12);
  return Array.from({ length: days }, (_, index): Point => {
    const x = new Date(today - (days - index - 1) * 86400000).toISOString().slice(0, 10);
    const y = byDay.get(x);
    return { x, y: y !== undefined && Number.isFinite(y) ? y : 0 };
  });
}

/** Exclude the in-progress day on both sides of the comparison. No infinite percentages. */
export function weeklyChange(points: Point[]) {
  if (points.length < 15) return null;
  const sum = (series: Point[]) => series.reduce((n, p) => n + p.y, 0);
  const previous = sum(points.slice(-15, -8)), current = sum(points.slice(-8, -1));
  return { previous, current, change: previous ? Math.round((current - previous) * 100 / previous) : null };
}

export function describeDaily(points: Point[]) {
  if (!points.length) return null;
  const peak = points.reduce((a, b) => a.y >= b.y ? a : b);
  const total = points.reduce((sum, point) => sum + point.y, 0);
  return { peak, total, average: Number((total / points.length).toFixed(1)) };
}
