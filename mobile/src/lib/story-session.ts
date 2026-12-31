import { api } from "./api";
import { getDeviceCacheRevision, onDeviceCacheReset } from "./device-cache";
import { prefetchReplay } from "./media-replay";
import type { Story } from "@/src/components/direct-stories";

export type Viewer = { viewer_id: string; display_name: string; profile_image_url: string | null; liked: boolean };
export type Activity = { views: number; likes: number; people: Viewer[]; nextCursor?: string | null };
export type StoryTrack = { id: string; title: string; artist: string; url: string; startMs?: number; durationMs?: number; mood?: string; legacy?: boolean };
export type StoryDetail = {
  music?: StoryTrack | null;
  body: string;
  photoUrl: string | null;
  video?: boolean;
  expiresAt?: string;
  serverTime?: number;
  receivedAt?: number;
  palette?: "paper" | "apricot" | "mint" | "sky" | null;
  presentation?: import("./story-appearance").Presentation | null;
  replies?: boolean;
  soundtrack?: "dawn" | "walk" | "drift" | null;
  song?: StoryTrack | null;
};

export function expiresLocally(detail: StoryDetail, fallback: string) {
  const expires = Date.parse(detail.expiresAt || fallback);
  const clockOffset = detail.serverTime && detail.receivedAt ? detail.serverTime - detail.receivedAt : 0;
  return Number.isFinite(expires) ? expires - clockOffset : Date.now();
}

type Entry = { data: StoryDetail | Activity; until: number };
const cache = new Map<string, Entry>();
const pending = new Map<string, Promise<StoryDetail | Activity>>();
const warmed = new Map<string, number>();
onDeviceCacheReset(() => { cache.clear(); pending.clear(); warmed.clear(); });

export function peekStory<T extends StoryDetail | Activity>(path: string) {
  const record = cache.get(path);
  if (record && record.until > Date.now()) return record.data as T;
  cache.delete(path);
  return null;
}

export function loadStory<T extends StoryDetail | Activity>(path: string, refresh = false): Promise<T> {
  const hot = peekStory<T>(path);
  if (hot && !refresh) return Promise.resolve(hot);
  const request = pending.get(path);
  if (request) return request as Promise<T>;
  const revision = getDeviceCacheRevision();
  const read = api<T>(path, { cache: "no-store" }).then(data => {
    if (revision === getDeviceCacheRevision()) {
      if ("serverTime" in data) data.receivedAt = Date.now();
      const expires = "expiresAt" in data && data.expiresAt ? expiresLocally(data, data.expiresAt) : Infinity;
      cache.set(path, { data, until: Math.min(expires, Date.now() + 30_000) });
      if (cache.size > 50) cache.delete(cache.keys().next().value!);
    }
    return data;
  }).catch(error => {
    if (revision === getDeviceCacheRevision()) {
      cache.delete(path);
      warmed.delete(path);
    }
    throw error;
  }).finally(() => { if (pending.get(path) === read) pending.delete(path); });
  pending.set(path, read);
  return read;
}

// A list grant lasts two minutes. Leave a full minute for a video to play and
// room for network delay. Never persist the grant or guess a missing expiry.
export function prepareStory(story: Story, serverTime: number, receivedAt: number): Story {
  const expires = Date.parse(story.expires_at) - (serverTime - receivedAt);
  const previewUntil = Math.min(expires, receivedAt + 45_000);
  return { ...story, localExpiry: expires, previewUntil };
}

export function openingMedia(story: Story) {
  return story.photo && story.previewUrl && (story.previewUntil ?? 0) > Date.now()
    ? story.previewUrl : null;
}

// Prefer the exact warmed image URL so useReplayUri can resolve synchronously.
// Videos have not been downloaded. Use their newest available range grant.
export function firstStorySource(story: Story, detail: StoryDetail | null) {
  const preview = openingMedia(story);
  return story.duration_ms ? detail?.photoUrl ?? preview : preview ?? detail?.photoUrl ?? null;
}

export function storyReady(state: {
  shown: boolean; verified: boolean; detail: StoryDetail | null; expires: number;
  source: string | null; decodedUri: string; textLaidOut: boolean; error: string;
}) {
  const { shown, verified, detail, expires, source, decodedUri, textLaidOut, error } = state;
  if (!shown || !verified || !detail || error || !(expires > Date.now())) return false;
  return detail.photoUrl ? !!source && source === decodedUri : !!detail.body.trim() && textLaidOut;
}

export function openingStory(items?: readonly Story[]) {
  return items?.find(item => !item.seen) ?? items?.[0];
}

// These reads do not post views. Prepare only stills and activity lists.
// A signed still can begin immediately while the caption request is in flight.
export function warmStory(story: Story, mine: boolean) {
  const path = "/v1/stories/" + story.id;
  const revision = getDeviceCacheRevision();
  const now = Date.now();
  if ((story.localExpiry ?? Infinity) <= now || (warmed.get(path) ?? 0) > now) return;
  warmed.set(path, Math.min(story.localExpiry ?? Infinity, now + 30_000));
  if (warmed.size > 50) warmed.delete(warmed.keys().next().value!);
  if (mine) void loadStory<Activity>(path + "/viewers").catch(() => {});
  const preview = !story.duration_ms && openingMedia(story);
  if (preview) void prefetchReplay(preview, "image", story.localExpiry).catch(() => {});
  void loadStory<StoryDetail>(path).then(detail => {
    if (preview || !detail.photoUrl || detail.video || story.duration_ms || getDeviceCacheRevision() !== revision) return;
    const expires = expiresLocally(detail, story.expires_at);
    if (expires > Date.now()) return prefetchReplay(detail.photoUrl, "image", expires);
  }).catch(() => {});
}

/** The original service accepts only plain DMs. It never returned palette or
 * reply capabilities. Do not copy the private caption or a signed URL into
 * those messages. Newer services check the reference at insertion and read. */
export function storyReplyPayload(detail: StoryDetail, storyId: string, intent: {id:string;body:string}) {
  if (detail.replies || Object.prototype.hasOwnProperty.call(detail, "palette")) {
    return {...intent, storyId};
  }
  return {id:intent.id,body:"Story reply · " + intent.body};
}
