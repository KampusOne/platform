import type { Bindings } from "../types";

/** Reviewed switches that may be set together in one KAMPUSONE_FEATURES JSON value. */
const switches = [
  "KIRA_STUDY_V2_ENABLED",
  "KIRA_WORKERS_SCAN",
  "KIRA_WORKERS_TRANSCRIBE",
  "KIRA_WORKERS_SPEECH",
  "KIRA_LESSON_JOBS",
  "KIRA_USAGE_METRICS",
  "FEED_DISCOVERY_V2",
  "FEED_REACH",
  "FEED_SPOTLIGHT_ENABLED",
  "FEED_REVIEW_ENABLED",
  "CONTRIBUTE_NEW_ORDERS_PAUSED",
  "GIPHY_ANDROID_ENABLED",
  "READ_CACHE_METRICS_ENABLED",
  "KIRA_YOUTUBE_ENABLED",
  "WRITING_REVIEW_ENABLED",
  "REPORT_CHECKOUT_ENABLED",
  "CONTRIBUTE_CHECKOUT_ENABLED",
  // The live channel: "look again" the moment something changes, instead of asking every few seconds.
  "LIVE_UPDATES_ENABLED",
  // Production has every migration: questions in settled-schema.ts are answered without asking the database.
  "SCHEMA_SETTLED",
  // Set to "true" after moving to the paid Workers plan, which allows far more outside calls in one run.
  "WORKERS_PAID",
] as const;

/** An explicit binding always wins. Unknown names and values are ignored. */
export function runtimeFlags(env: Bindings): Bindings {
  const raw = env.KAMPUSONE_FEATURES;
  if (!raw || raw.length > 2048) return env;
  let values: Record<string, unknown>;
  try {
    values = JSON.parse(raw) as Record<string, unknown>;
    if (!values || typeof values !== "object" || Array.isArray(values)) return env;
  } catch {
    return env;
  }
  const next: Bindings = { ...env };
  for (const name of switches) {
    const value = values[name];
    if (env[name] === undefined && (value === "true" || value === "false")) next[name] = value;
  }
  for (const name of ["GIPHY_ANDROID_PUBLIC_KEY", "GIPHY_ANDROID_STICKER_PUBLIC_KEY"] as const) {
    const value = values[name];
    if (!env[name] && typeof value === "string" && /^[A-Za-z0-9]{32}$/.test(value)) next[name] = value;
  }
  return next;
}
