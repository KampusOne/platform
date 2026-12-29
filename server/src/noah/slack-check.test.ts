import { afterEach, describe, expect, it, vi } from "vitest";
import { channelId, listChannels } from "./slack-check";
import { slackManifest } from "./slack";

type Reply = Record<string, unknown>;
const secret = "xoxb-111111111111-doNotShowThis";
/** Answers each request with the next reply, the way Slack does: the permissions travel in a header. */
function slackSays(replies: Reply[], scopes = "channels:read,groups:read") {
  const asked: { url: string; type: string; body: URLSearchParams }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    asked.push({ url, type: new Headers(init.headers).get("Content-Type") ?? "", body: new URLSearchParams(String(init.body)) });
    const reply = replies.shift() ?? { ok: true, channels: [] };
    return reply.status === 429 ? new Response("", { status: 429, headers: { "Retry-After": "1" } }) : Response.json(reply, { headers: { "X-OAuth-Scopes": scopes } });
  }));
  return asked;
}
const channel = (id: string, name: string, more: Reply = {}) => ({ id, name, is_private: false, is_member: false, ...more });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the Slack channel list", () => {
  it("asks for public and private channels as form fields and follows every page", async () => {
    const asked = slackSays([{ ok: true, channels: [channel("C00000001", "zebra")], response_metadata: { next_cursor: "page2" } }, { ok: true, channels: [channel("C00000002", "alerts", { is_private: true })], response_metadata: { next_cursor: "" } }]);
    const { channels, problem } = await listChannels(secret);
    expect(problem).toBeNull();
    expect(channels.map((entry) => entry.name)).toEqual(["alerts", "zebra"]);
    expect(channels[0]).toMatchObject({ private: true, member: true });
    expect(asked).toHaveLength(2);
    expect(asked[0]!.type).toContain("application/x-www-form-urlencoded");
    expect(asked[0]!.body.get("types")).toBe("public_channel,private_channel");
    expect(asked[1]!.body.get("cursor")).toBe("page2");
  });
  it("names the missing permission instead of returning an empty list", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    slackSays([{ ok: false, error: "missing_scope", needed: "channels:read,groups:read", provided: "chat:write" }], "chat:write");
    const { channels, problem } = await listChannels(secret);
    expect(channels).toEqual([]);
    expect(problem).toMatchObject({ code: "missing_scope", missing: ["channels:read", "groups:read"] });
    expect(JSON.stringify(warned.mock.calls)).not.toContain("doNotShowThis");
  });
  it("still lists public channels when only private ones are not allowed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const asked = slackSays([{ ok: false, error: "missing_scope", needed: "groups:read" }, { ok: true, channels: [channel("C00000001", "general")] }], "chat:write,channels:read");
    const { channels, problem } = await listChannels(secret);
    expect(channels.map((entry) => entry.name)).toEqual(["general"]);
    expect(problem?.missing).toEqual(["groups:read"]);
    expect(asked[1]!.body.get("types")).toBe("public_channel");
  });
  it("waits out one short limit and names a refused token", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const waits: number[] = [];
    slackSays([{ status: 429 }, { ok: true, channels: [channel("C00000001", "general")] }]);
    expect((await listChannels(secret, { wait: async (ms) => waits.push(ms) })).channels).toHaveLength(1);
    expect(waits).toEqual([1000]);
    slackSays([{ ok: false, error: "invalid_auth" }]);
    expect((await listChannels(secret)).problem?.code).toBe("invalid_auth");
  });
});

it("reads a channel ID from an ID, a copied link or a mention", () => {
  expect(channelId("C0123ABCD")).toBe("C0123ABCD");
  expect(channelId(" https://campus.slack.com/archives/C0123ABCDE/p1700000000 ")).toBe("C0123ABCDE");
  expect(channelId("https://app.slack.com/client/T0123ABCD/G0123ABCD")).toBe("G0123ABCD");
  expect(channelId("<#C0123ABCD|alerts>")).toBe("C0123ABCD");
  expect(channelId("alerts")).toBeNull();
  expect(channelId("T0123ABCD")).toBeNull();
});
it("creates the app with both list permissions and the invitation event", () => {
  const { manifest } = slackManifest("https://api.example.com");
  expect(manifest.oauth_config.scopes.bot).toEqual(expect.arrayContaining(["channels:read", "groups:read", "channels:join", "chat:write"]));
  expect(manifest.settings.event_subscriptions.bot_events).toContain("member_joined_channel");
});
