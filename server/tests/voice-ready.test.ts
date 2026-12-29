import { beforeEach, expect, it, vi } from "vitest";
import { forgetVoice, noteVoice, voiceReady } from "../src/services/kira-studio";
import type { Bindings } from "../src/types";

let voice = "expressive";
vi.mock("../src/lib/platform-settings", () => ({ setting: async () => ({ voice, voiceCharacters: 1000 }) }));
const files = new Map<string, string>(), spoken: string[] = [];
const bucket = { get: async (key: string) => (files.has(key) ? { json: async () => JSON.parse(files.get(key)!) as unknown } : null), put: async (key: string, body: string) => { files.set(key, body); } };
const env = (more: object = {}) => ({ AI_ASSISTANT_ENABLED: "true", KIRA_WORKERS_SPEECH: "true", GEMINI_API_KEY: "test", PRIVATE_BUCKET: bucket, AI: { run: async (model: string) => { spoken.push(model); } }, ...more }) as unknown as Bindings;
const fresh = async () => { forgetVoice(); return { voiceReady, noteVoice }; };
beforeEach(() => { files.clear(); spoken.length = 0; voice = "expressive"; });

it("offers the voice without speaking a word to find out", async () => {
  const { voiceReady } = await fresh();
  expect(await voiceReady(env())).toBe(true);
  // The natural voice is enough. Cloudflare's own may be out of its allowance.
  expect(await voiceReady(env({ KIRA_WORKERS_SPEECH: "false" }))).toBe(true);
  expect(await voiceReady(env({ AI_ASSISTANT_ENABLED: "false" }))).toBe(false);
  voice = "standard";
  expect(await voiceReady(env({ KIRA_WORKERS_SPEECH: "false" }))).toBe(false);
  expect(spoken).toEqual([]);
});
it("hides it for twenty minutes after every voice failed, also on another copy of the server", async () => {
  const first = await fresh();
  await first.noteVoice(env(), false);
  expect(await first.voiceReady(env())).toBe(false);
  const second = await fresh();
  expect(await second.voiceReady(env())).toBe(false);
  // A reading that worked brings it back at once.
  await second.noteVoice(env(), true);
  expect(await second.voiceReady(env())).toBe(true); expect(await (await fresh()).voiceReady(env())).toBe(true);
  const now = Date.now;
  await second.noteVoice(env(), false);
  Date.now = () => now() + 21 * 60_000;
  try { expect(await second.voiceReady(env())).toBe(true); } finally { Date.now = now; }
});
