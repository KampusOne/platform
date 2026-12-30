import { beforeEach, expect, it, vi } from "vitest";
import { lookElsewhere, reliefPlaces, restingPlaces, takeOver } from "./ai-take-over";
import type { AIMessage, AITool } from "./ai-provider";
const keys = { GROQ_API_KEY: "synthetic-groq", GEMINI_API_KEY: "synthetic-google" };
const question: AIMessage[] = [{ role: "system", content: "You are Kira." }, { role: "user", content: "What is Ohm's law?" }];
const tools: AITool[] = [{ type: "function", function: { name: "calculate", description: "Work out a sum", parameters: { type: "object", properties: {} } } }];
const answer = (text = "V = IR") => Response.json({ choices: [{ finish_reason: "stop", message: { content: text } }], usage: { prompt_tokens: 10, completion_tokens: 4 } });
const soon = () => Date.now() + 30_000;
beforeEach(() => { restingPlaces().clear(); vi.spyOn(console, "warn").mockImplementation(() => undefined); });
it("asks the same model on the other account first", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => answer());
  const relief = await takeOver(keys, question, tools, 3000, soon(), true, fetcher);
  expect(relief).toMatchObject({ provider: "groq", model: "openai/gpt-oss-120b" });
  const body = JSON.parse(String(fetcher.mock.calls[0]![1]!.body));
  expect(body.tools).toHaveLength(1); expect(body.messages).toEqual(question); expect(body.max_completion_tokens).toBe(3000);
});
it("keeps a student's own conversation away from Google unless the owner allowed it", async () => {
  expect(reliefPlaces(keys, true).map((place) => place.name)).not.toContain("Google");
  expect(reliefPlaces(keys, false).map((place) => place.name)).toContain("Google");
  expect(reliefPlaces({ ...keys, KIRA_GOOGLE_BACKUP: "true" }, true).map((place) => place.name)).toContain("Google");
});
it("moves on when a place refuses, and leaves that place alone for a while", async () => {
  const fetcher = vi.fn<typeof fetch>(async (_url, request) => /120b|qwen/.test(String((request as RequestInit).body)) ? new Response(null, { status: 429 }) : answer());
  expect((await takeOver(keys, question, undefined, 2000, soon(), true, fetcher))?.model).toBe("openai/gpt-oss-20b");
  expect(fetcher.mock.calls.map((call) => JSON.parse(String(call[1]!.body)).model)).toEqual(["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"]);
  fetcher.mockClear();
  await takeOver(keys, question, undefined, 2000, soon(), true, fetcher);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("tells another company's model about earlier tool calls in words", async () => {
  const fetcher = vi.fn<typeof fetch>(async (url) => String(url).includes("groq") ? new Response(null, { status: 500 }) : answer());
  const talk: AIMessage[] = [...question, { role: "assistant", content: null, tool_calls: [{ id: "a", type: "function", function: { name: "calculate", arguments: "{}" } }] }, { role: "tool", tool_call_id: "a", content: "42" }];
  await takeOver(keys, talk, tools, 2000, soon(), false, fetcher);
  const sent = JSON.parse(String(fetcher.mock.calls.find(([url]) => String(url).includes("googleapis"))![1]!.body)) as { messages: AIMessage[] };
  expect(sent.messages.some((message) => message.role === "tool" || message.tool_calls)).toBe(false);
  expect(String(sent.messages.at(-1)!.content)).toContain("42");
});
it("shows a picture only to the model that can see, and keeps its thoughts out of the answer", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => answer("A transformer."));
  const photo: AIMessage[] = [question[0]!, { role: "user", content: [{ type: "text", text: "What is this?" }, { type: "image_url", image_url: { url: "data:image/png;base64,AAAA", detail: "high" } }] }];
  expect((await takeOver(keys, photo, tools, 3000, soon(), true, fetcher))?.model).toBe("qwen/qwen3.8-27b");
  expect(fetcher).toHaveBeenCalledTimes(1);
  const body = JSON.parse(String(fetcher.mock.calls[0]![1]!.body));
  expect(body.reasoning_format).toBe("hidden"); expect(body.tools).toHaveLength(1);
  expect(body.messages[1].content[1]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } });
  // With long tools there would be no room for the answer.
  await takeOver(keys, photo, [{ ...tools[0]!, function: { ...tools[0]!.function, description: "x".repeat(16_000) } }], 3000, soon(), true, fetcher);
  expect(JSON.parse(String(fetcher.mock.calls[1]![1]!.body)).tools).toBeUndefined();
});
it("copies a page with the spare picture model, and rests when that refuses", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => answer("MON | MTH 101 | -"));
  expect(await lookElsewhere(keys, { mimeType: "image/jpeg", data: "AAAA" }, "Copy the table.", soon(), 3600, fetcher)).toBe("MON | MTH 101 | -");
  const body = JSON.parse(String(fetcher.mock.calls[0]![1]!.body));
  expect(body).toMatchObject({ model: "qwen/qwen3.8-27b", reasoning_effort: "none", temperature: 0, max_completion_tokens: 3600 });
  expect(await lookElsewhere({}, { mimeType: "image/jpeg", data: "AAAA" }, "Copy.", soon(), 3600, fetcher)).toBeNull();
  fetcher.mockResolvedValue(new Response(null, { status: 429 }));
  expect(await lookElsewhere(keys, { mimeType: "image/jpeg", data: "AAAA" }, "Copy.", soon(), 3600, fetcher)).toBeNull();
  fetcher.mockClear();
  expect(await lookElsewhere(keys, { mimeType: "image/jpeg", data: "AAAA" }, "Copy.", soon(), 3600, fetcher)).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});
it("gives up for too many pictures, a question that is too long, no key and no time", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => answer());
  expect(await takeOver(keys, [{ role: "user", content: Array.from({ length: 4 }, () => ({ type: "image_url", image_url: { url: "data:" } })) }], undefined, 2000, soon(), false, fetcher)).toBeNull();
  expect(await takeOver({ GROQ_API_KEY: "synthetic" }, [{ role: "user", content: "x".repeat(40_000) }], undefined, 2000, soon(), true, fetcher)).toBeNull();
  expect(await takeOver({}, question, undefined, 2000, soon(), false, fetcher)).toBeNull();
  expect(await takeOver(keys, question, undefined, 2000, Date.now() + 900, false, fetcher)).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});
it("answers in a long chat too: the oldest talk stays behind, all of her tools come along", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => answer("Yes, the test is on Friday."));
  const many: AITool[] = Array.from({ length: 20 }, (_, index) => ({ type: "function", function: { name: "tool_" + index, description: "Finds something for the student. " + "It explains at length when to use it. ".repeat(8), parameters: { type: "object", properties: { words: { type: "string", description: "What to look for, in the student's own words, with every name that was said before" } } } } }));
  const talk: AIMessage[] = [question[0]!, ...Array.from({ length: 16 }, (_, index): AIMessage => ({ role: index % 2 ? "assistant" : "user", content: `Message ${index}. ` + "We talked about circuits. ".repeat(60) })), { role: "user", content: "And is the test on Friday?" }];
  // Before, every place was skipped here without a word and the student read that Kira had reached her allowance.
  expect(await takeOver(keys, talk, many, 3000, soon(), true, fetcher)).toMatchObject({ model: "openai/gpt-oss-120b" });
  const body = JSON.parse(String(fetcher.mock.calls[0]![1]!.body)) as { messages: AIMessage[]; tools: AITool[]; max_completion_tokens: number };
  expect(body.messages[0]).toEqual(question[0]); expect(body.messages.at(-1)!.content).toBe("And is the test on Friday?"); expect(String(body.messages.at(-2)!.content)).toMatch(/^Message 15\./);
  expect(body.tools).toHaveLength(20); expect(body.max_completion_tokens).toBeGreaterThanOrEqual(1700); expect((JSON.stringify(body.messages).length + JSON.stringify(body.tools).length) / 3.5).toBeLessThan(6200);
  // A document that no free place can hold is left to the next service, as before.
  expect(await takeOver(keys, [question[0]!, { role: "user", content: "Summarise: " + "long text ".repeat(6000) }], undefined, 3000, soon(), true, fetcher)).toBeNull();
});
