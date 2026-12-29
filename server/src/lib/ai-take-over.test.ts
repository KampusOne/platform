import { beforeEach, expect, it, vi } from "vitest";
import { reliefPlaces, restingPlaces, takeOver } from "./ai-take-over";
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
it("gives up for a picture, a question that is too long, no key and no time", async () => {
  const fetcher = vi.fn<typeof fetch>(async () => answer());
  expect(await takeOver(keys, [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:" } }] }], undefined, 2000, soon(), false, fetcher)).toBeNull();
  expect(await takeOver({ GROQ_API_KEY: "synthetic" }, [{ role: "user", content: "x".repeat(40_000) }], undefined, 2000, soon(), true, fetcher)).toBeNull();
  expect(await takeOver({}, question, undefined, 2000, soon(), false, fetcher)).toBeNull();
  expect(await takeOver(keys, question, undefined, 2000, Date.now() + 900, false, fetcher)).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});
