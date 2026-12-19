export type ActiveSession = { id: string; started_at: string; goal_minutes: number; server_time?: string };
export type Insights = {
  active: ActiveSession | null;
  members: {
    user_id: string;
    display_name: string;
    username: string;
    avatar_url?: string;
    today_seconds: number;
    week_seconds: number;
    month_seconds: number;
    studying_now: boolean;
  }[];
  days: { user_id: string; display_name: string; day: string; seconds: number }[];
};
export const groupBase = (group: string, legacy?: boolean) =>
  legacy ? "/v1/communities/groups/" + group : "/v1/campus/circles/" + group;
export function elapsedStudy(session: ActiveSession, now: number, syncedAt: number) {
  const started = Date.parse(session.started_at),
    server = Date.parse(session.server_time || "");
  const delta = Number.isFinite(server) ? server - syncedAt : 0;
  return Number.isFinite(started)
    ? Math.min(12 * 3600, Math.max(0, Math.floor((now + delta - started) / 1000)))
    : 0;
}
export const studyClock = (seconds: number) =>
  [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, Math.floor(seconds) % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
export function duration(s: number) {
  if (s < 60) return Math.max(0, s) + "s";
  return s >= 3600
    ? Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m"
    : Math.floor(s / 60) + "m";
}
export function tagAtCursor(value: string, cursor: number) {
  if (cursor < 0 || cursor > value.length) return;
  const result = /(?:^|\s)@([\w.]{0,40})$/.exec(value.slice(0, cursor));
  return result?.[1];
}
export const mentionsKira = (text: string) => !/(?:^|\s)@all(?![\w]|\.\w)/i.test(text) && /(?:^|\s)@kira(?![\w]|\.\w)/i.test(text);
export function insertTag(value: string, cursor: number, username: string) {
  const query = tagAtCursor(value, cursor);
  if (query === undefined) return value;
  return value.slice(0, cursor - query.length - 1) + "@" + username + " " + value.slice(cursor).trimStart();
}
