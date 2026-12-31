import AsyncStorage from "@react-native-async-storage/async-storage";
import { fresh, ratesURL, validateRates, type Rates } from "./conversions";

const KEY = "kampusone.public.usd-rates.v1";
let last: Rates | undefined;
let loading: Promise<Rates> | undefined;
let retryAfter = 0;

export async function savedRates() {
  if (last) return last;
  try {
    const cached = JSON.parse((await AsyncStorage.getItem(KEY)) || "null");
    const valid = validateRates(cached.body, cached.checked);
    if (!last) last = valid;
    return last;
  } catch {
    return undefined;
  }
}
export function updateRates() {
  if (last && fresh(last)) return Promise.resolve(last);
  if (loading) return loading;
  if (Date.now() < retryAfter) return Promise.reject(Error("Try again later."));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  loading = (async () => {
    try {
      // No amount, selected currencies, account identifiers, or tokens go to the provider.
      const response = await fetch(ratesURL, { signal: controller.signal, credentials: "omit" });
      if (response.status === 429) retryAfter = Date.now() + 20 * 60 * 1000;
      if (!response.ok) throw Error("Updates unavailable.");
      const body: unknown = await response.json();
      const checked = Date.now();
      const valid = validateRates(body, checked);
      if ((last && valid.published < last.published) || checked - valid.published > 7 * 86400000)
        throw Error("Older rates.");
      last = valid;
      void AsyncStorage.setItem(KEY, JSON.stringify({ body, checked })).catch(() => {});
      return valid;
    } finally {
      clearTimeout(timeout);
      loading = undefined;
    }
  })();
  return loading;
}
