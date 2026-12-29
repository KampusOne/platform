import type { Bindings } from "../types";

export type IceServer = { urls: string[]; username?: string; credential?: string };
/** Enough for two phones on open networks. They find their own public address and speak directly. */
const open: IceServer = { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] };
let saved: { servers: IceServer[]; until: number } | null = null;

/** The key's number and its secret, kept together in one value because the Worker has few places left. */
function relayKey(env: Bindings) {
  const value = env.TURN_RELAY ?? "", at = value.indexOf(":"), id = value.slice(0, at), secret = value.slice(at + 1).trim();
  return /^[0-9a-f]{32}$/.test(id) && secret ? { id, secret } : null;
}
export const relayReady = (env: Bindings) => relayKey(env) !== null;

/**
 * Most Nigerian mobile networks hide phones behind a shared address, so about
 * one call in three needs a relay in the middle. The relay sees only encrypted
 * sound. Its password lasts three hours, longer than any call may.
 */
export async function iceServers(env: Bindings): Promise<IceServer[]> {
  const key = relayKey(env);
  if (!key) return [open];
  if (saved && saved.until > Date.now()) return saved.servers;
  try {
    const answer = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${key.id}/credentials/generate-ice-servers`, {
      method: "POST", headers: { Authorization: `Bearer ${key.secret}`, "Content-Type": "application/json" }, body: JSON.stringify({ ttl: 3 * 3600 }), signal: AbortSignal.timeout(3500),
    });
    if (!answer.ok) throw new Error("Relay answered " + answer.status);
    const { iceServers: list } = (await answer.json()) as { iceServers?: unknown };
    const servers = (Array.isArray(list) ? list : [list]).flatMap((item): IceServer[] => {
      const { urls, username, credential } = (item ?? {}) as { urls?: unknown; username?: unknown; credential?: unknown };
      // Browsers refuse port 53, and waiting for that refusal slows the start of a call.
      const usable = [urls].flat().filter((url): url is string => typeof url === "string" && /^(stun|turns?):/.test(url) && !/:53(\?|$)/.test(url));
      return usable.length ? [{ urls: usable, ...(typeof username === "string" && typeof credential === "string" ? { username, credential } : {}) }] : [];
    });
    if (!servers.some((server) => server.credential)) throw new Error("Relay sent no password");
    // One password serves the calls of a few minutes, so a busy evening does not ask for thousands.
    saved = { servers, until: Date.now() + 10 * 60_000 };
    return servers;
  } catch (error) {
    console.warn(JSON.stringify({ event: "voice.relay_unavailable", message: error instanceof Error ? error.message.slice(0, 120) : "unknown" }));
    return [open];
  }
}
