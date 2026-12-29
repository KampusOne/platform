import type { AIEnvironment, AIMedia, AIMessage } from "./ai-provider";

export type InferencePath = "ocr" | "speech" | "chat" | "lesson";

export type InferenceSettings = {
  KIRA_INFERENCE_URL?: string;
  KIRA_INFERENCE_SECRET?: string;
  KIRA_PADDLE_ENABLED?: string;
  KIRA_POCKET_ENABLED?: string;
  KIRA_OLLAMA_ENABLED?: string;
  /** Comma-separated, reviewed task names: explanation, practice, pidgin. */
  KIRA_OLLAMA_TASKS?: string;
  KIRA_LESSON_JOBS?: string;
};

export function inferenceEndpoint(env: AIEnvironment, path: InferencePath) {
  if (env.AI_ASSISTANT_ENABLED !== "true" || !env.KIRA_INFERENCE_URL ||
      !env.KIRA_INFERENCE_SECRET || env.KIRA_INFERENCE_SECRET.length < 32 ||
      (path === "ocr" ? env.KIRA_PADDLE_ENABLED : path === "chat" ? env.KIRA_OLLAMA_ENABLED : env.KIRA_POCKET_ENABLED) !== "true") return;
  try {
    const url = new URL(env.KIRA_INFERENCE_URL);
    if (url.protocol === "https:" && !url.username && !url.password)
      return new URL("/v1/" + path, url.origin).href;
  } catch { /* Disabled until configured. */ }
}

export async function inferenceRequest(env: AIEnvironment, path: InferencePath, data: object, timeout: number, fetcher:typeof fetch = fetch) {
  const endpoint = inferenceEndpoint(env, path);
  if (!endpoint || timeout < 500) throw new Error("Inference unavailable");
  const response = await fetcher(endpoint, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(timeout),
    headers: { Authorization: "Bearer " + env.KIRA_INFERENCE_SECRET, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error("Inference failed");
  return response;
}

// Called within the existing quota and idempotency reservation. Do not log
// text, credentials, images or service URLs if a local model is unavailable.
export async function paddleText(env: AIEnvironment, media: AIMedia, deadline: number, classHeaders = false) {
  if (!inferenceEndpoint(env, "ocr") || !/^image\/(jpeg|png|webp)$/.test(media.mimeType) ||
      media.data.length > 11_185_000 || deadline - Date.now() < 2500) return;
  try {
    const response = await inferenceRequest(env, "ocr", classHeaders ? { ...media, classHeaders: true } : media, Math.min(deadline - Date.now() - 1500, 12000));
    const result = await response.json<{ text?: unknown }>();
    if (typeof result.text === "string" && result.text.length <= 45000 && result.text.trim())
      return result.text.trim();
  } catch { /* Keep the previous reader available. */ }
  console.warn(JSON.stringify({ event: "kira.paddle.fallback" }));
}

/** A private model may only answer generic study questions that contain nothing personal. */
export function allowedOllamaTask(env: InferenceSettings, prompt: string) {
  if (env.KIRA_OLLAMA_ENABLED !== "true" || prompt.length > 600 ||
      /[@:/.]\S+[./@]|https?:|@|\d{6}|\b(?:mine|my|our|your|account|profile|result|customer|student id|phone|file|password|secret|address|medical|identity|document|notes|KampusOne|campus)\b/i.test(prompt)) return false;
  const task = /\b(?:similar|practice|exercise|test me|quiz)\b/i.test(prompt) ? "practice"
    : /\b(?:wetin|abeg|dey|una|biko)\b/i.test(prompt) ? "pidgin"
    : /^(?:please )?(?:explain|what is|what does|how does|teach me)\b/i.test(prompt.trim()) ? "explanation" : undefined;
  return !!task && !!env.KIRA_OLLAMA_TASKS?.split(",").map(name => name.trim()).includes(task);
}

// Three failures in a row pause the private model for a minute per isolate.
const circuits = new WeakMap<typeof fetch, { endpoint: string | undefined; failures: number; blockedUntil: number }>();

// Called only inside an authenticated, metered generation. The application
// prepares actions itself. Never allow a model to supply a URL or a tool call.
export async function localChat(env: AIEnvironment, messages: AIMessage[], deadline:number, fetcher:typeof fetch) {
  if (!inferenceEndpoint(env,"chat") || messages.length>26 || messages.some(m =>
    m.role==="tool" || m.tool_calls || typeof m.content!=="string" || m.content.length>32000)) return;
  const endpoint = inferenceEndpoint(env,"chat"), circuit = circuits.get(fetcher);
  if (circuit?.endpoint===endpoint && circuit!.blockedUntil>Date.now()) return;
  const payload = {messages:messages.map(({role,content})=>({role,content}))};
  if (new TextEncoder().encode(JSON.stringify(payload)).length>48000) return;
  const budget = Math.min(17000,Math.floor((deadline-Date.now())*.45));
  if (budget<1200) return;
  try {
    const response=await inferenceRequest(env,"chat",payload,budget,fetcher);
    const {text}=await response.json<{text?:unknown}>();
    if (typeof text==="string" && text.length<=24000 && text.trim() && !/<(?:think|tool_call)>/i.test(text)) {
      circuits.delete(fetcher);
      return text.trim();
    }
  } catch { /* Reuse the remaining deadline with the configured provider. */ }
  const failures = circuit?.endpoint===endpoint ? circuit!.failures+1 : 1;
  circuits.set(fetcher,{endpoint,failures,blockedUntil:failures>=3?Date.now()+60000:0});
  console.warn(JSON.stringify({event:"kira.ollama.fallback",circuitOpen:failures>=3}));
}
