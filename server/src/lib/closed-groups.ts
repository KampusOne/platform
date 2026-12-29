import type { MiddlewareHandler } from "hono";
import { sql } from "drizzle-orm";
import type { Bindings, Variables } from "../types";
import { database } from "./database";
import { AppError } from "./errors";

/** The groups staff took down are few, so one short list serves every request for twenty seconds. */
let held: { at: number; ids: Set<string> } | null = null, loading: Promise<Set<string>> | null = null;
export async function closedGroups(env: Bindings): Promise<Set<string>> {
  if (held && Date.now() - held.at < 20_000) return held.ids;
  loading ??= database(env).execute<{ id: string }>(sql`select group_id::text id from app_private.group_takedowns where restored_at is null limit 5000`)
    .then((rows) => (held = { at: Date.now(), ids: new Set(rows.rows.map((row) => row.id)) }).ids, (error) => {
      console.warn(JSON.stringify({ level: "warn", event: "groups.closed_list_failed", message: error instanceof Error ? error.message.slice(0, 120) : "unknown" }));
      return held?.ids ?? new Set<string>();
    }).finally(() => { loading = null; });
  return loading;
}
export const forgetClosedGroups = () => { held = null; };
/** Nobody reads or writes in a group that was taken down, whichever address the app uses for it. */
export const openGroupsOnly: MiddlewareHandler<{ Bindings: Bindings; Variables: Variables }> = async (c, next) => {
  const group = c.req.param("id")?.toLowerCase(), closed = closedGroups(c.env);
  // Reading may start at the same time: what it finds is thrown away when the group is closed. A change has to wait.
  if (c.req.method === "GET") await next();
  if (group && (await closed).has(group)) throw new AppError(403, "FORBIDDEN", "Campus One took this group down. If you created it and think this is a mistake, write to us in Help & support.");
  if (c.req.method !== "GET") await next();
};
/** For lists that leave closed groups out: the short list is asked for together with the groups. */
export const closedGroupsSoon: MiddlewareHandler<{ Bindings: Bindings; Variables: Variables }> = async (c, next) => { void closedGroups(c.env); await next(); };
export async function withoutClosed<T extends { id: string }>(env: Bindings, rows: T[]) { const closed = await closedGroups(env); return closed.size ? rows.filter((row) => !closed.has(String(row.id).toLowerCase())) : rows; }
