import { createContext, useContext, useState, useEffect } from "react";
import { useSignedMedia } from "@/src/lib/signed-media";
import { forgetPrivateMedia } from "@/src/lib/private-media-cache";
import { getDeviceCacheRevision, onDeviceCacheReset } from "@/src/lib/device-cache";
import { currentApiUrl } from "@/src/lib/api";

// Keep small previews in process memory only. Never write private files to a
// shared camera roll, disk cache or AsyncStorage. The signed source must still
// match the active account and URL before a cached preview can be displayed.
export const PreviewScope = createContext("");
type Entry = { group: string; uri: string; size: number };
const previews = new Map<string, Entry>();
let used = 0,
  epoch = 0,
  revision = -1;
const limit = 10 * 1024 * 1024;
function drop(key: string) {
  const entry = previews.get(key);
  if (entry) {
    previews.delete(key);
    used -= entry.size;
  }
}
const groupFiles = new Map<string, string>();
export function trackGroupFile(group: string, id: string) {
  if (!group || !id) return;
  groupFiles.set(id, group);
  if (groupFiles.size > 512) groupFiles.delete(groupFiles.keys().next().value!);
}
onDeviceCacheReset(() => {
  groupFiles.clear();
  previews.clear();
  used = 0;
  epoch++;
});
export function clearGroupPreviews(group: string) {
  for (const [id, owner] of groupFiles)
    if (owner === group) {
      forgetPrivateMedia(id);
      groupFiles.delete(id);
    }
  epoch++;
  let bytes = 0;
  for (const [key, entry] of previews)
    if (entry.group === group) {
      bytes += entry.size;
      drop(key);
    }
  return bytes;
}
export function useGroupPreview(id: string | undefined, isPublic: boolean) {
  const scope = useContext(PreviewScope);
  const url = useSignedMedia(id ? currentApiUrl() + "/v1/media/" + id : "", !isPublic);
  const generation = getDeviceCacheRevision();
  const key = generation + "|" + scope + "|" + url;
  const [image, set] = useState<{ key: string; uri: string }>();
  useEffect(() => {
    if (!url || !scope || !id) return;
    if (revision !== generation) {
      previews.clear();
      used = 0;
      epoch++;
      revision = generation;
    }
    const pendingEpoch = epoch;
    const cached = previews.get(key);
    if (cached) {
      set({ key, uri: cached.uri });
      return;
    }
    const abort = new AbortController();
    let reader: FileReader | undefined;
    void (async () => {
      const response = await fetch(url, { cache: "no-store", signal: abort.signal });
      if (!response.ok || Number(response.headers.get("content-length")) > 2 * 1024 * 1024) throw Error();
      const blob = await response.blob();
      if (abort.signal.aborted) return;
      if (!blob.size || blob.size > 2 * 1024 * 1024 || !/^image\/(jpeg|png|webp|gif)/i.test(blob.type))
        throw Error();
      reader = new FileReader();
      reader.onload = () => {
        if (abort.signal.aborted || typeof reader?.result !== "string") return;
        const uri = reader.result;
        // A clear action must also invalidate work begun before that action.
        if (pendingEpoch !== epoch || generation !== getDeviceCacheRevision()) {
          set({ key, uri });
          return;
        }
        drop(key);
        while (previews.size && used + blob.size > limit) drop(previews.keys().next().value!);
        previews.set(key, { uri, size: blob.size, group: scope });
        used += blob.size;
        set({ key, uri });
      };
      reader.onerror = () => {
        if (!abort.signal.aborted) set({ key, uri: url });
      };
      reader.readAsDataURL(blob);
    })().catch(() => {
      if (!abort.signal.aborted) set({ key, uri: url });
    });
    return () => {
      abort.abort();
      if (reader?.readyState === 1) reader.abort();
    };
  }, [key, url, scope, id, generation]);
  return image?.key === key ? image.uri : "";
}
