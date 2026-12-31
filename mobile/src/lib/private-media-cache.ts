import { Platform } from "react-native";
import { randomUUID } from "expo-crypto";
import { getDeviceCacheRevision, hasDeviceCacheSession, onDeviceCacheReset, mediaIndexKey, readCache, writeCache } from "./device-cache";

type Entry = { uri: string; bytes: number; checked: number; expires: number };
const entries = new Map<string, Entry>();
const pending = new Map<string, Promise<string>>();
const byteLimit = 192 * 1024 * 1024;
const maxFiles = 160;
const reauthorizeAfter = 60_000;
const offlineLifetime = 7 * 86400_000;
type Index = { folder: string; files: [string, Entry][] };
let directory = "";
function checkpoint() {
  const key = mediaIndexKey?.();
  if (!directory || !key) return;
  const files = Array.from(entries).filter(([id]) => /^[a-f0-9-]{36}$|^replay:[a-f0-9]{64}$/i.test(id));
  void writeCache(key, { folder: directory, files }, offlineLifetime).catch(() => undefined);
}
let folder: Promise<string> | undefined;

// No signed URL, identity or file name is written to a persistent index.
async function remove(uri: string) {
  const fs = await import("expo-file-system/legacy");
  await fs.deleteAsync(uri, { idempotent: true });
}
export function forgetPrivateMedia(id: string) {
  const entry = entries.get(id);
  entries.delete(id);
  if (entry) checkpoint();
  if (entry) void remove(entry.uri).catch(() => undefined);
}
onDeviceCacheReset(() => {
  const prior = folder;
  folder = undefined;
  directory = "";
  entries.clear();
  pending.clear();
  if (prior) void prior.then(remove).catch(() => undefined);
});

function assertActive(revision: number) {
  if (revision !== getDeviceCacheRevision() || !hasDeviceCacheSession()) {
    throw new Error("This account changed. Open the conversation again.");
  }
}
async function newFolder(revision: number) {
  const fs = await import("expo-file-system/legacy");
  if (!fs.cacheDirectory) throw new Error("The private file cache is unavailable.");
  const root = fs.cacheDirectory + "k1-message-files/";
  const key = mediaIndexKey?.();
  const index = key ? await readCache<Index>(key).catch(() => null) : null;
  assertActive(revision);
  const safe = (value: string) => /^[a-f0-9-]{36}$/i.test(value);
  const resume = index && index.folder.startsWith(root) && index.folder.endsWith("/") &&
    safe(index.folder.slice(root.length, -1));
  const path = resume ? index.folder : root + randomUUID() + "/";
  await fs.makeDirectoryAsync(path, { intermediates: true });
  assertActive(revision);
  directory = path;
  const alive = new Set<string>();
  if (resume) {
    for (const [id, item] of index.files.slice(-maxFiles)) {
      const name = item.uri.slice(path.length);
      if (item.uri.startsWith(path) && /^[a-f0-9-]{36}(?:\.[a-z0-9]{1,8})?$/i.test(name)
          && item.expires > Date.now() && item.bytes > 0 && item.bytes <= byteLimit) {
        entries.set(id, item);
        alive.add(name);
      }
    }
  }
  // Only remove orphans seen before transfers start, never files in a newer session.
  if (fs.readDirectoryAsync) {
    const [folders, files] = await Promise.all([root, path].map(dir => fs.readDirectoryAsync(dir).catch(() => [])));
    assertActive(revision);
    for (const name of folders ?? []) if (safe(name) && root + name + "/" !== path) void remove(root + name + "/").catch(() => {});
    for (const name of files ?? []) if (!alive.has(name)) void remove(path + name).catch(() => {});
  }
  return path;
}
async function ensureFolder(revision: number) {
  if (!folder) {
    const creating = newFolder(revision);
    folder = creating;
    void creating.catch(() => { if (folder === creating) folder = undefined; });
  }
  return folder;
}
export function warmMediaUri(id: string) {
  const entry = entries.get(id);
  if (!entry || !hasDeviceCacheSession() || Date.now() >= entry.expires ||
      Date.now() - entry.checked >= reauthorizeAfter) return "";
  return entry.uri;
}
function promote(id: string, entry: Entry) {
  entries.delete(id);
  entries.set(id, entry);
  let size = 0;
  for (const value of entries.values()) size += value.bytes;
  for (const [key, old] of entries) {
    if (size <= byteLimit && entries.size <= maxFiles) break;
    if (key === id) break;
    size -= old.bytes;
    forgetPrivateMedia(key);
  }
}

async function resolve(
  id: string,
  extension: string,
  access: () => Promise<string>,
  streamFallback: boolean,
  expiresAt: number,
  streamOnMiss = false,
) {
  const revision = getDeviceCacheRevision();
  assertActive(revision);
  if (Platform.OS === "web") {
    const url = await access();
    assertActive(revision);
    return url;
  }
  let dir: string;
  try { dir = await ensureFolder(revision); }
  catch (error) {
    assertActive(revision);
    if (!streamFallback) throw error;
    const remote = await access();
    assertActive(revision);
    return remote;
  }
  assertActive(revision);
  if ((entries.get(id)?.expires ?? Infinity) <= Date.now()) forgetPrivateMedia(id);
  const previous = entries.get(id);
  const fs = await import("expo-file-system/legacy");
  assertActive(revision);
  let approved: string | undefined;
  if (previous) {
    const info = await fs.getInfoAsync(previous.uri).catch(() => null);
    assertActive(revision);
    if (info?.exists && !info.isDirectory && info.size === previous.bytes) {
      if (Date.now() - previous.checked >= reauthorizeAfter) {
        // Renew permission without downloading the attachment again.
        try {
          approved = await access();
        } catch (error) {
          assertActive(revision);
          const code = (error as { code?: string })?.code;
          if (streamFallback && (code === "NETWORK_UNAVAILABLE" || code === "REQUEST_TIMEOUT")
              && entries.get(id) === previous && previous.expires > Date.now()) {
            promote(id, previous);
            return previous.uri;
          }
          if (entries.get(id) === previous && code !== "NETWORK_UNAVAILABLE" && code !== "REQUEST_TIMEOUT") forgetPrivateMedia(id);
          throw error;
        }
        assertActive(revision);
        previous.checked = Date.now();
        previous.expires = Math.min(expiresAt, previous.checked + offlineLifetime);
        checkpoint();
      }
      if (entries.get(id) === previous) {
        promote(id, previous);
        return previous.uri;
      }
    } else if (entries.get(id) === previous) forgetPrivateMedia(id);
  }
  const url = approved ?? (await access());
  assertActive(revision);
  if (!url) throw new Error("This attachment is unavailable.");
  if (streamOnMiss) return url;
  const checked = Date.now();
  let path = "";
  try {
    const suffix = /^[a-z0-9]{1,8}$/i.test(extension) ? "." + extension : "";
    path = dir + randomUUID() + suffix;
    const result = await fs.downloadAsync(url, path);
    assertActive(revision);
    if (result.status !== 200) throw new Error("This attachment could not be downloaded.");
    const info = await fs.getInfoAsync(path);
    assertActive(revision);
    if (!info.exists || info.isDirectory || !info.size) throw new Error("This file is empty.");
    if (expiresAt <= Date.now()) throw new Error("This media has expired.");
    if (info.size <= byteLimit) {
      promote(id, { uri: path, bytes: info.size, checked, expires: Math.min(expiresAt, checked + offlineLifetime) });
      checkpoint();
    }
    else {
      // A large one-off export needs a short handoff window for the receiving app.
      const temp = path;
      setTimeout(() => void remove(temp).catch(() => undefined), 120_000);
    }
    return path;
  } catch (error) {
    if (path) void remove(path).catch(() => undefined);
    assertActive(revision);
    // Storage pressure should not stop a signed voice stream from playing.
    if (streamFallback && expiresAt > Date.now()) return url;
    throw error;
  }
}

/** Concurrent taps on a single attachment share the same authorized transfer. */
export function privateMediaUri(
  id: string,
  extension: string,
  access: () => Promise<string>,
  streamFallback = false,
  expiresAt = Infinity,
) {
  if (expiresAt <= Date.now()) return Promise.reject(new Error("This media has expired."));
  const running = pending.get(id);
  if (running) return running;
  const job = resolve(id, extension, access, streamFallback, expiresAt).finally(() => {
    if (pending.get(id) === job) pending.delete(id);
  });
  pending.set(id, job);
  return job;
}

/** Reuse authorized local bytes first. A cold large clip plays from a
 * short-lived byte-range grant without waiting for a full export. Keep
 * stream requests separate so Save never hands a remote URI to the gallery. */
export function privateVideoStream(id: string, access: () => Promise<string>) {
  const key = "stream:" + id;
  const running = pending.get(id) ?? pending.get(key);
  if (running) return running;
  const job = resolve(id, "", access, true, Infinity, true).finally(() => {
    if (pending.get(key) === job) pending.delete(key);
  });
  pending.set(key,job);
  return job;
}
