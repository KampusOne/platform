import { api as transport, ApiError, currentApiUrl, peekTransportCache, type ApiRequestInit } from "./api-transport";
import { normalizeMediaLinks } from "./media-links";
import { normalizeServerDates } from './server-date';
import { submitTrackedAIRequest } from './ai-request';
import { liveAnswerType, readLiveAnswer, type LiveEvent } from './live-answer';

export * from "./api-transport";
const normalized = new WeakMap<object, { origin: string; value: unknown }>();
function normalize<T>(value: T): T {
  if (!value || typeof value !== "object") return value;
  const origin = currentApiUrl();
  const saved = normalized.get(value);
  if (saved?.origin === origin) return saved.value as T;
  const result = normalizeServerDates(normalizeMediaLinks(value, origin));
  normalized.set(value, { origin, value: result });
  return result;
}
/** onLive receives Kira's answer while it is written. onAIProgress only learns how far it is. */
export async function api<T>(path: string, init: ApiRequestInit & {onAIProgress?:(stage:'reading'|'analysing'|'finishing')=>void;onLive?:(event:LiveEvent)=>void} = {}, canRefresh = true): Promise<T> {
  const {onAIProgress,onLive,...request}=init;
  if (path === '/v1/ai' && request.method === 'POST' && onLive) {
    return normalize(await transport<T>(path, {...request, reader: { type: liveAnswerType, read: (response, signal) => readLiveAnswer<T>(response,
      event => { if (!signal.aborted) onLive(event); },
      ({httpStatus, error}) => new ApiError(httpStatus, error.code, error.message, error.details)) }}, canRefresh));
  }
  if (path === '/v1/ai' && request.method === 'POST' && onAIProgress) {
    return normalize(await submitTrackedAIRequest<T>((url, options) => transport(url, options, canRefresh), request, onAIProgress));
  }
  return normalize(await transport<T>(path, request, canRefresh));
}
export function peekApiCache<T>(path: string, options: { allowStale?: boolean } = {}): T | undefined {
  const saved = peekTransportCache<T>(path, options);
  return saved === undefined ? undefined : normalize(saved);
}
