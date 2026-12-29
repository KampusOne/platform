import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "../lib/database";
import { setting } from "../lib/platform-settings";
import { sha256 } from "../lib/security";
import { direct } from "./voice-direction";

/**
 * The expressive voice. It speaks clear English with a natural Nigerian accent,
 * in one breath for a whole passage. The audio stays in base64 from the provider
 * to the phone, because decoding a megabyte would use up the request's CPU time.
 */
const MODEL = "gemini-3.8-flash-tts", RATE = 24_000;
const speakers = {
  alba: { voice: "Sulafat", style: "A warm young Nigerian woman who lectures at a university in Benin City. Natural Nigerian English accent, relaxed and lively, talking to one student she likes. Real pauses and emphasis, never like a newsreader or a machine." },
  marius: { voice: "Achird", style: "A friendly Nigerian man in his late twenties, a brilliant course mate from Lagos. Natural Nigerian English accent, curious and encouraging. Conversational pace with real pauses, never like a newsreader or a machine." },
} as const;
export type VoiceName = keyof typeof speakers;
export type Spoken = { audio: string; type: "audio/mpeg" | "audio/wav" };

/** A 60-byte WAV header: 60 divides by 3, so its base64 joins the audio's base64 exactly. */
export function wavHeader(bytes: number, rate = RATE) {
  const head = new Uint8Array(60), view = new DataView(head.buffer);
  const word = (at: number, value: string) => { for (let index = 0; index < 4; index++) head[at + index] = value.charCodeAt(index); };
  word(0, "RIFF"); view.setUint32(4, 52 + bytes, true); word(8, "WAVE");
  word(12, "fmt "); view.setUint32(16, 20, true); view.setUint16(20, 7, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true); view.setUint16(36, 2, true); view.setUint16(38, 0, true);
  word(40, "fact"); view.setUint32(44, 4, true); view.setUint32(48, bytes, true);
  word(52, "data"); view.setUint32(56, bytes, true);
  return btoa(String.fromCharCode(...head));
}

/** Google says why it refuses: a blocked key, a service that is off, or an empty allowance. A key never gets into these words. */
export async function googleReason(response: Response, key: string) {
  const fault = ((await response.json().catch(() => null)) as { error?: { status?: string; message?: string; details?: { reason?: string }[] } } | null)?.error;
  return [fault?.details?.find((entry) => entry.reason)?.reason ?? fault?.status, fault?.message?.replaceAll(key, "[key]").replace(/AIza[\w-]+|\bkey[=:]\s*\S+/gi, "[key]").replace(/\s+/g, " ").slice(0, 240).replace(/(?<=[.!?]) [^.!?]*$/, "")].filter(Boolean).join(": ");
}
export class VoiceRefused extends Error {
  constructor(readonly status: number, readonly reason: string) { super("Google refused the expressive voice (" + status + ")" + (reason ? ". " + reason : "")); }
}
const FAULT = "service-state/natural-voice.json";
/** The last refusal, for the owner's page. A reading that worked clears it. */
export const voiceFault = (env: Bindings) => env.PRIVATE_BUCKET?.get(FAULT).then((file) => (file ? file.json<{ at?: string; reason?: string }>() : null)).then((saved) => (saved?.reason ? saved : null), () => null) ?? Promise.resolve(null);
export const noteFault = (env: Bindings, reason: string | null) => env.PRIVATE_BUCKET?.put(FAULT, JSON.stringify(reason ? { at: new Date().toISOString(), reason } : {})).then(() => undefined, () => undefined) ?? Promise.resolve();
/** Noah tells the owner once a week, because only he can pay Google or make a new key. */
export const reportFault = (env: Bindings, reason: string) => database(env).execute(sql`insert into app_private.noah_alerts(kind,title,body,path,dedupe_key)
  values('SYSTEM','Google refuses Kira’s natural voice',${reason.slice(0, 600) + "\nStudents hear the standard voice or the voice of their phone until this is fixed. What to do is on the Kira page, under Her voice."},'/admin/controls/kira',${"voice:" + Math.floor(Date.now() / 604_800_000)}) on conflict(dedupe_key) do nothing`).then(() => undefined, () => undefined);

export async function expressiveVoice(env: Bindings, text: string, voice: VoiceName, timeoutMs = 45_000): Promise<Spoken> {
  if (!env.GEMINI_API_KEY) throw new Error("Expressive voice is not set up");
  const { voice: voiceName, style: person } = speakers[voice], { text: words, style: feeling } = direct(text, voice), style = person + " " + feeling;
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent", {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(timeoutMs), headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: words, speech_metadata: { style } }] }], generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } }, responseFormat: { audio: { mimeType: "AUDIO_MULAW", sampleRate: RATE } } } }),
  });
  if (!response.ok) throw new VoiceRefused(response.status, await googleReason(response, env.GEMINI_API_KEY));
  const part = (await response.json<{ candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[] }>()).candidates?.[0]?.content?.parts?.find((entry) => entry.inlineData?.data)?.inlineData;
  const data = part?.data ?? "", kind = (part?.mimeType ?? "").toLowerCase();
  if (data.length < 4_000 || data.length > 6_000_000) throw new Error("Expressive voice sent no usable audio");
  if (kind.includes("wav")) return { audio: data, type: "audio/wav" };
  if (!/mulaw|pcmu|basic/.test(kind)) throw new Error("Expressive voice sent " + kind.slice(0, 40));
  const rate = Number(/rate=(\d+)/.exec(kind)?.[1]) || RATE, bytes = (data.length / 4) * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  return { audio: wavHeader(bytes, rate) + data, type: "audio/wav" };
}

// After a refusal the standard voice answers for ten minutes, so nobody waits for a service that is out.
let pausedUntil = 0;
export const expressivePaused = () => pausedUntil > Date.now();
export function pauseExpressive() { pausedUntil = Date.now() + 600_000; }

/** The same words in the same voice are only ever made once. */
export async function savedVoice(env: Bindings, text: string, voice: VoiceName) {
  const key = "voice/v4/" + await sha256(voice + "\n" + text.replace(/\s+/g, " ").trim());
  return {
    async read(): Promise<Spoken | undefined> {
      const found = await env.PRIVATE_BUCKET?.get(key).catch(() => null);
      return found ? { audio: await found.text(), type: found.customMetadata?.type === "audio/wav" ? "audio/wav" : "audio/mpeg" } : undefined;
    },
    async keep(spoken: Spoken) { await env.PRIVATE_BUCKET?.put(key, spoken.audio, { httpMetadata: { contentType: "text/plain" }, customMetadata: { type: spoken.type } }).catch(() => undefined); },
  };
}

/** Speech is the most expensive thing Kira does. This keeps it from using up the day's allowance for answers. */
export async function reserveVoice(env: Bindings, characters: number) {
  const { voiceCharacters } = await setting(env, "kira");
  if (!voiceCharacters) return true;
  return Boolean(firstRow(await database(env).execute(sql`insert into app_private.ai_daily_usage(scope,scope_key,day,used) values('GLOBAL','VOICE',(now() at time zone 'Africa/Lagos')::date,${characters})
    on conflict(scope,scope_key,day) do update set used=ai_daily_usage.used+excluded.used where ai_daily_usage.used+excluded.used<=${voiceCharacters} returning used`)));
}
