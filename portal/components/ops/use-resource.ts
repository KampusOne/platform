"use client";
import { useCallback, useEffect, useState } from "react";
import { useForegroundPoll } from "@/lib/use-foreground-poll";
import { PortalApiError, portalApi } from "@/lib/api";

export type Resource<T> =
  | { state: "loading"; data?: undefined; error?: undefined }
  | { state: "ready"; data: T; error?: undefined }
  | { state: "error"; data?: undefined; error: string; status: number };

/**
 * Loads one Worker resource. A null path means "not permitted here" and is never requested.
 * Stale responses for an earlier path are discarded so scope changes never show the wrong campus.
 */
export function useResource<T>(path: string | null, refreshKey = 0, pollMs = 0) {
  const [version, setVersion] = useState(0);
  const key = `${path}:${refreshKey}:${version}`;
  const [loaded, setLoaded] = useState<{ key: string; path: string; value: Resource<T> }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void portalApi<T>(path, { signal: controller.signal, ...(version || refreshKey ? { cache: "reload" as const } : {}) })
      .then((data) => { if (!controller.signal.aborted) setLoaded({ key, path, value: { state: "ready", data } }); })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({ key, path, value: { state: "error", error: error instanceof Error ? error.message : "This could not be loaded.", status: error instanceof PortalApiError ? error.status : 0 } });
      });
    return () => controller.abort();
  }, [path, key, version, refreshKey]);
  const retry = useCallback(() => setVersion((v) => v + 1), []);
  const value: Resource<T> = !path ? { state: "error", error: "Not available for your access.", status: 403 }
    : loaded?.key === key || (pollMs > 0 && loaded?.path === path && loaded.value.state === "ready")
      ? loaded.value : { state: "loading" };

  // Keep the same list and composer mounted through a refresh. Never carry a snapshot
  // across a scope or ticket change. Stop on loss of access and clear the old data.
  const { exhausted } = useForegroundPoll(key, pollMs > 0 && loaded?.key === key && value.state === "ready", async (signal) => {
    if (!path || value.state !== "ready") return "done";
    try {
      const data = await portalApi<T>(path, { signal, cache: "reload" });
      if (signal.aborted) return "done";
      if (JSON.stringify(value.data) === JSON.stringify(data)) return "unchanged";
      setLoaded({ key, path, value: { state: "ready", data } });
      return "changed";
    } catch (error) {
      if (error instanceof PortalApiError && [401, 403, 404].includes(error.status)) {
        if (!signal.aborted) setLoaded({ key, path, value: { state: "error", status: error.status, error: error.message } });
        return "done";
      }
      throw error;
    }
  }, { intervalMs: pollMs || 15000, maxAttempts: 120, idleBackoff: pollMs >= 20000 });
  return [value, retry, exhausted] as const;
}
