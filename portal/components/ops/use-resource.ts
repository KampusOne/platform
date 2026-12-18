"use client";
import { useCallback, useEffect, useState } from "react";
import { PortalApiError, portalApi } from "@/lib/api";

export type Resource<T> =
  | { state: "loading"; data?: undefined; error?: undefined }
  | { state: "ready"; data: T; error?: undefined }
  | { state: "error"; data?: undefined; error: string; status: number };

/**
 * Loads one Worker resource. A null path means "not permitted here" and is never requested.
 * Stale responses for an earlier path are discarded so scope changes never show the wrong campus.
 */
export function useResource<T>(path: string | null, refreshKey = 0) {
  const [version, setVersion] = useState(0);
  const key = `${path}:${refreshKey}:${version}`;
  const [loaded, setLoaded] = useState<{ key: string; value: Resource<T> }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void portalApi<T>(path, { signal: controller.signal, ...(version || refreshKey ? { cache: "reload" as const } : {}) })
      .then((data) => { if (!controller.signal.aborted) setLoaded({ key, value: { state: "ready", data } }); })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({ key, value: { state: "error", error: error instanceof Error ? error.message : "This could not be loaded.", status: error instanceof PortalApiError ? error.status : 0 } });
      });
    return () => controller.abort();
  }, [path, key, version, refreshKey]);
  const retry = useCallback(() => setVersion((v) => v + 1), []);
  const value: Resource<T> = !path ? { state: "error", error: "Not available for your access.", status: 403 } : loaded?.key === key ? loaded.value : { state: "loading" };
  return [value, retry] as const;
}
