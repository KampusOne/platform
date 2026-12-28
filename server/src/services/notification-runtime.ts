import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "../lib/database";

export const defaultNotificationRuntime = { push_enabled: true, alarms_enabled: true, newsletter_enabled: true, announcements_enabled: true, campus_updates_enabled: true, email_enabled: true };
export type NotificationRuntime = typeof defaultNotificationRuntime;
export type RuntimeRow = NotificationRuntime & { scope_key: string; institution_id: string | null };
/** Every pause, for all schools and for each one. There are only a few rows. */
export const runtimeRows = sql`select scope_key,institution_id,push_enabled,alarms_enabled,newsletter_enabled,announcements_enabled,campus_updates_enabled,email_enabled from app_private.notification_runtime_controls`;
/** A pause for all schools or for this one is enough to hold something back. */
export function runtimeFor(rows: RuntimeRow[], institutionId: string | null) {
  const mine = rows.filter((row) => row.scope_key === "global" || (institutionId !== null && row.institution_id === institutionId));
  return Object.fromEntries(Object.entries(defaultNotificationRuntime).map(([key, value]) => [key, value && mine.every((row) => row[key as keyof NotificationRuntime])])) as NotificationRuntime;
}
export async function notificationRuntime(env: Bindings, institutionId: string | null) {
  return runtimeFor((await database(env).execute<RuntimeRow>(runtimeRows)).rows, institutionId);
}
