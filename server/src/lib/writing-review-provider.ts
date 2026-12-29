import { z } from "@kampusone/contracts";
import { jwtVerify } from "jose";
import type { Bindings } from "../types";
import { AppError } from "./errors";

export function writingProvider(env: Bindings) {
  const provider = env.WRITING_REVIEW_PROVIDER?.trim();
  const token = env.WRITING_REVIEW_API_KEY?.trim();
  const secret = env.WRITING_REVIEW_SIGNING_SECRET;
  if (env.WRITING_REVIEW_ENABLED !== "true" || !provider || provider.length > 70 ||
      !token || !secret || secret.length < 32 || secret === token || secret === env.JWT_SECRET) return null;
  try {
    const url = new URL(env.WRITING_REVIEW_URL ?? "");
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    return { url: url.toString(), provider, token, secret };
  } catch { return null; }
}

const verified = z.object({
  aiPercentage: z.number().finite().min(0).max(100),
  reference: z.string().trim().min(1).max(96),
  documentHash: z.string().length(64),
});

// Adapter contract: HTTPS bearer-authenticated POST. The provider returns a
// compact HS256 JWT signed with a separate shared secret, bound to this request,
// exact manuscript digest, provider and audience. Never infer a missing score.
export async function requestWritingEstimate(
  config: NonNullable<ReturnType<typeof writingProvider>>,
  id: string, documentHash: string, text: string,
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 35_000);
  try {
    const response = await fetch(config.url, {
      method: "POST", redirect: "manual", signal: controller.signal,
      headers: { Authorization: "Bearer " + config.token, "Content-Type": "application/json", "Idempotency-Key": id },
      body: JSON.stringify({ requestId: id, documentHash, text }),
    });
    if (!response.ok || !response.body) throw new Error();
    const reader = response.body.getReader();
    let token = "";
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (token.length + chunk.value.length > 8192) { await reader.cancel(); throw new Error(); }
      token += new TextDecoder().decode(chunk.value);
    }
    const { payload } = await jwtVerify(token.trim(), new TextEncoder().encode(config.secret), {
      algorithms: ["HS256"], audience: "kampusone-writing-review", issuer: config.provider, subject: id,
      requiredClaims: ["exp", "iat"], maxTokenAge: "10m",
    });
    const result = verified.parse(payload);
    if (result.documentHash !== documentHash) throw new Error();
    return { provider: config.provider, reference: result.reference, aiPercentage: result.aiPercentage };
  } catch {
    throw new AppError(503, "PROVIDER_UNAVAILABLE", "The provider could not verify this report. Your review credit is still available.");
  } finally { clearTimeout(timeout); }
}
