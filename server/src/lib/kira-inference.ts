import type { AIEnvironment, AIMedia } from "./ai-provider";

export type InferenceSettings = {
  KIRA_INFERENCE_URL?: string;
  KIRA_INFERENCE_SECRET?: string;
  KIRA_PADDLE_ENABLED?: string;
  KIRA_POCKET_ENABLED?: string;
};

export function inferenceEndpoint(env: AIEnvironment, path: "ocr" | "speech") {
  if (env.AI_ASSISTANT_ENABLED !== "true" || !env.KIRA_INFERENCE_URL ||
      !env.KIRA_INFERENCE_SECRET || env.KIRA_INFERENCE_SECRET.length < 32 ||
      (path === "ocr" ? env.KIRA_PADDLE_ENABLED : env.KIRA_POCKET_ENABLED) !== "true") return;
  try {
    const url = new URL(env.KIRA_INFERENCE_URL);
    if (url.protocol === "https:" && !url.username && !url.password)
      return new URL("/v1/" + path, url.origin).href;
  } catch { /* Disabled until configured. */ }
}

export async function inferenceRequest(env: AIEnvironment, path: "ocr" | "speech", data: object, timeout: number) {
  const endpoint = inferenceEndpoint(env, path);
  if (!endpoint || timeout < 500) throw new Error("Inference unavailable");
  const response = await fetch(endpoint, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(timeout),
    headers: { Authorization: "Bearer " + env.KIRA_INFERENCE_SECRET, "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  if (!response.ok) throw new Error("Inference failed");
  return response;
}

// Called within the existing quota and idempotency reservation. Do not log
// text, credentials, images or service URLs if a local model is unavailable.
export async function paddleText(env: AIEnvironment, media: AIMedia, deadline: number) {
  if (!inferenceEndpoint(env, "ocr") || !/^image\/(jpeg|png|webp)$/.test(media.mimeType) ||
      media.data.length > 11_185_000 || deadline - Date.now() < 2500) return;
  try {
    const response = await inferenceRequest(env, "ocr", media, Math.min(deadline - Date.now() - 1500, 12000));
    const result = await response.json<{ text?: unknown }>();
    if (typeof result.text === "string" && result.text.length <= 45000 && result.text.trim())
      return result.text.trim();
  } catch { /* Keep the previous reader available. */ }
  console.warn(JSON.stringify({ event: "kira.paddle.fallback" }));
}
