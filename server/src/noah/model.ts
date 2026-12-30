import type { Bindings } from "../types";
import { AppError } from "../lib/errors";
import { fit, shape, tokensOf } from "../lib/small-room";
import type { NoahSettings } from "./settings";
export { fit, shape };

export type ToolCall = { id: string; name: string; /** Always valid JSON. */ arguments: string; /** The model wrote details that cannot be read. */ broken?: boolean };
export type ChatMessage = { role: "system" | "user" | "assistant" | "tool"; content: string; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[]; tool_call_id?: string; name?: string };
export type ToolSpec = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };
export type Reply = { content: string; calls: ToolCall[]; neurons: number; place: string };
/** How long he thinks before he speaks. Harder work gets more room. */
export type Effort = "low" | "medium" | "high";

/**
 * Open models that a free Cloudflare account may use. The first also reads pictures and costs a third of the second,
 * so the daily allowance that Noah shares with Kira lasts much longer. Prices are in neurons for a million tokens.
 */
export const NOAH_MODELS = [
  { id: "@cf/google/gemma-4-26b-a4b-it", name: "Gemma 4", input: 9_091, cached: 4_545, output: 27_273 },
  { id: "@cf/openai/gpt-oss-120b", name: "gpt-oss-120b", input: 31_818, cached: 31_818, output: 68_182 },
] as const;

type Ask = { messages: ChatMessage[]; tools: ToolSpec[]; most: number; effort: Effort; timeout: number; session: string };
/** One place that can think. Places with the same purse share one allowance. */
type Place = { id: string; purse: string; /** Most tokens for question and answer together. */ room: number; ask(work: Ask): Promise<Reply> };

/** Nobody could think. `wait` is how long until the first place is free again, in milliseconds. */
export class NoThought extends AppError {
  constructor(readonly wait: number, readonly allowance: boolean) { super(503, "PROVIDER_UNAVAILABLE", "Noah could not think just now."); }
}

const clean = (text: string) => text.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "").replace(/<\|[a-z_]+\|?>/gi, "").trim();
/** Line breaks inside a text are the usual fault in what a model writes as JSON. */
function mended(text: string) {
  let inside = false, out = "";
  for (let index = 0; index < text.length; index++) {
    const letter = text[index]!;
    if (letter === "\\" && inside) { out += letter + (text[++index] ?? ""); continue; }
    if (letter === '"') inside = !inside;
    out += inside && letter < " " ? (letter === "\n" ? "\\n" : letter === "\t" ? "\\t" : "") : letter;
  }
  return out.replace(/,\s*([}\]])/g, "$1");
}
/** The details of a tool call as valid JSON, or null when they cannot be read. One bad call in the talk makes some models refuse everything after it. */
export function validArguments(given: unknown): string | null {
  if (given && typeof given === "object") return Array.isArray(given) ? null : JSON.stringify(given);
  const text = String(given ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "") || "{}";
  for (const attempt of [text, mended(text)]) {
    try { const value: unknown = JSON.parse(attempt); if (value && typeof value === "object" && !Array.isArray(value)) return JSON.stringify(value); } catch { /* The next attempt, or null. */ }
  }
  return null;
}
type RawCall = { id?: string; name?: string; arguments?: unknown; function?: { name?: string; arguments?: unknown } };
type Raw = { choices?: { finish_reason?: string; message?: { content?: unknown; tool_calls?: RawCall[] } }[]; response?: unknown; tool_calls?: RawCall[]; usage?: { neurons?: number; prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } } | null;
function readReply(value: unknown, place: string, price?: (typeof NOAH_MODELS)[number]): Reply {
  const reply = value as Raw, message = reply?.choices?.[0]?.message, used = reply?.usage;
  const calls = (message?.tool_calls ?? reply?.tool_calls ?? []).flatMap((call, index): ToolCall[] => {
    const made: { name?: string; arguments?: unknown } = call.function ?? call, name = made.name;
    if (!name) return [];
    const details = validArguments(made.arguments);
    return [{ id: call.id || "call_" + index, name, arguments: details ?? "{}", ...(details ? {} : { broken: true }) }];
  });
  // He ran out of room in the middle of a call. Without the long thinking there is enough.
  if (calls.some((call) => call.broken) && reply?.choices?.[0]?.finish_reason === "length") throw new Error("EMPTY_LENGTH");
  const content = clean(String(message?.content ?? (typeof reply?.response === "string" ? reply.response : "") ?? ""));
  if (!content && !calls.length) throw new Error(reply?.choices?.[0]?.finish_reason === "length" ? "EMPTY_LENGTH" : "EMPTY_REPLY");
  const cached = Number(used?.prompt_tokens_details?.cached_tokens ?? 0);
  const neurons = Number(used?.neurons ?? (price ? ((Number(used?.prompt_tokens ?? 0) - cached) * price.input + cached * price.cached + Number(used?.completion_tokens ?? 0) * price.output) / 1e6 : 0));
  return { content, calls, neurons: Number.isFinite(neurons) ? neurons : 0, place };
}
async function compatible(place: string, url: string, key: string | null, body: Record<string, unknown>, timeout: number) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(key ? { Authorization: "Bearer " + key } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  if (!response.ok) {
    // "Bad request" is our own fault, so the reason goes into the log. It speaks about the form of the request, not about its words.
    const why = [400, 413, 422].includes(response.status) ? (await response.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 130) : "";
    if (!why) await response.body?.cancel().catch(() => undefined);
    throw Object.assign(new Error("HTTP_" + response.status + (why ? " " + why : "")), { status: response.status, after: Number(response.headers.get("Retry-After")) || 0 });
  }
  return readReply(await response.json(), place);
}

const sizes: Record<Effort, number> = { low: 1100, medium: 2600, high: 5200 };
/** Cloudflare refuses a whole request when one message has no words (null). A tool's name helps models that ask for it. */
const plain = (messages: ChatMessage[], names: boolean) => messages.map(({ name, ...message }) => ({ ...message, content: message.content ?? "", ...(names && message.role === "tool" && name ? { name } : {}) }));
function places(env: Bindings, settings: NoahSettings): Place[] {
  const own = settings.model, groq = env.GROQ_API_KEY?.trim(), list: Place[] = [];
  if (own) list.push({ id: "own", purse: "own", room: 60_000, ask: (work) => compatible("own", own.url.replace(/\/+$/, "").replace(/\/v1$/, "") + "/v1/chat/completions", own.key, { model: own.name, messages: plain(work.messages, true), temperature: 0.3, max_tokens: work.most, ...(work.tools.length ? { tools: work.tools } : {}) }, Math.min(work.timeout, 25_000)) });
  if (env.AI) for (const model of NOAH_MODELS) list.push({ id: model.id, purse: "cloudflare", room: 100_000, ask: async (work) => readReply(await env.AI!.run(model.id, {
    messages: plain(work.messages, model.id.includes("google")), temperature: 0.3, max_tokens: work.most, ...(work.tools.length ? { tools: work.tools } : {}),
    ...(model.id.includes("openai") ? { reasoning_effort: work.effort } : { chat_template_kwargs: { enable_thinking: work.effort === "high" } }),
    // The same chat goes to the same machine, which still knows the beginning of it. That part is quicker and cheaper.
  }, { signal: AbortSignal.timeout(work.timeout), extraHeaders: { "x-session-affinity": work.session } } as { signal: AbortSignal }), model.id, model) });
  // Three models with an allowance each: 8,000 tokens a minute and 100 questions a day.
  if (groq) for (const [model, think] of [["qwen/qwen3.8-27b", { low: "none", medium: "low", high: "medium" }], ["openai/gpt-oss-120b", { low: "low", medium: "low", high: "medium" }], ["openai/gpt-oss-20b", { low: "low", medium: "low", high: "medium" }]] as const) list.push({ id: "groq/" + model, purse: "groq/" + model, room: 7_700, ask: (work) => compatible("groq/" + model, "https://api.groq.com/openai/v1/chat/completions", groq, {
    model, messages: plain(work.messages, false), temperature: 0.3, max_completion_tokens: work.most, reasoning_effort: think[work.effort], ...(model.startsWith("qwen") && think[work.effort] !== "none" ? { reasoning_format: "hidden" } : {}), ...(work.tools.length ? { tools: work.tools, tool_choice: "auto" } : {}),
  }, work.timeout) });
  return list;
}

// A place that refused is left alone until it said it is free again, so an answer does not wait for it each time.
const rests = new Map<string, number>();
export const restingPlaces = () => rests;
const until = (place: Place) => Math.max(rests.get(place.id) ?? 0, rests.get(place.purse) ?? 0);
/** True while the free allowance of the day is used up. */
export const allowanceGone = () => (rests.get("cloudflare") ?? 0) > Date.now();
function rest(place: Place, error: unknown) {
  const words = error instanceof Error ? error.message : "", { status = 0, after = 0 } = error as { status?: number; after?: number };
  if (/\b(?:4006|3036)\b|daily free allocation|used up/i.test(words)) rests.set(place.purse, Date.now() + 10 * 60_000);
  else if (/\b3040\b|out of capacity/i.test(words)) rests.set(place.id, Date.now() + 15_000);
  else if (status === 429) rests.set(place.id, Date.now() + Math.min(3_600_000, Math.max(2_000, (after || 30) * 1000)));
  else if ([401, 402, 403, 404].includes(status)) rests.set(place.id, Date.now() + 1_800_000);
}
/** What is known about his thinking, for the health page and for his own answers. */
export const thinkingState = () => ({ allowanceGone: allowanceGone(), resting: [...rests].filter(([, time]) => time > Date.now()).map(([place, time]) => ({ place, until: new Date(time).toISOString() })) });

/**
 * A private server comes first when one is connected, then Cloudflare, then Groq. Gemma answers an ordinary message in a second without
 * thinking, and needs half a minute with it. A hard question goes to gpt-oss first, which thinks in two or three seconds, for free when it is short.
 */
const orderFor = (places: Place[], effort: Effort, tokens: number) => {
  const rank = (place: Place) => (place.id === "own" ? 0 : place.id === "groq/openai/gpt-oss-120b" && tokens < 5_300 ? 1 : place.id.startsWith("@cf/openai") ? 2 : place.purse === "cloudflare" ? 3 : 4);
  return effort === "high" ? [...places].sort((a, b) => rank(a) - rank(b)) : places;
};
export async function think(env: Bindings, settings: NoahSettings, messages: ChatMessage[], tools: ToolSpec[], timeout = 28_000, effort: Effort = "medium", session = "noah"): Promise<Reply> {
  const deadline = Date.now() + timeout, all = orderFor(places(env, settings), effort, tokensOf(messages, tools));
  for (const place of all) {
    if (until(place) > Date.now()) continue;
    // A small place needs room for the thinking and the answer too.
    const fitted = shape(messages, tools, place.room - (place.room < 20_000 ? 1_900 : 700)) ?? shape(messages, tools, place.room - 700);
    if (!fitted) { console.warn(JSON.stringify({ level: "warn", event: "noah.too_long", place: place.id, tokens: tokensOf(messages, tools), tools: tools.length })); continue; }
    const { messages: list, tools: hand } = fitted;
    // Thinking that used up all its room is tried once more without it. A place that cannot take the tools still can talk.
    const tries: { depth: Effort; list: ChatMessage[]; hand: ToolSpec[] }[] = [{ depth: effort, list, hand }];
    for (const { depth, list: words, hand: tooled } of tries) {
      const left = deadline - Date.now();
      if (left < 1500) break;
      const from = Date.now(), most = Math.min(sizes[depth], place.room - tokensOf(words, tooled));
      try {
        const reply = await place.ask({ messages: words, tools: tooled, most, effort: depth, timeout: Math.max(1500, Math.min(left, 45_000)), session });
        console.info(JSON.stringify({ level: "info", event: "noah.thought", place: place.id, effort: depth, ms: Date.now() - from, neurons: Math.round(reply.neurons), calls: reply.calls.length, shortened: words !== messages, tools: tooled.length }));
        return reply;
      } catch (error) {
        const reason = error instanceof Error ? error.message : "unknown";
        console.warn(JSON.stringify({ level: "warn", event: "noah.model_unavailable", place: place.id, reason: reason.slice(0, 160) }));
        rest(place, error);
        if (tries.length > 2) break;
        if (reason === "EMPTY_LENGTH" && depth !== "low") tries.push({ depth: "low", list: words, hand: tooled });
        else if (/^HTTP_4(?:00|22)\b/.test(reason) && tooled.length) tries.push({ depth: "low", list: [{ ...words[0]!, content: words[0]!.content + "\n\nAt this moment you have no tools. Answer from the talk and from the list of what you did. Give no number, name or status that is not written there: say that you look it up as soon as you can." }, ...words.slice(1)], hand: [] });
      }
    }
  }
  const free = all.map(until).filter((time) => time > Date.now());
  throw new NoThought(free.length === all.length && free.length ? Math.max(500, Math.min(...free) - Date.now()) : 4_000, allowanceGone());
}
