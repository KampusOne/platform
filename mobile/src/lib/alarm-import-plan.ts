export type ScheduleRow = {
  id: string;
  title: string;
  course_code?: string | null;
  day_of_week: number;
  starts_at: string;
  ends_at?: string;
  venue?: string | null;
  lecturer?: string | null;
  occurs_on?: string | null;
  reminder_enabled?: boolean;
};
export function classSignature(rows: ScheduleRow[]) {
  return JSON.stringify(
    rows
      .map((r) =>
        JSON.stringify([
          r.id,
          r.course_code,
          r.title,
          r.day_of_week,
          r.starts_at,
          r.ends_at,
          r.occurs_on,
          r.venue,
          r.lecturer,
        ]),
      )
      .sort(),
  );
}
export function classImportIds(rows: ScheduleRow[], selection?: string[]) {
  if (
    !Array.isArray(rows) ||
    rows.some((e) => !e?.id || typeof e.id !== "string" || !e.starts_at || !Number.isInteger(e.day_of_week))
  )
    throw Error("Reload your class timetable before importing.");
  const source = new Set(rows.map((r) => r.id));
  const ids = Array.from(new Set(selection ?? source));
  if (ids.some((id) => !source.has(id)))
    throw Error("Your timetable changed. Refresh and review your selection.");
  if (!ids.length) throw Error("No classes to import. Your personal alarms are unchanged.");
  if (ids.length > 100) throw Error("Choose up to 100 classes on the import screen.");
  return ids;
}
// The database can retain a disabled link for an unselected class. Never
// treat a switched-off personal alarm as such a link, or hide a live alarm.
export function retainedAlarms<T extends { enabled?: boolean; timetable_entry_id?: string | null }>(
  alarms: T[],
  selected: string[],
) {
  const ids = new Set(selected);
  return alarms.filter((a) => a.enabled !== false || !a.timetable_entry_id || ids.has(a.timetable_entry_id));
}
export function verifyClassAlarms(ids: string[], alarms: { timetable_entry_id?: string | null }[]) {
  const linked = alarms.flatMap((a) => (a.timetable_entry_id ? [a.timetable_entry_id] : []));
  return (
    linked.length === ids.length &&
    new Set(linked).size === ids.length &&
    ids.every((id) => linked.includes(id))
  );
}
