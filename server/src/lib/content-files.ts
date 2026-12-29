import { sql } from "drizzle-orm";
import { jwtVerify, SignJWT } from "jose";
import type { Context } from "hono";
import type { Bindings, Variables } from "../types";
import { database } from "./database";
import { forgetPublicFiles } from "./edge-cache";

/** Things whose pictures and videos open at a public address. Materials and lessons check access on every read. */
export type FileOwner = "POST" | "COMMENT" | "PRODUCT" | "STORY" | "EVENT";
const owners = new Set<string>(["POST", "COMMENT", "PRODUCT", "STORY", "EVENT"]);
type Shared = Parameters<typeof forgetPublicFiles>[0];
type AppContext = Context<{ Bindings: Bindings; Variables: Variables }>;

/** Stops an item's files from opening, or lets them open again, in the database and at every edge location. */
export async function hideFiles(env: Bindings, kind: string, id: string, hide: boolean, shared?: Shared) {
  if (!owners.has(kind)) return;
  const changed = await database(env).execute<{ id: string }>(sql`select id from app_private.hide_content_files(${kind},${id}::uuid,${hide}) id`);
  if (hide) await forgetPublicFiles(shared, changed.rows.map((row) => row.id));
}
/** The same after a person deleted something of their own. The answer does not wait for it. */
export function hideFilesLater(c: AppContext, kind: FileOwner, id: string) {
  let shared: Shared;
  try { shared = c.executionCtx as Shared; } catch { /* Local tests have no execution context. */ }
  const work = hideFiles(c.env, kind, id, true, shared).catch(() => console.warn(JSON.stringify({ level: "warn", event: "content.files_not_hidden", kind, id })));
  try { c.executionCtx.waitUntil(work); } catch { /* Local tests have no execution context. */ }
}

/** Pictures and videos of an account that was just deleted leave every edge location too. */
export function forgetAccountFiles(c: AppContext, person: string) {
  let shared: Shared;
  try { shared = c.executionCtx as Shared; } catch { return; }
  c.executionCtx.waitUntil((async () => {
    const files = await database(c.env).execute<{ id: string }>(sql`select id from public.media_objects where owner_user_id=${person}::uuid and deleted_at>now()-interval '10 minutes' limit 500`);
    await forgetPublicFiles(shared, files.rows.map((row) => row.id));
  })().catch(() => console.warn(JSON.stringify({ level: "warn", event: "account.files_not_forgotten" }))));
}

const audience = "kampusone-review-file", key = (env: Bindings) => new TextEncoder().encode(env.JWT_SECRET);
export type ReviewFile = { url: string; type: string };
/** Where this API answers, for addresses that a browser opens itself. */
export const apiOrigin = (c: { env: Bindings; req: { url: string } }) => c.env.PUBLIC_API_ORIGIN?.replace(/\/+$/, "") || new URL(c.req.url).origin;
/** Pictures for staff who review content. A hidden file gets a link that lasts fifteen minutes. */
export async function reviewFiles(env: Bindings, origin: string, items: { kind: string; id: string }[]) {
  const wanted = items.filter((item) => owners.has(item.kind)), found = new Map<string, ReviewFile[]>();
  if (!wanted.length || !env.JWT_SECRET) return found;
  const rows = (await database(env).execute<{ kind: string; item: string; id: string; content_type: string; hidden: boolean }>(sql`select i.kind,i.id item,f.id,f.content_type,f.hidden
    from jsonb_to_recordset(${JSON.stringify(wanted.map(({ kind, id }) => ({ kind, id })))}::jsonb) i(kind text,id uuid) cross join lateral app_private.content_files(i.kind,i.id) f order by f.id`)).rows;
  for (const row of rows) {
    const access = row.hidden ? "?access=" + await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(row.id).setIssuer("kampusone-api").setAudience(audience).setIssuedAt().setExpirationTime("15m").sign(key(env)) : "";
    found.set(row.item, [...(found.get(row.item) ?? []), { url: origin + "/v1/media/" + row.id + access, type: row.content_type }]);
  }
  return found;
}
export const mayReviewFile = (env: Bindings, id: string, access: string | undefined) => access && env.JWT_SECRET
  ? jwtVerify(access, key(env), { issuer: "kampusone-api", audience, algorithms: ["HS256"], subject: id }).then(() => true, () => false) : Promise.resolve(false);
