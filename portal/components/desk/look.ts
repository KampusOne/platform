"use client";
import { useEffect, useSyncExternalStore } from "react";
import { KEY } from "./look-script";

/** Light, dark, or whatever the device uses now. Kept in this browser only. */
export type Look = "light" | "dark" | "device";
const watchers = new Set<() => void>();
const read = (): Look => { try { const kept = localStorage.getItem(KEY); return kept === "dark" || kept === "device" ? kept : "light"; } catch { return "light"; } };
const night = () => window.matchMedia("(prefers-color-scheme: dark)");
const isDark = () => { const look = read(); return look === "dark" || look === "device" && night().matches; };
function paint() {
  const dark = isDark();
  document.querySelector<HTMLElement>(".desk")?.setAttribute("data-look", dark ? "dark" : "light");
  document.documentElement.style.colorScheme = dark ? "dark" : ""; document.body.style.background = dark ? "#191512" : "";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#191512" : "#faf7f2");
}
const changed = () => { paint(); watchers.forEach((tell) => tell()); };
function watch(tell: () => void) { watchers.add(tell); return () => { watchers.delete(tell); }; }

export function chooseLook(look: Look) { try { localStorage.setItem(KEY, look); } catch { /* private windows */ } changed(); }
export const useLook = () => useSyncExternalStore(watch, read, () => "light" as Look);
export const useDark = () => useSyncExternalStore(watch, isDark, () => false);
/** Keeps the page, the bar of the phone and other open tabs in step. */
export function useLookKeeper() {
  useEffect(() => {
    const media = night(); paint();
    media.addEventListener("change", changed); window.addEventListener("storage", changed);
    return () => { media.removeEventListener("change", changed); window.removeEventListener("storage", changed); document.body.style.background = document.documentElement.style.colorScheme = ""; };
  }, []);
}
