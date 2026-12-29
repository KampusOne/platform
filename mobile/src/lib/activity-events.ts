import { Platform } from "react-native";
import { randomUUID } from "expo-crypto";
import { api } from "./api";
import { getDeviceCacheRevision } from "./device-cache";
export type ActivityEvent =
  | "screen_view"
  | "feature_started"
  | "feature_completed"
  | "feature_failed"
  | "timetable_import"
  | "study_session"
  | "application_submitted"
  | "ui_interaction"
  | "content_action"
  | "scroll_depth";
export type ActivityOptions = {
  screen?: string | undefined;
  feature?: string | undefined;
  errorCode?: string | undefined;
  action?: string | undefined;
  component?: string | undefined;
  percentScrolled?: 25 | 50 | 75 | 90 | undefined;
};
// What happens in the app is told together: after twenty seconds, after 25 events, or when the page is hidden.
let waiting: { at: number; body: Record<string, unknown> }[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let revision = -1;
export function sendActivity() {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  const part = waiting;
  waiting = [];
  // Events belong to the account that made them. After a sign-out they are dropped, never sent for somebody else.
  if (!part.length || revision !== getDeviceCacheRevision()) return;
  const now = Date.now();
  void api("/v1/student/events/batch", {
    method: "POST",
    body: JSON.stringify({ events: part.map(({ at, body }) => ({ ago: Math.max(0, Math.min(3600, Math.round((now - at) / 1000))), event: body })) }),
  }).catch(() => undefined);
}
if (Platform.OS === "web" && typeof document !== "undefined")
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") sendActivity(); });

export function recordActivityEvent(
  event: ActivityEvent,
  options: ActivityOptions = {},
) {
  if (revision !== getDeviceCacheRevision()) {
    waiting = [];
    revision = getDeviceCacheRevision();
  }
  const token = (value?: string, max = 100) =>
    value && value.length <= max && /^[a-z0-9][a-z0-9_-]*$/.test(value)
      ? value
      : undefined;
  const body = {
    requestId: randomUUID(),
    event,
    platform:
      Platform.OS === "ios" ? "ios" : Platform.OS === "web" ? "web" : "android",
    screen: token(options.screen),
    feature: token(options.feature, 60),
    action: token(options.action),
    component: token(options.component),
    errorCode:
      options.errorCode && /^[A-Z0-9_]{1,60}$/.test(options.errorCode)
        ? options.errorCode
        : undefined,
    percentScrolled: options.percentScrolled,
  };
  waiting.push({ at: Date.now(), body });
  if (waiting.length >= 25) sendActivity();
  else timer ??= setTimeout(sendActivity, 20_000);
}
