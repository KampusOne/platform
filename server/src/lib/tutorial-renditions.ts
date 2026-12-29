import type { Bindings } from '../types';

/** Only verified, immutable, privately stored representations are selectable. */
export const tutorialQualities = [480, 720, 1080] as const;
export type TutorialQuality = typeof tutorialQualities[number];
type Source = { id: string; object_key: string };
type ObjectHead = {
  size: number;
  etag: string;
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
};
type Bucket = { head(key: string): Promise<ObjectHead | null> };
export function parseTutorialQuality(value: string | undefined): TutorialQuality | undefined {
  if (value === undefined) return undefined;
  return tutorialQualities.find(q => String(q) === value);
}
export async function renditionSourceVersion(sourceKey: string, etag: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([sourceKey, etag.replace(/^"|"$/g, '')]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
}
export function renditionKey(id: string, version: string, quality: TutorialQuality) {
  if (!/^[a-f0-9-]{36}$/i.test(id) || !/^[a-f0-9]{64}$/.test(version)) throw new Error('Invalid tutorial rendition key');
  return `tutorial-renditions/${id.toLowerCase()}/${version}/${quality}.mp4`;
}
export async function availableTutorialRenditions(bucket: Bucket | undefined, source: Source) {
  if (!bucket || source.object_key.startsWith('bunny:')) return [];
  // A replacement/deletion of the source cannot resurrect an older rendition.
  const original = await bucket.head(source.object_key);
  if (!original?.etag || original.size <= 0) return [];
  const version = await renditionSourceVersion(source.object_key, original.etag);
  const rows = await Promise.all(tutorialQualities.map(async quality => {
    const objectKey = renditionKey(source.id, version, quality);
    const actual = await bucket.head(objectKey);
    // The operator records real ffprobe output and version metadata. Missing,
    // mislabeled or non-video objects must not surface a fake quality button.
    const metadata = actual?.customMetadata;
    if (!actual || actual.size <= 0 || actual.httpMetadata?.contentType !== 'video/mp4'
      || metadata?.sourceVersion !== version || metadata?.sourceId !== source.id.toLowerCase()
      || metadata?.quality !== String(quality)) return null;
    const width = Number(metadata.width), height = Number(metadata.height);
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || Math.min(width, height) !== quality) return null;
    return { quality, objectKey };
  }));
  return rows.filter(row => row !== null);
}
export function tutorialRenditionsEnabled(env: Bindings) {
  return env.R2_DIRECT_UPLOADS_ENABLED === 'true' && env.R2_TUTORIAL_RENDITIONS_ENABLED === 'true' && Boolean(env.PRIVATE_BUCKET);
}
