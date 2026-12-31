import { type Context, Hono } from "hono";
import { decode } from "jpeg-js";
import { z } from "@kampusone/contracts";
import { recordAudit } from "../lib/audit";
import { AppError } from "../lib/errors";
import { input } from "../lib/input";
import { currentUser } from "../middleware/auth";
import type { Bindings, Variables } from "../types";

type Environment = { Bindings: Bindings; Variables: Variables };
type Access = (c: Context<Environment>, permission: string) => Promise<void>;
const key = "website/team/v1.json";
const imageKey = (id: string) => "website/team/photos/" + id + ".jpg";
const seed = z.enum(["gideon", "orobosa", "joshua"]);
const identifier = z.union([seed, z.string().uuid()]);
const fields = z.object({
  name: z.string().trim().min(1).max(90),
  role: z.string().trim().min(1).max(100),
  bio: z.string().trim().max(360),
  published: z.boolean(),
  bylineOnly: z.boolean().optional(),
}).strict();
const member = fields.extend({ id: identifier, photo: identifier.nullable() });
const revision = z.string().min(1).max(80);
const draft = fields.extend({
  revision,
  id: identifier.optional(),
  position: z.number().int().min(1).max(100),
  // Only the server chooses object keys. Omitting this field retains the old photo.
  jpeg: z.string().min(1).max(240000).nullable().optional(),
});
const removal = z.object({ revision, id: identifier }).strict();
const roster = z.object({ members: z.array(member).max(100), revision });
type Member = z.infer<typeof member>;
const originals: Member[] = [
  { id: "gideon", photo: "gideon", name: "Gideon Igiehon Aisosa", role: "Founder & CEO", bio: "A Computer Engineering student at the University of Benin, Gideon started KampusOne and leads product and engineering.", published: true },
  { id: "orobosa", photo: "orobosa", name: "Orobosa", role: "Co-founder & CMO", bio: "Orobosa leads marketing and brings KampusOne to students on campus.", published: true },
  { id: "joshua", photo: "joshua", name: "Joshua", role: "Co-founder & COO", bio: "Joshua runs day-to-day operations and coordinates the team behind KampusOne.", published: true },
];

async function current(env: Bindings) {
  const bucket = env.PRIVATE_BUCKET;
  if (!bucket) throw new AppError(503, "PROVIDER_UNAVAILABLE", "The team directory is unavailable. Try again shortly.");
  const stored = await bucket.get(key);
  const data = stored ? roster.parse(await stored.json()) : { members: [...originals], revision: "initial" };
  return { bucket, ...data, etag: stored?.etag };
}

const conflict = () => new AppError(409, "CONFLICT", "The team changed while you were editing. Refresh the list and try again.");
const notFound = () => new AppError(404, "NOT_FOUND", "This portrait is unavailable.");

/** The editor crops and re-encodes each portrait. Validate the actual pixels and reject
 * files that include camera metadata, comments or trailing bytes after the image. */
function portrait(encoded: string) {
  const invalid = new AppError(400, "BAD_REQUEST", "Choose a clear photo at least 160 by 200 pixels.");
  try {
    const raw = atob(encoded);
    if (!raw.startsWith("\xff\xd8") || raw.indexOf("\xff\xd9") !== raw.length - 2 ||
        /\xff[\xe1\xed\xfe]/.test(raw)) throw invalid;
    const bytes = Uint8Array.from(raw, c => c.charCodeAt(0));
    const { width, height } = decode(bytes, {
      useTArray: true, maxResolutionInMP: 1.2, maxMemoryUsageInMB: 28, tolerantDecoding: false,
    });
    if (width < 160 || width > 960 || height * 4 !== width * 5) throw invalid;
    return bytes;
  } catch { throw invalid; }
}

async function change(c: Context<Environment>, data: z.infer<typeof draft> | z.infer<typeof removal>) {
  const { bucket, members, revision, etag } = await current(c.env);
  const old = members.find(person => person.id === data.id);
  if (data.revision !== revision || (data.id && !old)) throw conflict();
  const next = members.filter(person => person !== old);
  const id = old?.id ?? crypto.randomUUID();
  let newPhoto: string | undefined;
  if ("name" in data) {
    if (data.position > next.length + 1 || next.length >= 100) throw conflict();
    const bylineOnly = data.bylineOnly ?? old?.bylineOnly ?? false;
    if (data.published && (bylineOnly || next.some(other => other.bylineOnly)) &&
        (bylineKey(data.name) === "kampusone team" || next.some(other => other.published && bylineKey(other.name) === bylineKey(data.name)))) {
      throw new AppError(409, "CONFLICT", "That byline already exists. Choose the saved profile or use a distinct full name.");
    }
    let photo = data.jpeg === null ? null : old?.photo ?? null;
    if (data.jpeg) {
      const bytes = portrait(data.jpeg);
      newPhoto = crypto.randomUUID();
      await bucket.put(imageKey(newPhoto), bytes, { httpMetadata: { contentType: "image/jpeg" } });
      photo = newPhoto;
    }
    next.splice(data.position - 1, 0, {
      id, name: data.name, role: data.role, bio: data.bio, published: data.published, photo, ...(bylineOnly ? { bylineOnly: true } : {}),
    });
  }
  // A stale editor must never restore a removed member or overwrite a newer photo.
  const saved = await bucket.put(key, JSON.stringify({ members: next, revision: crypto.randomUUID() }), {
    onlyIf: etag ? { etagMatches: etag } : new Headers({ "If-None-Match": "*" }),
    httpMetadata: { contentType: "application/json" },
  });
  if (!saved) {
    if (newPhoto) await bucket.delete(imageKey(newPhoto));
    throw conflict();
  }
  await recordAudit(c.env, {
    actorUserId: currentUser(c).id, action: "name" in data ? "website.team.saved" : "website.team.deleted",
    targetType: "website_team_member", targetId: id, requestId: c.get("requestId"),
    metadata: "name" in data ? { published: data.published, position: data.position, photoChanged: data.jpeg !== undefined } : {},
  });
  if (old?.photo && !seed.safeParse(old.photo).success && !next.some(person => person.photo === old.photo)) {
    await bucket.delete(imageKey(old.photo));
  }
  return c.json({ saved: true, id });
}

// Articles already store a public byline. Match it to a published portrait without
// sending draft names, photos or the private directory to the public blog.
const bylineKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
export async function publicBylines(env: Bindings) {
  const { members } = await current(env);
  const photos = new Map<string, string | null>();
  for (const person of members) {
    if (!person.published) continue;
    const key = bylineKey(person.name);
    photos.set(key, photos.has(key) ? null : person.photo);
  }
  return (article: Record<string, unknown>) => ({
    ...article, author_photo: photos.get(bylineKey(String(article.author_name))) ?? null,
  });
}

// Registered after the website router's /admin/* authentication middleware.
export function createTeamRouter(globalAccess: Access) {
  const routes = new Hono<Environment>();
  routes.get("/team", async c => {
    const { members } = await current(c.env);
    c.header("Cache-Control", "no-store");
    return c.json({ members: members.filter(person => person.published && !person.bylineOnly).map(({ id, name, role, bio, photo }) => ({ id, name, role, bio, photo })) });
  });
  routes.get("/team/photo/:id", async c => {
    const id = z.string().uuid().safeParse(c.req.param("id"));
    if (!id.success) throw notFound();
    const { members, bucket } = await current(c.env);
    if (!members.some(person => person.published && person.photo === id.data)) throw notFound();
    // A replacement always has a new UUID. Check current publication before
    // reusing any local copy, including a conditional request after removal.
    const headers = { "Content-Type": "image/jpeg", "Cache-Control": "private, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff", ETag: '"'+id.data+'"' };
    if (c.req.header("If-None-Match")===headers.ETag) return new Response(null,{status:304,headers});
    const file = await bucket.get(imageKey(id.data));
    if (!file) throw notFound();
    return new Response(file.body, { headers });
  });
  routes.get("/admin/team", async c => {
    await globalAccess(c, "content.view");
    const { members, revision } = await current(c.env);
    c.header("Cache-Control", "private, no-store");
    return c.json({ members, revision });
  });
  routes.get("/admin/team/photo/:id", async c => {
    await globalAccess(c, "content.view");
    const id = z.string().uuid().safeParse(c.req.param("id"));
    if (!id.success) throw notFound();
    const { members, bucket } = await current(c.env);
    if (!members.some(person => person.photo === id.data)) throw notFound();
    const file = await bucket.get(imageKey(id.data));
    if (!file) throw notFound();
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    c.header("Cache-Control", "private, no-store");
    return c.json({ jpeg: btoa(binary) });
  });
  routes.put("/admin/team", async c => {
    await globalAccess(c, "content.manage");
    return change(c, await input(c, draft));
  });
  routes.delete("/admin/team", async c => {
    await globalAccess(c, "content.delete");
    return change(c, await input(c, removal));
  });
  return routes;
}
