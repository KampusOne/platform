import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";
const key = "k1.reading.preferences";
const initial = { reduceMotion: false, textSize: 14 };
let current = initial;
const listeners = new Set<() => void>();
function update(next: typeof initial) {
  current = next;
  listeners.forEach((fn) => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function useReadingPreferences() {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => initial,
  );
}
export async function loadReadingPreferences() {
  try {
    const stored = JSON.parse((await AsyncStorage.getItem(key)) ?? "null");
    if (stored)
      update({
        reduceMotion: stored.reduceMotion === true,
        textSize: [12, 14, 16, 18, 20].includes(stored.textSize) ? stored.textSize : 14,
      });
  } catch {
    /* Keep accessible system settings if storage is unavailable. */
  }
}
export async function changeReadingPreferences(changes: Partial<typeof initial>) {
  const previous = current;
  const next = { ...previous, ...changes };
  update(next);
  try {
    await AsyncStorage.setItem(key, JSON.stringify(next));
  } catch (error) {
    if (current === next) update(previous);
    throw error;
  }
}
