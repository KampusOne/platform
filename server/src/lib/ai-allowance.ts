import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "./database";

/**
 * A free Cloudflare account may use 10,000 neurons. The price page calls that a day and names midnight UTC. The account's own
 * log says something else: on 29 December requests were refused with 7,962 neurons since midnight and 10,474 in the last
 * 24 hours, and on 30 December at 5:40 UTC with none since midnight. So the last 24 hours count. Every use is written down by the
 * hour, and from that comes the time when there is room again.
 */
export const FREE_NEURONS = 10_000;
const HOUR = 3_600_000, DAY = 24 * HOUR, /** One long answer costs a few hundred, so "room" means a little more than nothing. */ ROOM = 600;
/** Neurons for a million tokens, question and answer. */
const prices: [RegExp, number, number][] = [
  [/gemma-4-26b/, 9_091, 27_273], [/gpt-oss-120b/, 31_818, 68_182], [/gpt-oss-20b/, 18_182, 27_273], [/llama-3\.3-70b|llama-3\.1-70b/, 26_668, 204_805], [/llama-3\.1-8b/, 4_119, 34_868], [/qwen3\.8-27b/, 40_909, 290_909],
];
type Used = { neurons?: unknown; prompt_tokens?: unknown; completion_tokens?: unknown };
/** What one use costs. The answer says it for most models. A voice is counted by its letters and a live answer is estimated. */
export function neuronsOf(model: string, input: unknown, result: unknown): number {
  const asked = (input ?? {}) as { text?: unknown; audio?: unknown };
  if (/aura-\d/.test(model)) return String(asked.text ?? "").length * (/aura-1/.test(model) ? 1.364 : 2.727);
  // Whisper costs 47 for a minute of speech, which is about 330 KB of base64 in the quality phones send.
  if (/whisper/.test(model)) return typeof asked.audio === "string" ? (asked.audio.length / 330_000) * 47 : 5;
  // A picture of 1024 by 1024 points in four steps.
  if (/flux-1-schnell/.test(model)) return 58;
  const used = result && typeof result === "object" && !(result instanceof ReadableStream) ? (result as { usage?: Used }).usage : undefined;
  if (typeof used?.neurons === "number" && Number.isFinite(used.neurons)) return used.neurons;
  const price = prices.find(([name]) => name.test(model));
  if (!price) return 0;
  const words = JSON.stringify(input, (key, value: unknown) => (typeof value === "string" && value.length > 4000 && /^data:|^[A-Za-z0-9+/=]+$/.test(value.slice(0, 200)) ? "picture".repeat(400) : key === "signal" ? undefined : value)) ?? "";
  const asks = typeof used?.prompt_tokens === "number" ? used.prompt_tokens : words.length / 3.8, says = typeof used?.completion_tokens === "number" ? used.completion_tokens : 600;
  return (asks * price[1] + says * price[2]) / 1e6;
}
const note = (env: Bindings, spent: number) => database(env).execute(sql`insert into app_private.ai_daily_usage(scope,scope_key,day,used) values('GLOBAL','NEURONS '||to_char(now() at time zone 'UTC','HH24'),(now() at time zone 'UTC')::date,${spent}) on conflict(scope,scope_key,day) do update set used=ai_daily_usage.used+excluded.used`);

/** The same environment, with a model binding that writes down what each use costs. It never delays or breaks an answer. */
export function countedAI(env: Bindings, later: (work: Promise<unknown>) => void): Bindings {
  const real = env.AI;
  if (!real || env.WORKERS_PAID === "true") return env;
  return { ...env, AI: { ...(typeof real.toMarkdown === "function" ? { toMarkdown: (files: { name: string; blob: Blob }[]) => real.toMarkdown!(files) } : {}), run: async (model, input, options) => {
    const result = await real.run(model, input, options);
    try { const spent = Math.round(neuronsOf(model, input, result)); if (spent > 0) later(note(env, spent).catch(() => undefined)); } catch { /* A count is never worth an answer. */ }
    return result;
  } } };
}

export type Allowance = { used: number; limit: number; /** When there is room again. Null while there is room, or when the count does not explain a refusal. */ back: string | null };
/** Hours that have not fully left the last 24 are still counted, so the time it names is on the careful side. */
export function rolling(hours: { at: number; used: number }[], now: number): Allowance {
  const inside = (time: number) => hours.reduce((sum, hour) => sum + (hour.at <= time && hour.at + HOUR > time - DAY ? hour.used : 0), 0);
  const used = inside(now);
  let back: string | null = null;
  if (used > FREE_NEURONS - ROOM) for (let time = Math.floor(now / HOUR) * HOUR + HOUR; time <= now + DAY + 2 * HOUR; time += HOUR) if (inside(time) <= FREE_NEURONS - ROOM) { back = new Date(time).toISOString(); break; }
  return { used, limit: FREE_NEURONS, back };
}
export async function allowance(env: Bindings, now = Date.now()): Promise<Allowance> {
  const rows = (await database(env).execute<{ at: string; used: number }>(sql`select to_char(day+make_interval(hours=>right(scope_key,2)::int),'YYYY-MM-DD"T"HH24:MI:SS"Z"') at,used from app_private.ai_daily_usage where scope='GLOBAL' and scope_key like 'NEURONS __' and day>=(now() at time zone 'UTC')::date-2`)).rows;
  return rolling(rows.map((row) => ({ at: Date.parse(row.at), used: Number(row.used) })), now);
}
/** "12 PM" today, "1:00 AM tomorrow". Made for a sentence that begins with "until about". */
export async function roomAgain(env: Bindings): Promise<{ at: Date | null; words: string | null }> {
  const { back } = await allowance(env).catch(() => ({ back: null }));
  if (!back) return { at: null, words: null };
  const at = new Date(back), day = (time: number) => new Date(time + HOUR).toISOString().slice(0, 10);
  return { at, words: at.toLocaleTimeString("en-US", { timeZone: "Africa/Lagos", hour: "numeric", hour12: true }).replace(/\u202f/g, " ") + (day(at.getTime()) === day(Date.now()) ? "" : " tomorrow") };
}
