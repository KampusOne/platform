import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import { getDeviceCacheRevision, hasDeviceCacheSession, onDeviceCacheReset } from "./device-cache";
import { privateMediaUri, warmMediaUri } from "./private-media-cache";

type Kind = "image" | "audio" | "video";
const ids = new Map<string, string>();
onDeviceCacheReset(() => ids.clear());
function cacheable(url: string) {
  return Platform.OS !== "web" && hasDeviceCacheSession() && /^https:\/\//i.test(url) && !/\.m3u8(?:$|\?)/i.test(url);
}
export async function prefetchReplay(url: string, kind: Kind, expiresAt = Infinity) {
  if (expiresAt <= Date.now()) return "";
  if (!cacheable(url)) return url;
  const revision = getDeviceCacheRevision();
  const page = new URL(url);
  // The Story route reissues the grant for the same immutable object. Only
  // canonicalize that route when the caller has given an explicit expiry.
  if (Number.isFinite(expiresAt) && /^\/(?:api\/)?v1\/stories\/[a-f0-9-]{36}\/photo$/i.test(page.pathname)) {
    page.searchParams.delete("access");
  }
  const id = ids.get(url) ?? "replay:" + await digestStringAsync(CryptoDigestAlgorithm.SHA256, page.href);
  if (revision !== getDeviceCacheRevision()) return "";
  ids.set(url, id);
  if (ids.size > 240) ids.delete(ids.keys().next().value!);
  return privateMediaUri(id, { image: "jpg", audio: "m4a", video: "mp4" }[kind], async () => url, true, expiresAt);
}
export function useReplayUri(url: string, kind: Kind, enabled = true, expiresAt = Infinity): string {
  const [result, setResult] = useState<{ url: string; uri: string; epoch: number }>();
  const cache = enabled && cacheable(url);
  const epoch = getDeviceCacheRevision();
  useEffect(() => {
    if (!cache) return;
    let mounted = true;
    const show = (uri: string) => { if (mounted && epoch === getDeviceCacheRevision()) setResult({ url, uri, epoch }); };
    void prefetchReplay(url, kind, expiresAt).then(show, () => show(url));
    return () => { mounted = false; };
  }, [cache, url, kind, epoch, expiresAt]);
  if (expiresAt <= Date.now()) return "";
  if (!cache) return url;
  return result?.url === url && result.epoch === epoch ? result.uri : warmMediaUri(ids.get(url) ?? "");
}
