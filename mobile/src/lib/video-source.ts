export const FAST_VIDEO_BUFFER_OPTIONS = {
  minBufferForPlayback: 0.35,
  preferredForwardBufferDuration: 3,
  prioritizeTimeOverSizeThreshold: true,
};

export function cachedVideoSource(uri: string) {
  return { uri, useCaching: true };
}

export function visibleSlide(offset: number, step: number, count: number) {
  if (count < 2 || step <= 0 || !Number.isFinite(offset / step)) return 0;
  return Math.max(0, Math.min(count - 1, Math.round(offset / step)));
}

// Retain source order, including gaps occupied by photos, when paging clips.
export function videoIndexes(post: { media?: unknown[] | null }) {
  const result: number[] = [];
  if ((post.media?.length ?? 0) > 1) {
    post.media!.forEach((_, i) => { if (postVideoSource(post, i)) result.push(i); });
  }
  return result;
}

/** Both current media arrays and older feed rows can contain a video. */
export function postVideoSource(value: unknown, selectedIndex?:number): string {
  if (!value || typeof value !== 'object') return '';
  const post = value as Record<string, unknown>;
  const playableUrl = (url: unknown) => typeof url === 'string' && /^(https?:\/\/|\/(?:api\/)?v1\/media\/)/i.test(url.trim()) ? url.trim() : '';
  if (Array.isArray(post.media)) {
    const entries = selectedIndex === undefined ? post.media : [post.media[selectedIndex]];
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.type !== 'string' || !item.type.toLowerCase().startsWith('video/')) continue;
      const url = playableUrl(item.url);
      if (url) return url;
    }
  }
  if (selectedIndex !== undefined) return '';
  const type = typeof post.media_type === 'string' ? post.media_type.toLowerCase() : '';
  return type === 'video' || type.startsWith('video/') ? playableUrl(post.image_url) : '';
}

export function safeVideoRouteUrl(
  value: string | string[] | undefined,
): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.toString();
  } catch {
    return "";
  }
}

/** Keep portrait previews in a 4:5 window and panoramas no wider than 2:1.
 * This is presentation only. Source dimensions survive the full-screen handoff. */
export function postPreviewAspect(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.max(4 / 5, Math.min(2, value))
    : 1;
}

/** Size the editor only. The uploaded clip keeps its original geometry. */
export function composerClipFrame(width: number, aspect?: number) {
  const ratio = aspect && Number.isFinite(aspect) && aspect > 0 ? aspect : 9 / 16;
  const collapsedRatio = Math.max(1, postPreviewAspect(ratio));
  const full = Math.min(510, Math.max(width / 2.3, width / Math.max(9 / 16, ratio)));
  // A landscape clip also expands, even when it already fits without cropping.
  const compact = Math.min(330, width / collapsedRatio, full * 0.85);
  return { compact, full, collapsedRatio };
}

/** A video reel follows the authorized feed. Appending a new page must leave
 * the current item in place even if ranking changed in the meantime. */
export function appendVideoPage<T extends { id: string }>(current: T[], incoming: T[]) {
  const seen = new Set(current.map(post => post.id));
  const next = [...current];
  for (const post of incoming) {
    if (!post?.id || seen.has(post.id) || !postVideoSource(post)) continue;
    seen.add(post.id);
    next.push(post);
  }
  return next;
}
