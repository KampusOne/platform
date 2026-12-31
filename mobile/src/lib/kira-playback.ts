import { NativeModules, Platform } from "react-native";
import { File, Directory, Paths } from "expo-file-system";
import * as Crypto from "expo-crypto";
import { api } from "./api";
import {
  getDeviceCacheRevision,
  mediaIndexKey,
  onDeviceCacheReset,
  readCache,
  writeCache,
} from "./device-cache";
import type { Segment, LessonPosition } from "./kira-audio";

let directory: Directory | undefined;
onDeviceCacheReset(() => {
  const folder = directory;
  directory = undefined;
  if (folder?.exists) folder.delete();
});

// Store only numeric progress under the current account. No scripts, source
// names, file URLs or generated IDs derived from private lesson text.
export function lessonBookmark(id?: string) {
  const revision = getDeviceCacheRevision(),
    owner = mediaIndexKey();
  const key = owner && id && /^[a-f0-9-]{36}$/i.test(id) ? owner + ".kira-position." + id : "";
  const active = () => key && revision === getDeviceCacheRevision() && owner === mediaIndexKey();
  return {
    read: async () => (active() ? readCache<LessonPosition>(key).catch(() => null) : null),
    save({ part, seconds, speed }: LessonPosition) {
      if (active()) void writeCache(key, { part, seconds, speed }, 90 * 86400_000).catch(() => {});
    },
  };
}

type Spoken = { audio: string; type?: string };
const speak = (segment: Segment, signal: AbortSignal) =>
  api<Spoken>("/v1/ai/narrate", { method: "POST", signal, timeoutMs: 80000, body: JSON.stringify({ ...segment, consent: true }) });
/** The expressive voice sends WAV, the standard one MP3. */
const isWave = (type?: string) => /wav/i.test(type ?? "");

export async function prepareSpeech(segment: Segment, remote: boolean, signal: AbortSignal, refresh = false) {
  const revision = getDeviceCacheRevision(),
    scope = mediaIndexKey();
  const check = () => {
    if (signal.aborted || !scope || revision !== getDeviceCacheRevision()) throw Error("Narration stopped.");
  };
  check();
  if (Platform.OS === "web") {
    if (!remote) throw Error("Studio voice is not available in this browser.");
    const result = await speak(segment, signal);
    check();
    return "data:" + (isWave(result.type) ? "audio/wav" : "audio/mpeg") + ";base64," + result.audio;
  }
  const hash = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    JSON.stringify([scope, remote || (segment.voice === "marius" ? "alternate-v1" : false), segment]),
  );
  check();
  const folder = (directory ??= new Directory(Paths.cache, "kira-narration"));
  if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
  const wave = new File(folder, hash + ".wav"), mp3 = new File(folder, hash + ".mp3");
  let file = remote ? mp3 : wave;
  const saved = (remote ? [mp3, wave] : [wave]).find((clip) => clip.exists && clip.size > 44);
  if (!refresh && saved) return saved.uri;
  const staged = new File(folder, Crypto.randomUUID() + ".tmp");
  try {
    if (remote) {
      const { audio, type } = await speak(segment, signal);
      check();
      if (isWave(type)) file = wave;
      staged.create();
      staged.write(audio, { encoding: "base64" });
    } else {
      const engine = NativeModules.KiraStudy;
      if (!engine?.narrate) throw Error("Audio playback requires an updated Android app or Studio voice.");
      const cancel = () => engine.cancelNarration();
      signal.addEventListener("abort", cancel, { once: true });
      try {
        const uri = engine.narratePart
          ? await engine.narratePart(segment.text, segment.voice === "marius")
          : await engine.narrate(segment.text);
        const native = new File(uri);
        if (signal.aborted || revision !== getDeviceCacheRevision()) {
          native.delete();
          check();
        }
        native.move(staged);
      } finally {
        signal.removeEventListener("abort", cancel);
      }
    }
    check();
    if (!staged.exists || staged.size <= 44) throw Error("The voice segment is empty.");
    if (file.exists) file.delete();
    staged.move(file);
    // Keep only recent, replayable private audio. The app cache may be cleared by Android.
    try {
      let bytes = file.size;
      const older = folder
        .list()
        .filter((v): v is File => v instanceof File && v.uri !== file.uri && !v.name.endsWith(".tmp"));
      for (const part of older.sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0))) {
        bytes += part.size;
        if (bytes > 64 * 1024 * 1024) part.delete();
      }
    } catch {
      /* The cache can be evicted at any time. */
    }
    return file.uri;
  } catch (error) {
    if (staged.exists && staged.uri !== file.uri) staged.delete();
    throw error;
  }
}

export function saveLessonAudio(audio:string){
  if(!mediaIndexKey())throw Error("Sign in to play your lesson.");
  if(Platform.OS==="web")return "data:audio/mpeg;base64,"+audio;
  const folder=(directory??=new Directory(Paths.cache,"kira-narration"));
  if(!folder.exists)folder.create({intermediates:true,idempotent:true});
  const file=new File(folder,Crypto.randomUUID()+".mp3");
  file.create();
  try {file.write(audio,{encoding:"base64"});return file.uri;}
  catch(error){if(file.exists)file.delete();throw error;}
}


export function releaseLessonAudio(uri: string) {
  if (!directory || Platform.OS === "web" || !uri.startsWith(directory.uri)) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch { /* The OS already evicted this disposable playback copy. */ }
}
