import type { Bindings } from "../types";
import { AppError } from "./errors";

const text = new TextEncoder();
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const decode = (value: string) => Uint8Array.from(atob(value), (character) => character.charCodeAt(0));

/** Each purpose has its own key, derived from a secret that never leaves the Worker. */
async function purposeKey(env: Bindings, purpose: string) {
  const root = env.KYC_ENCRYPTION_KEY || env.JWT_SECRET;
  if (!root) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Encrypted settings are not available here.");
  const base = await crypto.subtle.importKey("raw", text.encode(root), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: text.encode("kampusone:sealed:v1"), info: text.encode(purpose) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function seal(env: Bindings, purpose: string, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await purposeKey(env, purpose), text.encode(value)));
  return "v1." + encode(iv) + "." + encode(body);
}

export async function unseal(env: Bindings, purpose: string, sealed: string | null): Promise<string | null> {
  const [version, iv, body] = (sealed ?? "").split(".");
  if (version !== "v1" || !iv || !body) return null;
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(iv) }, await purposeKey(env, purpose), decode(body)));
  } catch {
    // The root secret changed since this was saved. It has to be entered again.
    return null;
  }
}
