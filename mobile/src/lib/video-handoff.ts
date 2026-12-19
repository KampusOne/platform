import type { SocialFeedPost } from "./feed-social";
import { getDeviceCacheRevision, onDeviceCacheReset } from "./device-cache";

// A tap can present the already-visible card immediately. Keep the body and
// author out of route parameters. The viewer still rechecks the post on open.
let current: { post: SocialFeedPost; revision: number; expires: number } | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
function clear() {
  current = undefined;
  clearTimeout(timer);
}
onDeviceCacheReset(clear);

export function stageVideoPost(post: SocialFeedPost) {
  clear();
  current = { post, revision: getDeviceCacheRevision(), expires: Date.now() + 5_000 };
  timer = setTimeout(clear, 5_000);
}

export function stagedVideoPost(id: string) {
  if (!current || id !== current.post.id || current.revision !== getDeviceCacheRevision() || current.expires <= Date.now()) {
    return undefined;
  }
  return current.post;
}
