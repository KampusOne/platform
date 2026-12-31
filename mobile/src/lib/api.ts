import { api as transport, ApiError, currentApiUrl, peekTransportCache, snapshotSavedAt, type ApiRequestInit } from "./api-transport";
import { normalizeMediaLinks } from "./media-links";
import { normalizeServerDates } from './server-date';
import { submitTrackedAIRequest } from './ai-request';
import { liveAnswerType, readLiveAnswer, type LiveEvent } from './live-answer';

export * from "./api-transport";
const normalized = new WeakMap<object, { origin: string; value: unknown }>();
export function normalizeCachedRead<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  const origin = currentApiUrl();
  const saved = normalized.get(value);
  if (saved?.origin === origin) return saved.value as T;
  const result = normalizeServerDates(normalizeMediaLinks(value, origin));
  normalized.set(value, { origin, value: result });
  return result;
}
/** onLive receives Kira's answer while it is written. onAIProgress only learns how far it is. */
export async function api<T>(path: string, init: ApiRequestInit & {onSnapshot?:(savedAt:number)=>void;onAIProgress?:(stage:'reading'|'analysing'|'finishing')=>void;onLive?:(event:LiveEvent)=>void} = {}, canRefresh = true): Promise<T> {
  const {onAIProgress,onSnapshot,onLive,...request}=init;
  if (path === '/v1/ai' && request.method === 'POST' && onLive) {
    return normalizeCachedRead(await transport<T>(path, {...request, reader: { type: liveAnswerType, read: (response, signal) => readLiveAnswer<T>(response,
      event => { if (!signal.aborted) onLive(event); },
      ({httpStatus, error}) => new ApiError(httpStatus, error.code, error.message, error.details)) }}, canRefresh));
  }
  if (path === '/v1/ai' && request.method === 'POST' && onAIProgress) {
    return normalizeCachedRead(await submitTrackedAIRequest<T>((url, options) => transport(url, options, canRefresh), request, onAIProgress));
  }
  const value = await transport<T>(path, request, canRefresh);
  if (onSnapshot) {
    const savedAt = snapshotSavedAt(value);
    if (savedAt !== undefined) onSnapshot(savedAt);
  }
  return normalizeCachedRead(value);
}
export function peekApiCache<T>(path: string, options: { allowStale?: boolean } = {}): T | undefined {
  const saved = peekTransportCache<T>(path, options);
  return saved === undefined ? undefined : normalizeCachedRead(saved);
}
