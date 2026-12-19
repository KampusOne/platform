// Campus dates are calendar keys. Use UTC for arithmetic so travelling never
// shifts an entry to a different weekday on the student's phone.
export function dateAt(key: string, days = 0) {
  const date = new Date(key + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date;
}

export function shiftDate(key: string, days: number, months = 0) {
  const date = dateAt(key, days);
  if (months) {
    const wanted = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() + months, 1);
    const end = new Date(date);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(wanted, end.getUTCDate()));
  }
  return date.toISOString().slice(0, 10);
}

export function weekOf(key: string) {
  const weekday = dateAt(key).getUTCDay();
  return Array.from({ length: 7 }, (_, i) => shiftDate(key, i - weekday));
}

export function occursOn(entry: { occurs_on?: string | null; day_of_week: number }, key: string) {
  return entry.occurs_on ? entry.occurs_on === key : entry.day_of_week === dateAt(key).getUTCDay();
}

export function classPhase(
  entry: { starts_at: string; ends_at: string },
  key: string,
  now: { date: string; time: string },
) {
  if (key < now.date || (key === now.date && entry.ends_at.slice(0, 5) <= now.time)) return "past";
  if (key === now.date && entry.starts_at.slice(0, 5) <= now.time) return "live";
  return "upcoming";
}
