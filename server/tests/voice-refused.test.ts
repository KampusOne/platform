import { afterEach, expect, it, vi } from "vitest";
import { expressiveVoice, noteFault, voiceFault, VoiceRefused } from "../src/services/kira-voice";
import type { Bindings } from "../src/types";

const files = new Map<string, string>();
const env = { GEMINI_API_KEY: "AIzaSyTESTKEYTESTKEYTESTKEYTESTKEY0", PRIVATE_BUCKET: { get: async (key: string) => (files.has(key) ? { json: async () => JSON.parse(files.get(key)!) as unknown } : null), put: async (key: string, body: string) => { files.set(key, body); } } } as unknown as Bindings;
afterEach(() => vi.unstubAllGlobals());

it("says why Google refused, and never shows the key", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ error: { code: 403, status: "PERMISSION_DENIED", message: "Your API key AIzaSyTESTKEYTESTKEYTESTKEYTESTKEY0 was reported as leaked. Please use another API key.", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_BLOCKED" }] } }, { status: 403 }));
  const refused = await expressiveVoice(env, "Hello there, this is a test.", "alba").catch((error: unknown) => error);
  expect(refused).toBeInstanceOf(VoiceRefused);
  expect((refused as Error).message).toBe("Google refused the expressive voice (403). API_KEY_BLOCKED: Your API key [key] was reported as leaked. Please use another API key.");
  // A key in another form is not in the message either.
  vi.stubGlobal("fetch", async () => Response.json({ error: { status: "PERMISSION_DENIED", message: "The key AQ.test-key-in-the-new-form may not use this service." } }, { status: 403 }));
  expect(((await expressiveVoice({ ...env, GEMINI_API_KEY: "AQ.test-key-in-the-new-form" }, "Hello there.", "alba").catch((error: unknown) => error)) as Error).message).toBe("Google refused the expressive voice (403). PERMISSION_DENIED: The key [key] may not use this service.");
  vi.stubGlobal("fetch", async () => new Response("<html>", { status: 502 }));
  expect(((await expressiveVoice(env, "Hello there.", "alba").catch((error: unknown) => error)) as Error).message).toBe("Google refused the expressive voice (502)");
});
it("keeps the last refusal for the owner until a reading works again", async () => {
  expect(await voiceFault(env)).toBeNull();
  await noteFault(env, "Google refused the expressive voice (403)");
  expect((await voiceFault(env))?.reason).toMatch(/403/);
  await noteFault(env, null);
  expect(await voiceFault(env)).toBeNull();
  expect(await voiceFault({} as Bindings)).toBeNull();
});
