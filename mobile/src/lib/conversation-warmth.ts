import { getDeviceCacheRevision, onDeviceCacheReset } from "./device-cache";

// Only pass the already visible header between screens. Never put private
// profile URLs or names in route params. Thread grants still come from the API.
type Header = { id: string;user_id?:string|undefined; display_name: string; profile_image_url?: string | null };
let latest: { account: string; revision: number; until: number; header: Header } | undefined;
// Older inbox responses omit mute state. Only retain settings confirmed by
// this account's thread API until those responses include the field too.
const threadMutes = new Map<string, boolean>();
onDeviceCacheReset(() => { latest = undefined; threadMutes.clear(); });
export function rememberThreadMute(account: string, thread: string, muted: boolean) {
  if (account && thread) threadMutes.set(account + "." + thread, muted);
}
export function threadMuted(account: string, thread: string, fallback=false) {
  return threadMutes.get(account + "." + thread) ?? fallback;
}

export function rememberHeader(account: string, {id, user_id, display_name, profile_image_url}: Header) {
  latest = { account, revision: getDeviceCacheRevision(), until: Date.now()+10_000,
    header: { id, user_id, display_name, profile_image_url: profile_image_url ?? null } };
}

export function previewHeader(account: string, thread: string) {
  return account && latest?.account === account && latest.revision === getDeviceCacheRevision() &&
    latest.until > Date.now() && latest.header.id === thread ? latest.header : undefined;
}
