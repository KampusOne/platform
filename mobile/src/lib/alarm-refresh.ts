import AsyncStorage from "@react-native-async-storage/async-storage";
import { digestStringAsync, CryptoDigestAlgorithm } from "expo-crypto";
import {
  retainedAlarms,
  classImportIds,
  classSignature,
  verifyClassAlarms,
  type ScheduleRow,
} from "./alarm-import-plan";
import { getDeviceCacheRevision } from "./device-cache";
import { api } from "./api";
import { syncAlarms, normalizeAlarms, type Alarm } from "./alarms";

// Persist only a per-account fingerprint. Never write raw class details to shared storage.
const key = (owner: string) => "k1.class-change.v1." + owner;
const hash = (text: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, text);
export async function markTimetableChanged(owner: string) {
  if (owner) await AsyncStorage.setItem(key(owner), "changed").catch(() => undefined);
}
export async function readSchedule() {
  const data = await api<{ entries: ScheduleRow[] }>("/v1/student/timetable", { cache: "no-store" });
  if (!Array.isArray(data?.entries)) throw new Error("Unable to read class times. Try again.");
  return data.entries;
}
export async function scheduleChange(owner: string, hasClass: boolean, loaded?: ScheduleRow[]) {
  if (!owner) return null;
  const revision = getDeviceCacheRevision();
  const previous = await AsyncStorage.getItem(key(owner));
  if (revision !== getDeviceCacheRevision()) return null;
  if (!hasClass && previous !== "changed") return null;
  const rows = loaded ?? (await readSchedule());
  const stamp = await hash(classSignature(rows));
  if (revision !== getDeviceCacheRevision() || previous !== (await AsyncStorage.getItem(key(owner))))
    return null;
  if (!previous || !rows.length) {
    await rememberSchedule(owner, stamp);
    return null;
  }
  return stamp === previous ? null : { stamp, count: rows.length };
}
export const rememberSchedule = (owner: string, stamp: string) => AsyncStorage.setItem(key(owner), stamp);
export async function replaceClasses(owner: string, selection?: string[]) {
  if (!owner) throw Error("Reopen Alarms to refresh your account.");
  const revision = getDeviceCacheRevision();
  const guard = () => {
    if (revision !== getDeviceCacheRevision()) throw Error("Account changed. Reopen Alarms.");
  };
  const rows = await readSchedule(),
    ids = classImportIds(rows, selection);
  guard();
  // The Worker atomically disables the old class selection and enables these timetable IDs.
  // Never issue a bulk clear against a mixed list or remove anything before the server responds.
  const result = await api<{ imported: number }>("/v1/notifications/alarms/import-timetable", {
    method: "POST",
    body: JSON.stringify({ entryIds: ids, reminderMinutes: 15 }),
  });
  guard();
  const data = await api<{ alarms: Alarm[] }>("/v1/learning/alarms", { cache: "no-store" });
  guard();
  if (!Array.isArray(data?.alarms))
    throw Error("Couldn’t verify your alarm list. Refresh to check your class alarms.");
  const alarms = retainedAlarms(normalizeAlarms(data.alarms), ids);
  if (result?.imported !== ids.length || !verifyClassAlarms(ids, alarms))
    throw Error("The timetable changed during import. Refresh to check which classes were saved.");
  const enabled = await syncAlarms(alarms, true);
  guard();
  await rememberSchedule(owner, await hash(classSignature(rows))).catch(() => undefined);
  return { alarms, enabled, imported: result.imported };
}
