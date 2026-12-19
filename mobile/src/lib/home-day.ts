export type AgendaItem = {
  id: string;
  title: string;
  course_code?: string | null;
  venue?: string | null;
  lecturer?: string | null;
  starts_at: string;
  ends_at: string;
};

export type Home = {
  profile?: { first_name?: string | null; display_name?: string } | null;
  today: AgendaItem[];
  campusClock: { date: string; timeZone: string };
  streak_days?: number | null;
};

// Use the campus day even when the phone is in a different time zone.
// All KampusOne campuses currently use WAT, matching the Worker.
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: "Africa/Lagos",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export function campusNow(at: Date) {
  const parts = Object.fromEntries(clock.formatToParts(at).map((part) => [part.type, part.value]));
  return {
    date: [parts.year, parts.month, parts.day].join("-"),
    time: parts.hour + ":" + parts.minute,
    hour: Number(parts.hour),
  };
}

const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export function homeForDate(input: Home | null | undefined, date: string): Home | null {
  if (!input || input.campusClock?.date !== date || !Array.isArray(input.today)) return null;
  const today = input.today
    .filter(
      (item) =>
        item &&
        typeof item.id === "string" &&
        typeof item.title === "string" &&
        validTime.test(item.starts_at) &&
        validTime.test(item.ends_at) &&
        item.ends_at > item.starts_at,
    )
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  return { ...input, today };
}

export function courseName(item: AgendaItem) {
  const code = typeof item.course_code === "string" ? item.course_code.trim() : "";
  return code || item.title.trim() || "Class";
}

// Imported schedules sometimes put the code at the end of a long title.
export function compactCourse(label: string) {
  const code = label.match(/\(([A-Z]{2,5}\s?\d{3,4}[A-Z]?)\)\s*$/i);
  return code?.[1] ?? label;
}

export function scheduleAt(today: AgendaItem[], time: string) {
  const remaining = today.filter((entry) => entry.ends_at > time);
  const next = remaining[0];
  const inProgress = Boolean(next && next.starts_at <= time);
  // Provisional revision shortcut. Prefer today's current or next class, then the last class.
  const focus = next ?? today[today.length - 1];
  const subject = focus ? courseName(focus) : "";
  return { remaining, next, inProgress, subject };
}

export function greetingsFor(hour: number, name: string) {
  const greetings = [
    hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening",
    "Ndewo",
    hour < 18 ? "Bonjour" : "Bonsoir",
    "Báwo ni",
    "Sannu",
  ];
  const first = name.trim().split(/\s+/)[0];
  return greetings.map((greeting) => greeting + (first ? ", " + first : "") + "!");
}

export function greetingAt(hour: number, index: number, name: string) {
  const messages = greetingsFor(hour, name);
  return messages[index % messages.length]!;
}
