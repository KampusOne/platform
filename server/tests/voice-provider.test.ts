import { expect, test } from "vitest";
import { jwtVerify } from "jose";
import type { Bindings } from "../src/types";
import { enabledVoice, voicePass } from "../src/services/voice-provider";
const env = {
  VOICE_PILOT_MODE: "private",
  UNIFIED_SCHEMA_READY: "true",
  LIVEKIT_URL: "wss://example.livekit.cloud",
  LIVEKIT_API_KEY: "example",
  LIVEKIT_API_SECRET: "test-only-test-only-test-only-test-only",
} as Bindings;
test("kill switch and independent group rollout gate", async () => {
  expect(enabledVoice({ ...env, VOICE_PILOT_MODE: "off" })).toBe(false);
  expect(enabledVoice({ ...env, LIVEKIT_URL: "wss://foo.livekit.cloud.example.com" })).toBe(false);
  expect(enabledVoice(env)).toBe(true);
  await expect(voicePass(env, "room", "seat", true)).rejects.toThrow();
});
test.each([true, false])("passes grant only microphone access in the requested room (%s)", async (group) => {
  const { token } = await voicePass({ ...env, VOICE_PILOT_MODE: "groups" }, "room", "seat", group);
  const { payload } = await jwtVerify(token, new TextEncoder().encode(env.LIVEKIT_API_SECRET), {
    issuer: "example",
    subject: "seat",
  });
  expect(payload.exp! - payload.iat!).toBe(25);
  expect(payload.video).toEqual({
    room: "kampus-room",
    roomJoin: true,
    canSubscribe: true,
    canPublish: true,
    canPublishData: false,
    canPublishSources: ["microphone"],
    canUpdateOwnMetadata: false,
  });
  expect(payload.roomConfig).toMatchObject({ maxParticipants: group ? 6 : 2 });
});
