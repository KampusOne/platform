import type { Bindings } from "../types";
import { AppError } from "../lib/errors";
import type { NoahSettings } from "./settings";

export type ToolCall = { id: string; name: string; arguments: string };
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
type RawCall = { id?: string; name?: string; arguments?: unknown; function?: { name?: string; arguments?: unknown } };
type Raw = { choices?: { finish_reason?: string; message?: { content?: unknown; tool_calls?: RawCall[] } }[]; response?: unknown; tool_calls?: RawCall[]; usage?: { neurons?: number; prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } } | null;
function readReply(value: unknown, place: string, price?: (typeof NOAH_MODELS)[number]): Reply {
  const reply = value as Raw, message = reply?.choices?.[0]?.message, used = reply?.usage;
  const calls = (message?.tool_calls ?? reply?.tool_calls ?? []).flatMap((call, index): ToolCall[] => {
    const made: { name?: string; arguments?: unknown } = call.function ?? call, name = made.name;
    return name ? [{ id: call.id || "call_" + index, name, arguments: typeof made.arguments === "string" ? made.arguments || "{}" : JSON.stringify(made.arguments ?? {}) }] : [];
  });
  const content = clean(String(message?.content ?? (typeof reply?.response === "string" ? reply.response : "") ?? ""));
  if (!content && !calls.length) throw new Error(reply?.choices?.[0]?.finish_reason === "length" ? "EMPTY_LENGTH" : "EMPTY_REPLY");
  const cached = Number(used?.prompt_tokens_details?.cached_tokens ?? 0);
  const neurons = Number(used?.neurons ?? (price ? ((Number(used?.prompt_tokens ?? 0) - cached) * price.input + cached * price.cached + Number(used?.completion_tokens ?? 0) * price.output) / 1e6 : 0));
  return { content, calls, neurons: Number.isFinite(neurons) ? neurons : 0, place };
}
async function compatible(place: string, url: string, key: string | null, body: Record<string, unknown>, timeout: number) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(key ? { Authorization: "Bearer " + key } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw Object.assign(new Error("HTTP_" + response.status), { status: response.status, after: Number(response.headers.get("Retry-After")) || 0 }); }
  return readReply(await response.json(), place);
}

/** Characters for one token, on the careful side: tool descriptions are JSON, which is dense. */
const tokens = (messages: ChatMessage[], tools: ToolSpec[]) => Math.ceil((JSON.stringify(messages).length + (tools.length ? JSON.stringify(tools).length : 0)) / 3.6);
/**
 * Makes a conversation fit into a small place: first the oldest talk goes, then long results are cut.
 * The instructions, the question and what was looked up for it always stay. Null when it cannot fit.
 */
export function fit(messages: ChatMessage[], tools: ToolSpec[], budget: number): ChatMessage[] | null {
  if (tokens(messages, tools) <= budget) return messages;
  const list = messages.map((message) => ({ ...message })), over = () => tokens(list, tools) > budget;
  const question = () => list.reduce((last, message, index) => (message.role === "user" && !message.name ? index : last), 0);
  while (over() && question() > 1) list.splice(1, 1);
  for (const most of [6000, 3000, 1500, 700]) {
    if (!over()) break;
    for (const message of list) if (message.role === "tool" && message.content.length > most) message.content = message.content.slice(0, most - 16) + "… (shortened)";
  }
  return over() ? null : list;
}

/** A tool in few words: what it does in one sentence, and its fields without their explanations. */
function brief(tool: ToolSpec): ToolSpec {
  const plainer = (value: unknown, depth = 0): unknown => (Array.isArray(value) ? value : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([key, entry]) => !(key === "description" && typeof entry === "string" && depth > 1 && entry.length > 60)).map(([key, entry]) => [key, plainer(entry, depth + 1)])) : value);
  const said = tool.function.description, end = said.search(/[.:] [A-Z]/);
  return { type: "function", function: { name: tool.function.name, description: end > 20 ? said.slice(0, end + 1) : said.slice(0, 200), parameters: plainer(tool.function.parameters) as Record<string, unknown> } };
}
/**
 * Makes a request fit into a small place. The last exchange stays, because "it" and "this" mean something in it. The tools come
 * sorted by how near they are to the question, so the far ones go first: open_tools brings them back when they are needed.
 */
export function shape(messages: ChatMessage[], tools: ToolSpec[], budget: number): { messages: ChatMessage[]; tools: ToolSpec[] } | null {
  if (tokens(messages, tools) <= budget) return { messages, tools };
  let list = messages, set = tools;
  const question = () => list.reduce((last, message, index) => (message.role === "user" && !message.name ? index : last), 0);
  while (tokens(list, set) > budget && question() > 5) list = [list[0]!, ...list.slice(2)];
  if (tokens(list, set) > budget) set = set.map(brief);
  while (tokens(list, set) > budget && set.length > 8) set = set.slice(0, -1);
  const rest = fit(list, set, budget);
  return rest && { messages: rest, tools: set };
}

const sizes: Record<Effort, number> = { low: 1100, medium: 2600, high: 5200 };
/** Cloudflare refuses a whole request when one message has no words (null). A tool's name helps models that ask for it. */
const plain = (messages: ChatMessage[], names: boolean) => messages.map(({ name, ...message }) => ({ ...message, content: message.content ?? "", ...(names && message.role === "tool" && name ? { name } : {}) }));
function places(env: Bindings, settings: NoahSettings): Place[] {
  const own = settings.model, groq = env.GROQ_API_KEY?.trim(), list: Place[] = [];
  if (own) list.push({ id: "own", purse: "own", room: 60_000, ask: (work) => compatible("own", own.url.replace(/\/+$/, "").replace(/\/v1$/, "") + "/v1/chat/completions", own.key, { model: own.name, messages: plain(work.messages, true), temperature: 0.3, max_tokens: work.most, ...(work.tools.length ? { tools: work.tools } : {}) }, Math.min(work.timeout, 25_000)) });
  if (env.AI) for (const model of NOAH_MODELS) list.push({ id: model.id, purse: "cloudflare", room: 100_000, ask: async (work) => readReply(await env.AI!.run(model.id, {
    messages: plain(work.messages, model.id.includes("google")), temperature: 0.3, max_tokens: work.most, ...(work.tools.length ? { tools: work.tools } : {}),
    ...(model.id.includes("openai") ? { reasoning_effort: work.effort } : { chat_template_kwargs: { enable_thinking: work.effort !== "low" } }),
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

/** A private server comes first when one is connected, then Cloudflare, then Groq. */
export async function think(env: Bindings, settings: NoahSettings, messages: ChatMessage[], tools: ToolSpec[], timeout = 28_000, effort: Effort = "medium", session = "noah"): Promise<Reply> {
  const deadline = Date.now() + timeout, all = places(env, settings);
  for (const place of all) {
    if (until(place) > Date.now()) continue;
    // A small place needs room for the thinking and the answer too.
    const fitted = shape(messages, tools, place.room - (place.room < 20_000 ? 1_900 : 700)) ?? shape(messages, tools, place.room - 700);
    if (!fitted) { console.warn(JSON.stringify({ level: "warn", event: "noah.too_long", place: place.id, tokens: tokens(messages, tools), tools: tools.length })); continue; }
    const { messages: list, tools: hand } = fitted;
    // Thinking that used up all its room is tried once more without it.
    for (const depth of effort === "low" ? (["low"] as const) : ([effort, "low"] as const)) {
      const left = deadline - Date.now();
      if (left < 1500) break;
      const from = Date.now(), most = Math.min(sizes[depth], place.room - tokens(list, hand));
      try {
        const reply = await place.ask({ messages: list, tools: hand, most, effort: depth, timeout: Math.max(1500, Math.min(left, 45_000)), session });
        console.info(JSON.stringify({ level: "info", event: "noah.thought", place: place.id, effort: depth, ms: Date.now() - from, neurons: Math.round(reply.neurons), calls: reply.calls.length, shortened: list !== messages, tools: hand.length }));
        return reply;
      } catch (error) {
        const reason = error instanceof Error ? error.message : "unknown";
        console.warn(JSON.stringify({ level: "warn", event: "noah.model_unavailable", place: place.id, reason: reason.slice(0, 160) }));
        rest(place, error);
        if (reason !== "EMPTY_LENGTH") break;
      }
    }
  }
  const free = all.map(until).filter((time) => time > Date.now());
  throw new NoThought(free.length === all.length && free.length ? Math.max(500, Math.min(...free) - Date.now()) : 4_000, allowanceGone());
}
