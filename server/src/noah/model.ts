import type { Bindings } from "../types";
import { AppError } from "../lib/errors";
import type { NoahSettings } from "./settings";

export type ToolCall = { id: string; name: string; arguments: string };
export type ChatMessage = { role: "system" | "user" | "assistant" | "tool"; content: string; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[]; tool_call_id?: string };
export type ToolSpec = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };
type Reply = { content: string; calls: ToolCall[]; neurons: number };

/** gpt-oss-120b is an open-weight model. It runs on Cloudflare here, and the same model runs in Ollama. */
export const NOAH_MODEL = "@cf/openai/gpt-oss-120b";

function readReply(value: unknown): Reply {
  const reply = value as { choices?: { message?: { content?: unknown; tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[] } }[]; response?: unknown; usage?: { neurons?: number } } | null;
  const message = reply?.choices?.[0]?.message;
  const calls = (message?.tool_calls ?? []).flatMap((call, index) => (call.function?.name ? [{ id: call.id || "call_" + index, name: call.function.name, arguments: typeof call.function.arguments === "string" ? call.function.arguments : JSON.stringify(call.function.arguments ?? {}) }] : []));
  const content = String(message?.content ?? reply?.response ?? "").trim();
  if (!content && !calls.length) throw new Error("EMPTY_REPLY");
  return { content, calls, neurons: Number(reply?.usage?.neurons ?? 0) };
}
async function compatible(url: string, key: string | null, body: Record<string, unknown>, timeout: number) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(key ? { Authorization: "Bearer " + key } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error("HTTP_" + response.status);
  return readReply(await response.json());
}

/** How long he thinks before he speaks. Harder work gets more room. */
export type Effort = "low" | "medium" | "high";
const room: Record<Effort, number> = { low: 2200, medium: 3600, high: 6000 };
/** A private server comes first when one is connected, then Cloudflare, then Groq with the same model. */
export async function think(env: Bindings, settings: NoahSettings, messages: ChatMessage[], tools: ToolSpec[], timeout = 28_000, effort: Effort = "medium"): Promise<Reply> {
  const deadline = Date.now() + timeout, body = { messages, temperature: 0.2, ...(tools.length ? { tools } : {}) };
  const left = () => Math.max(1500, deadline - Date.now());
  const options: (() => Promise<Reply>)[] = [];
  if (settings.model) options.push(() => compatible(settings.model!.url.replace(/\/+$/, "").replace(/\/v1$/, "") + "/v1/chat/completions", settings.model!.key, { ...body, model: settings.model!.name, max_tokens: 1800 }, Math.min(left(), 20_000)));
  // Cloudflare refuses a whole request when one message has no words (null), which every message with a tool call had. Empty words are fine.
  if (env.AI) options.push(async () => readReply(await env.AI!.run(NOAH_MODEL, { ...body, messages: messages.map((message) => ({ ...message, content: message.content ?? "" })), max_tokens: room[effort], reasoning_effort: effort }, { signal: AbortSignal.timeout(left()) })));
  if (env.GROQ_API_KEY) options.push(() => compatible("https://api.groq.com/openai/v1/chat/completions", env.GROQ_API_KEY!, { ...body, model: "openai/gpt-oss-120b", max_completion_tokens: 2200, reasoning_effort: "low" }, left()));
  for (const option of options) {
    if (deadline - Date.now() < 1500) break;
    try { return await option(); } catch (error) { console.warn(JSON.stringify({ event: "noah.model_unavailable", reason: error instanceof Error ? error.message.slice(0, 60) : "unknown" })); }
  }
  throw new AppError(503, "PROVIDER_UNAVAILABLE", "Noah could not think just now. Nothing was changed. Try again in a minute.");
}
