import { campusAlarm } from "../../../packages/contracts/src/reminder";
import type { Alarm } from "./alarms";

export function quickReminder(prompt: string, now = Date.now(), zone?: string) {
  if (!/\b(?:alarm|remind|reminder|reminded)\b/i.test(prompt)) return;
  try {
    const timeZone = zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timeZone) return;
    const parsed = campusAlarm(prompt, now, timeZone);
    if (!parsed?.alarm) return;
    return { ...parsed.alarm, sound: "default" as const, vibration: true, snoozeMinutes: 5, enabled: true };
  } catch {
    return;
  }
}
export type QuickReminder = NonNullable<ReturnType<typeof quickReminder>>;
export function isAlarmConfirmation(text: string) {
  return /^(?:please )?(?:(?:add|save|confirm|set) (?:the |this |my )?(?:alarm|reminder)|(?:yes[, ]+)?(?:set|save|add|confirm) (?:it|that))(?: please)?[.!]?$/i.test(
    text.trim(),
  );
}

// The existing student alarms endpoint has no client-supplied id. Reconcile
// lost acknowledgments by reading the account. Never retry the write blindly.
type Clock = Pick<
  Alarm,
  "id" | "enabled" | "days" | "label" | "fires_at" | "timetable_entry_id" | "exam_id" | "calendar_event_id"
>;
export async function saveReminder(
  alarm: QuickReminder,
  read: () => Promise<Clock[]>,
  create: (value: QuickReminder) => Promise<{ id: string }>,
  current: () => boolean,
  attempted: Set<string>,
  key: string,
) {
  const at = Date.parse(alarm.firesAt);
  const check = () => {
    if (!current()) throw Error("Your session changed.");
    if (!Number.isFinite(at) || at <= Date.now()) throw Error("This time has passed. Pick a new time.");
  };
  const existing = async () => {
    check();
    const clocks = await read();
    check();
    if (!Array.isArray(clocks)) throw Error("Open Alarms to check your saved reminders.");
    return clocks.find(
      (a) =>
        !!a?.id &&
        a.enabled &&
        !a.timetable_entry_id &&
        !a.exam_id &&
        !a.calendar_event_id &&
        Array.isArray(a.days) &&
        !a.days.length &&
        !!a.fires_at &&
        Date.parse(a.fires_at) === at &&
        a.label.trim().toLowerCase() === alarm.label.trim().toLowerCase(),
    );
  };
  const found = await existing();
  check();
  if (found) return { id: found.id, preexisting: true };
  if (attempted.has(key)) throw Error("No confirmation yet. Check Alarms before adding a new reminder.");
  attempted.add(key);
  try {
    const receipt = await create(alarm);
    if (typeof receipt?.id === "string" && receipt.id) return { id: receipt.id, preexisting: false };
  } catch (error) {
    const status = (error as { status?: number } | null)?.status;
    if (status && [400, 401, 403, 409, 422, 429].includes(status)) {
      attempted.delete(key);
      throw error;
    }
  }
  const recovered = await existing().catch(() => undefined);
  if (recovered) return { id: recovered.id, preexisting: true };
  throw Error("Couldn’t confirm this alarm. Open Alarms to check before trying again.");
}
