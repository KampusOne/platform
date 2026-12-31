import { beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { encode } from "jpeg-js";
import { AppError } from "../lib/errors";
import type { Bindings, Variables } from "../types";
import { publicBylines } from "./website-team";
import { websiteRoutes } from "./website";

const state = vi.hoisted(() => ({ scope: vi.fn(), audit: vi.fn() }));
vi.mock("../lib/audit", () => ({ recordAudit: state.audit }));
vi.mock("../lib/admin-access", () => ({ resolveAdminScope: state.scope }));
vi.mock("../middleware/auth", async () => {
  const { AppError } = await import("../lib/errors");
  return {
    currentUser: () => ({ id: "00000000-0000-4000-8000-000000000001" }),
    requireAuth: async (c: { req: { header(name: string): string | undefined } }, next: () => Promise<void>) => {
      if (!c.req.header("Authorization")) throw new AppError(401, "UNAUTHENTICATED", "Sign in.");
      await next();
    },
  };
});

const files = new Map<string, { value: Uint8Array; etag: string }>();
let raced = false;
const bucket = {
  async get(name: string) {
    const stored = files.get(name);
    return stored ? {
      etag: stored.etag, body: stored.value,
      json: async () => JSON.parse(new TextDecoder().decode(stored.value)),
      arrayBuffer: async () => stored.value.buffer,
    } : null;
  },
  async put(name: string, bytes: string | Uint8Array, options: { onlyIf?: Headers | R2Conditional }) {
    const previous = files.get(name);
    if (name.endsWith(".json")) {
      const condition = options.onlyIf;
      if (raced || !condition || (condition instanceof Headers
        ? condition.get("If-None-Match") !== "*" || previous
        : previous?.etag !== condition.etagMatches)) return null;
    }
    const stored = { value: typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes, etag: crypto.randomUUID() };
    files.set(name, stored);
    return stored;
  },
  async delete(name: string) { files.delete(name); },
};
const env = { PRIVATE_BUCKET: bucket } as unknown as Bindings;
const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
app.route("/v1/website", websiteRoutes);
app.onError((error, c) => c.json({ message: error.message }, error instanceof AppError ? error.status : 500));
const get = (path: string, auth = false) => app.request("/v1/website/" + path, { headers: auth ? { Authorization: "Bearer test" } : {} }, env);
const write = (body: object, method = "PUT", auth = true) => app.request("/v1/website/admin/team", {
  method, body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...(auth ? { Authorization: "Bearer test" } : {}) },
}, env);
type Member = { id: string; name: string; photo: string | null };
const read = async () => (await get("admin/team", true)).json() as Promise<{ members: Member[]; revision: string }>;
const draft = { name: "Example Person", role: "Design", bio: "Product design", position: 1, published: false, revision: "initial" };
const jpeg = encode({ width: 160, height: 200, data: new Uint8Array(160 * 200 * 4) }, 85).data.toString("base64");

beforeEach(() => {
  vi.clearAllMocks(); files.clear(); raced = false;
  state.scope.mockResolvedValue(null);
});

describe("website team directory", () => {
  it("shares a portrait across matching articles without putting a blog author in the team stack", async () => {
    expect((await write({ ...draft, bylineOnly: true, published: true, jpeg })).status).toBe(200);
    const first = await read(), author = first.members[0]!;
    expect(await (await get("team")).text()).not.toContain(draft.name);
    const byline = await publicBylines(env);
    expect(byline({author_name:" EXAMPLE  Person "}).author_photo).toBe(author.photo);
    expect((await get("team/photo/" + author.photo)).status).toBe(200);
    expect((await write({ ...draft, name:"example person", revision:first.revision, bylineOnly:true, published:true })).status).toBe(409);
    expect((await write({ ...draft, revision:first.revision, id:author.id })).status).toBe(200);
    expect((await publicBylines(env))({author_name:draft.name}).author_photo).toBeNull();
    expect((await get("team/photo/" + author.photo)).status).toBe(404);
  });

  it("requires sign-in and a global grant for each operation", async () => {
    expect((await get("admin/team")).status).toBe(401);
    expect((await write(draft, "PUT", false)).status).toBe(401);
    state.scope.mockResolvedValue("single-school-id");
    expect((await get("admin/team", true)).status).toBe(403);
    expect((await get("admin/team/photo/test", true)).status).toBe(403);
    expect((await write(draft)).status).toBe(403);
    expect((await write({ revision: "initial", id: "gideon" }, "DELETE")).status).toBe(403);
    expect(state.scope.mock.calls.map(args => args[3])).toEqual(["content.view", "content.view", "content.manage", "content.delete"]);
    expect(files.size).toBe(0);
  });

  it("keeps private drafts and their photos out of public results, then publishes, reorders and removes them", async () => {
    expect((await write({ ...draft, jpeg })).status).toBe(200);
    const first = await read();
    const member = first.members[0]!;
    expect(first.members).toHaveLength(4);
    expect(member.name).toBe(draft.name);
    expect(await (await get("team")).text()).not.toContain(draft.name);
    expect((await get("team/photo/" + member.photo)).status).toBe(404);
    expect(await (await get("admin/team/photo/" + member.photo, true)).json()).toEqual({ jpeg });
    const edits = { ...draft, id: member.id, revision: first.revision, published: true, position: 2 };
    expect((await write(edits)).status).toBe(200);
    const publicList = await (await get("team")).json() as { members: Member[] };
    expect(publicList.members[1]?.id).toBe(member.id);
    expect(publicList.members[1]).not.toHaveProperty("published");
    const picture = await get("team/photo/" + member.photo);
    expect(picture.headers.get("Content-Type")).toBe("image/jpeg");
    expect(picture.headers.get("Cache-Control")).toContain("must-revalidate");
    const validatePhoto = () => app.request("/v1/website/team/photo/" + member.photo, {
      headers: { "If-None-Match": picture.headers.get("ETag")! }
    }, env);
    expect((await validatePhoto()).status).toBe(304);
    expect((await picture.arrayBuffer()).byteLength).toBe(atob(jpeg).length);
    const next = await read();
    expect((await write({ revision: next.revision, id: member.id }, "DELETE")).status).toBe(200);
    expect((await validatePhoto()).status).toBe(404);
    expect((await get("team/photo/" + member.photo)).status).toBe(404);
    expect(files.size).toBe(1);
    expect(state.audit).toHaveBeenCalledTimes(3);
  });

  it("rejects stale saves and cleans up a portrait when the roster changed concurrently", async () => {
    expect((await write({ ...draft, revision: "stale" })).status).toBe(409);
    raced = true;
    expect((await write({ ...draft, jpeg })).status).toBe(409);
    expect(files.size).toBe(0);
    expect(state.audit).not.toHaveBeenCalled();
  });

  it("rejects arbitrary image references, invalid pixels, appended content and invalid names", async () => {
    for (const patch of [
      { photo: "https://example.com" }, { jpeg: btoa("<svg></svg>") }, { jpeg: btoa(atob(jpeg) + "extra") },
      { name: " " }, { name: "n".repeat(91) }, { position: 0 }, { published: "false" },
    ]) expect((await write({ ...draft, ...patch })).status).toBe(400);
    expect(files.size).toBe(0);
    expect(state.audit).not.toHaveBeenCalled();
  });

  it("does not repopulate a deliberately empty directory", async () => {
    for (const id of ["gideon", "orobosa", "joshua"]) {
      expect((await write({ id, revision: (await read()).revision }, "DELETE")).status).toBe(200);
    }
    expect(await (await get("team")).json()).toEqual({ members: [] });
  });
});
