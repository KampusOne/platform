"use client";
import { useCallback, useEffect, useState } from "react";
import { PortalApiError, portalApi } from "@/lib/api";

export const problem = (error: unknown) => error instanceof Error && error.message ? error.message : "That did not work. Check your connection and try again.";
export type Read<T> = { data: T | undefined; error: string; status: number; busy: boolean; reload(): void };
type Held<T> = { path: string; data?: T; error: string; status: number };

/**
 * Loads one address. Null means "nothing to load". While a new period or school loads, the
 * previous figures stay on the page (busy is true), so nothing jumps; another list never shows through.
 */
export function useRead<T>(path: string | null, options: { every?: number; warnOnFailure?: boolean; exact?: boolean } = {}): Read<T> {
  const [held, setHeld] = useState<Held<T>>();
  const [turn, setTurn] = useState(0);
  const [settled, setSettled] = useState("");
  const key = `${path}#${turn}`, every = options.every ?? 0, warn = options.warnOnFailure;
  useEffect(() => {
    if (!path) return;
    const stop = new AbortController();
    const load = (quiet: boolean) => portalApi<T>(path, { signal: stop.signal, ...(turn || quiet ? { cache: "reload" as const } : {}) }).then(
      (data) => { if (!stop.signal.aborted) { setHeld({ path, data, error: "", status: 200 }); setSettled(key); } },
      (error: unknown) => {
        const status = error instanceof PortalApiError ? error.status : 0;
        if (stop.signal.aborted || quiet && !warn && ![401, 403, 404].includes(status)) return;
        setHeld((old) => ({ path, ...(old && old.path === path && ![401, 403, 404].includes(status) ? { data: old.data } : {}), error: problem(error), status })); setSettled(key);
      });
    void load(false);
    const timer = every ? setInterval(() => { if (document.visibilityState === "visible") void load(true); }, every) : undefined;
    return () => { stop.abort(); if (timer) clearInterval(timer); };
  }, [path, key, turn, every, warn]);
  const reload = useCallback(() => setTurn((value) => value + 1), []);
  const same = held && path && (options.exact ? held.path === path : held.path.split("?")[0] === path.split("?")[0]);
  return { data: same ? held.data : undefined, error: same && settled === key ? held.error : "", status: same ? held.status : 0, busy: Boolean(path) && settled !== key, reload };
}

/** The typed text, half a second after the last key. */
export function useSettled(value: string, wait = 350) {
  const [late, setLate] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setLate(value), wait); return () => clearTimeout(timer); }, [value, wait]);
  return late;
}
export const query = (path: string, values: Record<string, unknown>) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== null && value !== "" && value !== false) params.set(key, String(value));
  return params.size ? `${path}${path.includes("?") ? "&" : "?"}${params}` : path;
};
