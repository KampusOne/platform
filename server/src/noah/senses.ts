import { sql } from "drizzle-orm";
import { roomAgain } from "../lib/ai-allowance";
import { allowanceGone } from "./model";
import { restingPlaces } from "../lib/ai-take-over";
import { workersAIConfiguration } from "../lib/ai-workers";
import { database, firstRow } from "../lib/database";
import { setting } from "../lib/platform-settings";
import { voiceFault } from "../services/kira-voice";
import type { Bindings } from "../types";

/** What Kira's eyes and voice can do at this moment, asked and not guessed. */
export type Eyes = "works" | "empty" | "busy" | "down" | "off";
/** One word from the picture model. It costs nothing worth counting, and nothing at all when the allowance is gone. */
export async function askEyes(env: Bindings, timeout = 6000): Promise<Eyes> {
  const { model, configured } = workersAIConfiguration(env, "standard", true);
  if (!configured) return "off";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      env.AI!.run(model, { messages: [{ role: "user", content: "Say ok." }], max_tokens: 3, temperature: 0, stream: false, ...(model.startsWith("@cf/google/") ? { chat_template_kwargs: { enable_thinking: false } } : {}) }, { signal: AbortSignal.timeout(timeout) }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), timeout); }),
    ]);
    return "works";
  } catch (error) {
    const words = error instanceof Error ? error.message : "";
    return /\b(?:4006|3036)\b|daily free allocation|used up/i.test(words) ? "empty" : /\b3040\b|out of capacity|capacity/i.test(words) ? "busy" : "down";
  } finally { clearTimeout(timer); }
}
/** What Noah knows about his own thinking, so that he never has to guess why something was slow. */
export async function ownState(env: Bindings): Promise<string> {
  if (env.WORKERS_PAID === "true") return "The paid Cloudflare plan is on, so no allowance limits you.";
  const { words } = await roomAgain(env);
  return words || allowanceGone() ? `Right now the free AI allowance is used up${words ? " until about " + words : ""}. Until then the backup thinks for you, a few questions a minute, so a hard one can wait for its turn. The $5 Cloudflare plan ends this.` : "Right now the free AI allowance has room, so nothing slows you down.";
}
const unpaid = (reason: string) => /billing|free tier/i.test(reason);

export async function picturesNow(env: Bindings, eyes: Promise<Eyes> = askEyes(env)): Promise<string> {
  const [state, fault] = await Promise.all([eyes, voiceFault(env)]), rest = [...restingPlaces()].find(([place]) => /qwen/.test(place))?.[1] ?? 0, spare = Boolean(env.GROQ_API_KEY?.trim()) && rest < Date.now() + 120_000;
  const room = state === "empty" ? (await roomAgain(env)).words : null;
  const words = state === "works" ? "Yes. I just asked Kira's picture model and it answered, so photos, results and timetables are read."
    : state === "empty" ? spare ? `Yes, through the spare reader. The free allowance on Cloudflare is used up, so ${room ? "until about " + room : "for now"} the picture model on Groq reads photos, results and timetables, about one picture a minute.` : `Not ${room ? "before about " + room : "right now"}. The free allowance on Cloudflare is used up, and no other picture model is free.`
    : state === "busy" ? "Mostly. Kira's picture model is busy this minute" + (spare ? ", so the spare one on Groq helps out." : ". It usually comes back within a minute.")
    : spare ? "Only slowly. Kira's own picture model does not answer, so the spare one on Groq reads, about one picture a minute." : "No. Kira's picture model does not answer, and no other one is free.";
  return words + (fault?.reason ? ` Google's reader is off${unpaid(fault.reason) ? " because the project behind its key has no billing" : ""}.` : "");
}
/** The standard voice lives on the same daily allowance as the pictures. */
export async function voiceNow(env: Bindings, eyes: Promise<Eyes> = askEyes(env), asksNatural = false): Promise<string> {
  const [{ voice, voiceCharacters }, fault, state, spent] = await Promise.all([setting(env, "kira"), voiceFault(env), eyes, database(env).execute<{ used: number }>(sql`select used from app_private.ai_daily_usage where scope='GLOBAL' and scope_key='VOICE' and day=(now() at time zone 'Africa/Lagos')::date`)]);
  const natural = voice === "expressive" && Boolean(env.GEMINI_API_KEY), left = voiceCharacters ? Math.max(0, voiceCharacters - (firstRow(spent)?.used ?? 0)) : null;
  if (natural && !fault?.reason) return "Yes. Kira reads with the natural voice from Google.";
  const standard = state === "empty" ? `The free allowance on Cloudflare is used up, so phones and browsers read with their own voice ${await roomAgain(env).then(({ words }) => (words ? "until about " + words : "for now"))}.` : left === 0 ? "The standard voice has used its day, so phones and browsers read with their own voice until tomorrow." : `The standard voice reads${natural ? " instead" : ""}${left === null ? "" : `, with ${left.toLocaleString("en-NG")} characters left today`}. After that phones and browsers read with their own voice.`;
  return natural ? `Kira reads aloud, but not with the natural voice. Google refuses it${unpaid(fault!.reason!) ? " because the project behind the key has no billing" : ": " + fault!.reason!.replace(/^Google refused the expressive voice \(\d+\)[. ]*/, "").replace(/[.]$/, "")}. ${standard}` : (asksNatural ? "No. The natural voice is not switched on. " : "Yes. ") + standard;
}
