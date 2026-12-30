import { describe, expect, it, vi } from "vitest";
import { countedAI, neuronsOf, rolling } from "./ai-allowance";
import type { Bindings } from "../types";

const hour = (at: string, used: number) => ({ at: Date.parse(at + ":00:00Z"), used });
describe("the free AI allowance", () => {
  it("counts the last 24 hours, as the account's own log of 29 and 30 December shows", () => {
    const log = [hour("2026-12-28T10", 610), hour("2026-12-28T11", 1911), hour("2026-12-28T12", 202), hour("2026-12-29T06", 44), hour("2026-12-29T08", 152), hour("2026-12-29T10", 7766)];
    // Refused at 11 AM with less than 10,000 since midnight. Free again when the afternoon before had left the window.
    expect(rolling(log, Date.parse("2026-12-29T11:01:00Z"))).toEqual({ used: 10_075, limit: 10_000, back: "2026-12-29T12:00:00.000Z" });
    const night = [...log, hour("2026-12-29T13", 761), hour("2026-12-29T17", 822), hour("2026-12-29T18", 321), hour("2026-12-29T21", 580)], morning = rolling(night, Date.parse("2026-12-30T05:40:00Z"));
    expect(morning.used).toBe(10_446); expect(morning.back).toBe("2026-12-30T11:00:00.000Z");
    expect(rolling(night, Date.parse("2026-12-30T11:05:00Z"))).toEqual({ used: 2484, limit: 10_000, back: null });
    expect(rolling([], Date.now()).back).toBeNull();
  });
  it("knows what a use costs", () => {
    expect(Math.round(neuronsOf("@cf/deepgram/aura-2-en", { text: "a".repeat(411) }, new ReadableStream()))).toBe(1121);
    expect(neuronsOf("@cf/openai/gpt-oss-120b", {}, { usage: { prompt_tokens: 4000, completion_tokens: 300 } })).toBeCloseTo(147.7, 1);
    expect(neuronsOf("@cf/google/gemma-4-26b-a4b-it", {}, { usage: { neurons: 41.5 } })).toBe(41.5);
    // A picture is not counted by its letters.
    expect(neuronsOf("@cf/google/gemma-4-26b-a4b-it", { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64," + "A".repeat(2_000_000) } }] }] }, {})).toBeLessThan(40);
    expect(neuronsOf("@cf/unknown/model", { prompt: "hello" }, {})).toBe(0);
  });
  it("gives the same answer and error as before, and leaves the paid plan alone", async () => {
    const run = vi.fn(async () => ({ response: "ok", usage: { prompt_tokens: 10, completion_tokens: 2 } })), later = vi.fn(), env = { AI: { run } } as unknown as Bindings;
    expect(await countedAI(env, later).AI!.run("@cf/google/gemma-4-26b-a4b-it", { prompt: "x" })).toEqual({ response: "ok", usage: { prompt_tokens: 10, completion_tokens: 2 } });
    // Less than half a neuron is not worth a line in the database.
    expect(later).not.toHaveBeenCalled(); expect(countedAI({ ...env, WORKERS_PAID: "true" } as Bindings, later).AI).toBe(env.AI);
    run.mockRejectedValueOnce(new Error("4006: used up")); await expect(countedAI(env, later).AI!.run("m", {})).rejects.toThrow("4006");
  });
});
