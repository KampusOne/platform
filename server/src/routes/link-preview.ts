import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { currentUser, requireAuth } from "../middleware/auth";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { input } from "../lib/input";
import type { Bindings, Variables } from "../types";

export const previewRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
// Use only the public Workers internet fetcher, never a service binding, arbitrary
// local resolver, or unchecked redirects. Don't visit login, invitation or signed links.
export function publicPage(raw: string, base?: URL) {
  try {
    const url = new URL(raw, base);
    if (url.protocol !== "https:" || url.port || url.username || url.password ||
        !/^(?:[a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,24}$/i.test(url.hostname) ||
        /(?:^|\.)(?:localhost|internal|local|home|test|invalid|arpa|lan|corp|onion|workers\.dev|nip\.io|sslip\.io)$/i.test(url.hostname) ||
        /(?:login|reset|verify|confirm|token|sign[-_]?in|activate|invite|payment|unsubscribe|logout|password|oauth|\/v1\/)/i.test(decodeURIComponent(url.pathname)) ||
        [...url.searchParams.keys()].some(k => !/^(?:utm_\w+|v|t|lang|page|id|w|h|width|height|format|quality|fit)$/i.test(k))) return null;
    url.hash = "";
    return url;
  } catch { return null; }
}
function clean(raw: string) {
  return raw.replace(/<[^>]{0,512}>/g," ").replace(/&amp;/gi,"&").replace(/&quot;/gi,'"')
    .replace(/&#(?:39|x27);/gi,"'").replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]+/g," ")
    .replace(/\s+/g," ").trim().slice(0, 160);
}
export function pageMeta(html: string, base: URL) {
  const fields = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\b[^>]{0,3000}>/gi)) {
    const key = /\b(?:name|property)\s*=\s*["'](og:title|og:description|description|og:image(?::(?:url|secure_url))?|twitter:image(?::src)?|twitter:title|twitter:description)["']/i.exec(tag)?.[1]?.toLowerCase();
    const value = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (key && value && !fields.has(key)) fields.set(key, value[1] ?? value[2] ?? "");
  }
  const title = clean(fields.get("og:title") || fields.get("twitter:title") || /<title[^>]*>([^<]{1,512})<\/title>/i.exec(html)?.[1] || "");
  const description = clean(fields.get("og:description") || fields.get("twitter:description") || fields.get("description") || "");
  const raw = fields.get("og:image:secure_url") || fields.get("og:image") || fields.get("og:image:url") ||
    fields.get("twitter:image") || fields.get("twitter:image:src");
  return { title, description, image: raw ? publicPage(raw.replace(/&amp;/g,"&"), base) : null };
}
async function read(url: URL, image: boolean, signal: AbortSignal, hops=0):
  Promise<{mime:string;bytes:Uint8Array;finalUrl:URL}|null> {
  const res = await fetch(url.href, { redirect: "manual", signal, headers: {
    Accept: image ? "image/jpeg, image/png, image/webp" : "text/html", "User-Agent": "KampusOne-LinkPreview/1.0"
  } });
  // Redirects must pass the same private-host and secret-query checks.
  if (res.status>=300 && res.status<400) {
    await res.body?.cancel();
    const location = res.headers.get("location");
    const next = location && publicPage(location,url);
    if (!next || hops >= 2 || next.href === url.href) return null;
    return read(next,image,signal,hops+1);
  }
  const mime = (res.headers.get("content-type") || "").split(";")[0]!.trim().toLowerCase();
  if (!res.ok || !res.body || !(image ? /^image\/(jpeg|png|webp)$/.test(mime) : mime === "text/html")) {
    await res.body?.cancel();
    return null;
  }
  const cap = image ? 512 * 1024 : 80 * 1024;
  const reader = res.body.getReader(), bytes = new Uint8Array(cap);
  let used = 0;
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done || !value) break;
      if (value.length > cap - used && image) return null;
      bytes.set(value.subarray(0,cap-used),used);
      used += Math.min(value.length,cap-used);
      if (used >= cap && !image) break;
    }
  } finally { await reader.cancel().catch(() => {}); }
  return { mime, finalUrl:url, bytes: bytes.subarray(0, used) };
}
previewRoutes.post("/", requireAuth, async c => {
  const {url} = await input(c, z.object({url: z.string().max(2048)}).strict());
  const page = publicPage(url);
  c.header("Cache-Control", "private, no-store");
  if (!page || c.env.LINK_PREVIEWS_ENABLED === "false" || !c.req.raw.cf || c.env.ENVIRONMENT === "local") return c.json({});
  const user = currentUser(c);
  const quota = firstRow(await database(c.env).execute<{allowed:boolean}>(sql`select app_private.consume_request_rate_limit('LINK_PREVIEW',${user.id},24,60,60) as allowed`));
  if (!quota?.allowed) throw new AppError(429, "RATE_LIMITED", "Link preview limit reached.");
  const signal = AbortSignal.timeout(4000);
  const document = await read(page, false, signal).catch(() => null);
  if (!document) return c.json({});
  const {title,description,image} = pageMeta(new TextDecoder().decode(document.bytes),document.finalUrl);
  // Proxy small thumbnails, so opening a DM never sends a reader's IP to an image host.
  const thumb = image && await read(image,true,signal).catch(() => null);
  if (!thumb) return c.json({ title, description });
  let binary = "";
  for (let i=0; i<thumb.bytes.length; i+=8192) binary += String.fromCharCode(...thumb.bytes.subarray(i,i+8192));
  return c.json({title, description, thumbnail:"data:" + thumb.mime + ";base64," + btoa(binary)});
});
