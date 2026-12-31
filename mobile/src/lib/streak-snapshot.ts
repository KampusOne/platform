import { useSyncExternalStore } from "react";
import { api } from "./api";
import { getDeviceCacheRevision, isDeviceCacheOwner, onDeviceCacheReset, readCache, writeCache } from "./device-cache";

export type StreakData = {
  streak: {current_days:number; longest_days:number; last_day:string|null};
  activityDays: string[];
  today: string;
};

const campusDay = () => new Date(Date.now() + 3600000).toISOString().slice(0, 10);
type Entry = {owner:string; data:StreakData};
let current: Entry | undefined;
let pending: {owner:string; day:string; request:Promise<StreakData>} | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
function publish(entry: Entry | undefined) {
  current = entry;
  for (const listener of listeners) listener();
}
onDeviceCacheReset(() => { pending = undefined; publish(undefined); });

export function useStreakSnapshot(owner?: string) {
  const entry = useSyncExternalStore(subscribe, () => current, () => undefined);
  return owner && entry?.owner === owner && entry.data.today === campusDay() ? entry.data : null;
}

function valid(data: StreakData | null, day: string): data is StreakData {
  return !!data && data.today === day && !!data.streak &&
    Number.isInteger(data.streak.current_days) && Number.isInteger(data.streak.longest_days) &&
    Array.isArray(data.activityDays);
}

// A foreground check-in and opening Streak share a single daily request.
// Completed snapshots use existing encrypted account storage. Only the daily
// check-in date belongs in the non-sensitive foreground marker.
export async function loadStreak(owner: string, refresh = false) {
  const day = campusDay();
  const revision = getDeviceCacheRevision();
  const assertOwner = () => {
    if (revision !== getDeviceCacheRevision() || !isDeviceCacheOwner(owner))
      throw new Error("Account changed");
  };
  assertOwner();
  if (pending?.owner === owner && pending.day === day) return pending.request;
  const warm = current?.owner === owner ? current.data : null;
  if (!refresh && valid(warm, day) && warm.streak.last_day === day) return warm;
  const request = (async () => {
    const key = "home.streak." + owner;
    const marker = "streak.open." + owner;
    const [cached, recorded] = await Promise.all([
      valid(warm,day) ? warm : readCache<StreakData>(key),
      readCache<string>(marker),
    ]);
    assertOwner();
    if (valid(cached,day)) {
      if (cached !== warm) publish({owner, data: cached});
      if (!refresh && cached.streak.last_day === day) return cached;
    }
    const snapshot = await api<StreakData>("/v1/account/streak", {
      method: recorded === day ? "GET" : "POST", cache: "no-store", timeoutMs: 12000,
    });
    assertOwner();
    if (!valid(snapshot,campusDay())) throw new Error("Invalid check-in date");
    publish({owner, data:snapshot});
    void writeCache(key,snapshot,86_400_000).catch(() => undefined);
    if (snapshot.streak.last_day === snapshot.today)
      void writeCache(marker,snapshot.today).catch(() => undefined);
    return snapshot;
  })();
  pending = {owner,day,request};
  try { return await request; }
  finally { if (pending?.request === request) pending = undefined; }
}
