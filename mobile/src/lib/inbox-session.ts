import { getDeviceCacheRevision, onDeviceCacheReset } from "./device-cache";
import { secureSnapshots } from "./secure-snapshots.native-adapter";
import { createProjection } from "./inbox-projection";
import type { JoinedGroup } from "./inbox-groups";

export const inboxPreview = createProjection();

// No inbox or membership history in plaintext storage. This short-lived
// snapshot survives screen unmounts, but never account changes or signout.
let cache: {account:string; revision:number; groups?: {at:number; rows:JoinedGroup[]}; direct?:{at:number; value:unknown}} | undefined;
function snapshot(account:string) {
  const revision = getDeviceCacheRevision();
  if (!cache || cache.account !== account || cache.revision !== revision) cache = {account,revision};
  return cache;
}
export function peekJoined(account:string) {
  const saved = snapshot(account).groups;
  return saved && Date.now()-saved.at < 180_000 ? saved.rows : undefined;
}
export function rememberJoined(account:string, rows:JoinedGroup[]) {
  if (account) snapshot(account).groups = {at:Date.now(),rows};
}
export function peekDirect<T>(account:string) {
  const saved = snapshot(account).direct;
  return saved && Date.now()-saved.at < 180_000 ? saved.value as T : undefined;
}
export function rememberDirect(account:string,value:unknown) {
  if (account) snapshot(account).direct = {at:Date.now(), value};
}
export function invalidateDirect() { if (cache) delete cache.direct; }
onDeviceCacheReset(() => { cache = undefined; inboxPreview.clear(); });

/** After a hide/unsend, an offline restart must not restore the deleted preview. */
export function purgeInboxCopies() {
  for (const filter of ["All","Requests","Unread","Vendor","Tutor","Rider",""]) {
    void secureSnapshots.remove("snapshot./v1/messages/inbox"+(filter ? "?filter="+filter : "")).catch(()=>undefined);
  }
}
