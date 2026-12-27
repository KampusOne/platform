/**
 * The Worker's shared cache sits in front of the code and is keyed by path, not
 * by account. So only the anonymous reads listed here may be stored, and any
 * other response is marked private on its way out, whatever its route forgot.
 */
const mediaPath = /^\/v1\/media\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

export function publicFileTag(path: string) {
  const id = mediaPath.exec(path)?.[1];
  // The list of schools and campuses is the same for everyone and holds public facts only.
  return id ? "media:" + id.toLowerCase() : path === "/v1/map-registry" ? "map-registry" : null;
}

export function edgeSafe(request: Request, response: Response): Response {
  if (response.status === 101) return response;
  const url = new URL(request.url), control = response.headers.get("Cache-Control") ?? "";
  if (/\b(?:private|no-store)\b/i.test(control)) return response;
  const tag = publicFileTag(url.pathname);
  const shared = tag && /\bpublic\b/i.test(control) && ["GET", "HEAD"].includes(request.method) &&
    !url.search && !request.headers.has("Authorization") && !response.headers.has("Set-Cookie") && [200, 206, 304].includes(response.status);
  const headers = new Headers(response.headers);
  if (shared) headers.set("Cache-Tag", tag);
  else headers.set("Cache-Control", control ? control.replace(/\bpublic\b/i, "private") : "private, no-store");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Removes a public file from every edge location, for a deleted or moderated picture. */
export async function forgetPublicFiles(context: { cache?: { purge(options: { tags: string[] }): Promise<unknown> } } | undefined, ids: string[]) {
  if (!ids.length || !context?.cache) return;
  await context.cache.purge({ tags: ids.map((id) => "media:" + id.toLowerCase()) }).catch(() =>
    console.warn(JSON.stringify({ level: "warn", event: "edge.purge_failed", files: ids.length })));
}
