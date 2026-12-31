import type { Alarm } from "./alarms";
export type AlarmFollowupKind = "CLASS" | "EXAM" | "OTHER";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** All academic alarm dates use Africa/Lagos, regardless of the device's zone. */
export function campusDateKey(milliseconds = Date.now()): string {
  return new Date(milliseconds + 3_600_000).toISOString().slice(0, 10);
}

export function validExamId(value: unknown): boolean {
  return typeof value === "string" && UUID.test(value);
}

/** Timetable ownership beats a stale/misrouted examId parameter. */
export function alarmFollowupKind(input: {
  timetableEntryId?: unknown;
  examId?: unknown;
  classStartsAt?: unknown;
  courseCode?: unknown;
}): AlarmFollowupKind {
  if (typeof input.timetableEntryId === "string" && input.timetableEntryId.length > 0) return "CLASS";
  if (validExamId(input.examId)) return "EXAM";
  if (
    (typeof input.classStartsAt === "string" && input.classStartsAt.length > 0) ||
    (typeof input.courseCode === "string" && input.courseCode.length > 0)
  )
    return "CLASS";
  return "OTHER";
}

export function classHoliday(alarm: Alarm, key:string) {
  return alarm.timetable_entry_id ? alarm.holiday_ranges?.find(r=>key>=r.start && key<=r.finish) : undefined;
}

/** Resolve the same scheduled event for both the alarm list and Home. */
export function getAlarmDate(alarm: Alarm, now = new Date()): Date | null {
  if (!alarm.enabled) return null;
  const paused = (key: string) =>
    alarm.muted_on === key || classHoliday(alarm,key) ||
    (alarm.pause_from && alarm.pause_until && key >= alarm.pause_from && key <= alarm.pause_until);

  if (!alarm.days.length) {
    if (!alarm.fires_at) return null;
    const at = Date.parse(alarm.fires_at);
    if (!Number.isFinite(at) || at <= now.getTime() || paused(campusDateKey(at))) return null;
    return new Date(at);
  }

  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(alarm.time)) return null;
  const dayMs = 86_400_000;
  const first = Date.parse(campusDateKey(now.getTime()) + "T" + alarm.time + ":00+01:00");
  // A pause may span several weeks. Jump to its end instead of treating
  // a skipped weekly event as an everyday reminder.
  let at = first > now.getTime() ? first : first + dayMs;
  for (let offset = 0; offset <= 8; offset++, at += dayMs) {
    let key = campusDateKey(at);
    const endDay = classHoliday(alarm,key)?.finish ??
      (alarm.pause_from && alarm.pause_until && key>=alarm.pause_from && key<=alarm.pause_until ? alarm.pause_until : null);
    if (endDay) {
      const end = Date.parse(endDay + "T" + alarm.time + ":00+01:00");
      if (!Number.isFinite(end) || end<at) return null;
      at = end;
      offset = -1;
      continue;
    }
    if (alarm.muted_on !== key && alarm.days.includes(new Date(at + 3_600_000).getUTCDay())) {
      return new Date(at);
    }
  }
  return null;
}

export function earliestAlarm(alarms: Alarm[], now: Date) {
  let next: { alarm: Alarm; date: Date } | undefined;
  for (const alarm of alarms) {
    const date = getAlarmDate(alarm, now);
    if (date && (!next || date < next.date)) next = { alarm, date };
  }
  return next;
}

// The Android bridge uses exactly these keys (SimpleDateFormat, Locale.US).
const classWeek = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const addDay = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

/** Build weekly defaults and sparse date overrides. Keep past times in the race:
 * refreshing the app at lunch must not turn the afternoon reminder into a second wake-up. */
export function prepareClassAlarms(alarms: Alarm[]): Alarm[] {
  const special = new Set<string>();
  const output = alarms.map((alarm): Alarm => {
    const kind = alarmFollowupKind({
      timetableEntryId: alarm.timetable_entry_id,
      examId: alarm.exam_id,
      classStartsAt: alarm.class_starts_at,
      courseCode: alarm.course_code,
    });
    if (kind !== "CLASS" || !alarm.enabled) return alarm;
    return {
      ...alarm,
      sound: alarm.sound === "silent" ? "default" : alarm.sound,
      vibration: true,
      classSounds: {},
    };
  });
  const rows = output
    .flatMap((alarm) => {
      if (!alarm.classSounds) return [];
      const [hour, minute] = alarm.time.split(":").map(Number);
      const at = hour! * 60 + minute!;
      const start =
        alarm.class_starts_at?.slice(0, 5) ??
        new Date((at + (alarm.reminder_minutes ?? 15)) * 60000).toISOString().slice(11, 16);
      // A 23:55 reminder for a 00:10 class belongs to the following class day.
      const offset = start < alarm.time ? 1 : 0;
      const instant = !alarm.days.length && alarm.fires_at ? Date.parse(alarm.fires_at) : NaN;
      const single = Number.isFinite(instant) ? campusDateKey(instant) : null;
      if (single) special.add(addDay(single, offset));
      if (alarm.muted_on) special.add(addDay(alarm.muted_on, offset));
      return [{ alarm, start, offset, single, plan: alarm.classSounds }];
    })
    .sort((a, b) => a.start.localeCompare(b.start) || a.alarm.id.localeCompare(b.alarm.id));
  for (let day = 0; day < 7; day++) {
    const first = rows.find((row) => row.alarm.days.includes((day + 7 - row.offset) % 7));
    if (first) first.plan[classWeek[(day + 7 - first.offset) % 7]!] = true;
  }
  for (const date of special) {
    const day = new Date(date).getUTCDay();
    let found = false;
    for (const { alarm, offset, single, plan } of rows) {
      const weekday = (day + 7 - offset) % 7;
      const key = offset ? addDay(date, -1) : date;
      if (single !== key && !alarm.days.includes(weekday)) continue;
      const paused = classHoliday(alarm,key) ||
        alarm.pause_from && alarm.pause_until && key >= alarm.pause_from && key <= alarm.pause_until;
      const ring = !found && !paused && key !== alarm.muted_on;
      if (ring !== Boolean(plan[classWeek[weekday]!])) plan[key] = ring;
      if (ring) found = true;
    }
  }
  return output;
}

export function classSoundAt(alarm: Alarm, day: number, date?: string): Alarm["sound"] {
  const plan = alarm.classSounds;
  if (!plan) return alarm.sound;
  const weekly = plan[classWeek[day]!];
  return (date ? (plan[date] ?? weekly) : weekly) ? alarm.sound : "silent";
}
