import type { AuthenticatedUser, Bindings } from "../types";
import { AppError } from "../lib/errors";
import { actAs } from "../middleware/auth";

/** Runs one of the dashboard's own routes as this staff member, so its checks and audit apply unchanged. */
export async function staffCall<T = Record<string, unknown>>(env: Bindings, staff: AuthenticatedUser, method: string, path: string, body?: unknown): Promise<T> {
  const { app } = await import("../app");
  const jobs: Promise<unknown>[] = [];
  const context = { waitUntil: (work: Promise<unknown>) => { jobs.push(work); }, passThroughOnException() {}, props: {} } as unknown as ExecutionContext;
  const response = await app.fetch(new Request("https://noah.internal" + path, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), actAs(env, staff.id), context);
  const value = (await response.json().catch(() => null)) as ({ error?: { message?: string } } & Record<string, unknown>) | null;
  await Promise.allSettled(jobs);
  if (!response.ok) throw new AppError(response.status === 403 ? 403 : 409, response.status === 403 ? "FORBIDDEN" : "CONFLICT", value?.error?.message ?? "That change was refused.");
  return (value ?? {}) as T;
}
