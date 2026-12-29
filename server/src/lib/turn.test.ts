import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Bindings } from "../types";
const key = "a".repeat(32), env = { TURN_RELAY: key + ":synthetic-relay-secret" } as Bindings;
const relay = { iceServers: [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] },
  { urls: ["turn:turn.cloudflare.com:3478?transport=udp", "turn:turn.cloudflare.com:53?transport=udp", "turns:turn.cloudflare.com:443?transport=tcp"], username: "someone", credential: "for-a-while" }] };
let turn: typeof import("./turn");
beforeEach(async () => { vi.resetModules(); turn = await import("./turn"); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it("lets two phones on open networks call without a relay", async () => {
  const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
  expect(turn.relayReady({} as Bindings)).toBe(false);
  const servers = await turn.iceServers({} as Bindings);
  expect(servers).toHaveLength(1); expect(servers[0]!.urls.every((url) => url.startsWith("stun:"))).toBe(true); expect(fetch).not.toHaveBeenCalled();
});
it("asks for one short password, leaves out the port browsers refuse and reuses it for a while", async () => {
  const fetch = vi.fn(async () => Response.json(relay, { status: 201 })); vi.stubGlobal("fetch", fetch);
  const servers = await turn.iceServers(env); await turn.iceServers(env);
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, request] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe(`https://rtc.live.cloudflare.com/v1/turn/keys/${key}/credentials/generate-ice-servers`);
  expect(JSON.parse(String(request.body))).toEqual({ ttl: 10_800 });
  expect(JSON.stringify(servers)).not.toContain("synthetic-relay-secret"); expect(servers.flatMap((server) => server.urls).some((address) => /:53(\?|$)/.test(address))).toBe(false);
  expect(servers.at(-1)).toMatchObject({ username: "someone", credential: "for-a-while" });
});
it("still starts the call when the relay cannot answer", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 401 })));
  expect((await turn.iceServers(env))[0]!.credential).toBeUndefined();
});
