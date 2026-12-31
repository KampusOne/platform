import { api, ApiError, invalidateApiReads, normalizeCachedRead, peekApiCache } from './api';
import { secureSnapshots } from './secure-snapshots.native-adapter';
import { useSyncExternalStore } from 'react';
import { getDeviceCacheRevision } from './device-cache';
const statuses = new Map<string,{savedAt:number;stale:boolean}>();
const listeners = new Set<()=>void>();
const subscribe = (listener:()=>void) => { listeners.add(listener);return()=>{listeners.delete(listener);}; };
export function useScreenSync(path:string) { return useSyncExternalStore(subscribe,()=>statuses.get(path),()=>undefined); }
function status(path:string,savedAt:number,stale:boolean) { statuses.set(path,{savedAt,stale});if(statuses.size>60)statuses.delete(statuses.keys().next().value!);for(const listener of listeners)listener(); }
export function clearScreenSync(){statuses.clear();for(const listener of listeners)listener();}
/** Start the network alongside disk hydration; a late snapshot can never replace the fresh read. */
export async function refreshScreenRead<T>(path: string, publish: (value: T) => void, onDenied?:()=>void): Promise<T> {
  const revision=getDeviceCacheRevision();
  const saved = peekApiCache<T>(path, { allowStale: true });
  if (saved !== undefined) publish(saved);
  let settled = false;
  let diskShown = false;
  let cachedAt: number | undefined;
  const network = api<T>(path, {onSnapshot: time => { cachedAt = time; }}).then(
    value => ({ok:true as const,value}), error => ({ok:false as const,error}),
  );
  // A warm view never steps backwards to an older disk snapshot. The
  // transport coalesces network reads and is the only snapshot writer.
  const disk = saved === undefined ? secureSnapshots.read<T>('snapshot.'+path).then(record => {
    if (!record || settled || revision !== getDeviceCacheRevision()) return;
    publish(normalizeCachedRead(record.data));
    diskShown = true;
    status(path,record.savedAt,true);
  }).catch(()=>undefined) : undefined;
  const result = await network;
  if (revision !== getDeviceCacheRevision())
    throw new ApiError(409,'SESSION_CHANGED','Your session changed. Reopen this screen.');
  if (!result.ok) {
    const {error} = result;
    if (error instanceof ApiError && error.code !== 'API_GATEWAY_BLOCKED' && [401,403,404].includes(error.status)) {
      settled = true;
      invalidateApiReads([path]);
      onDenied?.();
      statuses.delete(path);
      for (const listener of listeners) listener();
      void secureSnapshots.remove('snapshot.'+path).catch(()=>undefined);
    }
    await disk;
    throw error;
  }
  settled = true;
  if (cachedAt !== undefined) {
    if (saved === undefined && !diskShown) publish(result.value);
    status(path,cachedAt,true);
    return saved ?? result.value;
  }
  if (result.value !== saved) publish(result.value);
  status(path,Date.now(),false);
  return result.value;
}
