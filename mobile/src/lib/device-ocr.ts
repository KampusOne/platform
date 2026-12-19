import { NativeModules, Platform } from "react-native";
import { getDeviceCacheRevision, onDeviceCacheReset } from "./device-cache";

type Reader = {
  read(token: string, image: string): Promise<unknown>;
  cancel(token: string): void;
};

function getReader(): Reader | null {
  const reader = Platform.OS === "android" && NativeModules.KampusOcr;
  return typeof reader?.read === "function" && typeof reader.cancel === "function" ? reader : null;
}

export const deviceOcrAvailable = () => Boolean(getReader());

function imageSource(input: string) {
  if (!input || input.length > 11_184_850) return null;
  if (/^(?:file|content):\/\//.test(input)) return input.length <= 8192 ? input : null;
  const data = input.replace(/^data:image\/(?:jpeg|jpg|png|webp);base64,/i, "");
  if (!data || data.length > 11_184_812 || /[^A-Za-z0-9+/=]/.test(data)) return null;
  return data;
}

function cancelled() {
  const error = new Error("Reading stopped.");
  error.name = "AbortError";
  return error;
}

let sequence = 0;

/** Never uploads input. Unsupported builds and unreadable images return null. */
export async function readDeviceText(input: string, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) throw cancelled();
  const reader = getReader();
  if (!reader) return null;
  const source = imageSource(input);
  if (!source) return null;
  const revision = getDeviceCacheRevision();
  const token = Date.now() + "-" + ++sequence;
  return new Promise((resolve, reject) => {
    let settled = false;
    const stop = () => {
      try { reader.cancel(token); } catch { /* Native context was disposed. */ }
    };
    const finish = (value: unknown, abort = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      signal?.removeEventListener("abort", cancel);
      if (abort || signal?.aborted || revision !== getDeviceCacheRevision()) {
        stop();
        reject(cancelled());
        return;
      }
      resolve(typeof value === "string" && value.length <= 45_000 ? value.trim() || null : null);
    };
    const cancel = () => finish(null, true);
    const unsubscribe = onDeviceCacheReset(cancel);
    const timer = setTimeout(() => { stop(); finish(null); }, 21_000);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      void reader.read(token, source).then(value => finish(value), () => finish(null));
    } catch { finish(null); }
  });
}
