import { invalidationTargets, matchesRead, readCachePolicy, waitForRequest, cacheScopeForUser, cacheExpiry } from "./request-policy";
import { setDeviceCacheScope } from "./device-cache";
import { withRequestDeadline } from "./request-deadline";
import { withSessionLock } from "./session-lock";
import Constants from "expo-constants";
import { Platform } from "react-native";
import { emitFeatureLifecycle } from "./analytics-bridge";
import { isOffline } from './network-state';
import { secureSnapshots } from './secure-snapshots.native-adapter';

import {
  readRefreshToken,
  removeRefreshToken,
  saveRefreshToken,
} from "./session-storage";

export type SessionUser = {
  id: string;
  email: string;
  roles: string[];
  universityId: string | null;
  operatorRoles: string[];
};

export type Session = {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshExpiresIn: number;
  user: SessionUser;
};

/** Takes over reading a special kind of response, such as an answer that arrives in pieces. */
export type ResponseReader = { type: string; read(response: Response, signal: AbortSignal): Promise<unknown> };
export type ApiRequestInit = RequestInit & { timeoutMs?: number; onUploadProgress?:(ratio:number)=>void; reader?: ResponseReader };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const qa = Constants.expoConfig?.extra?.staging === true;
const configuredUrl = qa
  ? (Constants.expoConfig?.extra?.apiUrl as string)
  : (process.env.EXPO_PUBLIC_KAMPUSONE_API_URL ??
     process.env.EXPO_PUBLIC_API_URL ??
     (Constants.expoConfig?.extra?.apiUrl as string | undefined));
const configuredFallbackUrl = qa
  ? undefined
  : (process.env.EXPO_PUBLIC_KAMPUSONE_API_FALLBACK_URL ??
     (Constants.expoConfig?.extra?.apiFallbackUrl as string | undefined));
export const apiUrl =
  Platform.OS === "web" &&
  typeof window !== "undefined" &&
  !["localhost", "127.0.0.1"].includes(window.location.hostname)
    ? "/api"
    : (configuredUrl ?? "http://localhost:8787").replace(/\/$/, "");
const fallbackApiUrl =
  Platform.OS === "web"
    ? null
    : configuredFallbackUrl?.replace(/\/$/, "") ?? null;
let activeApiUrl = apiUrl;

export function currentApiUrl() {
  return Platform.OS === "web" ? apiUrl : activeApiUrl;
}

function alternateApiUrl(origin: string) {
  if (Platform.OS === "web" || !fallbackApiUrl || fallbackApiUrl === apiUrl)
    return null;
  return origin === apiUrl ? fallbackApiUrl : apiUrl;
}

function markApiOriginHealthy(origin: string) {
  if (Platform.OS !== "web") activeApiUrl = origin;
}

function markApiOriginUnavailable(origin: string) {
  const alternate = alternateApiUrl(origin);
  if (alternate && activeApiUrl === origin) activeApiUrl = alternate;
  return alternate;
}

function isConnectionFailure(caught: unknown) {
  if (caught instanceof Error && caught.name === "TimeoutError") return true;
  const message =
    caught instanceof Error
      ? caught.message
      : typeof caught === "string"
        ? caught
        : "";
  return /(^(?:offline|network unavailable)$|failed to fetch|fetch failed|load failed|java\.net\.|connectexception|failed to connect|network request failed|network[_ ]?error|connection (?:reset|refused|closed)|unable to resolve host|dns|socket|econn(?:reset|refused|aborted)|enotfound|eai_again|etimedout)/i.test(
    message,
  );
}

function networkUnavailableError(caught: unknown) {
  if (caught instanceof Error && caught.name === "TimeoutError") {
    return new ApiError(
      0,
      "REQUEST_TIMEOUT",
      "This request took too long. Your current information is kept; try again.",
    );
  }
  return new ApiError(
    0,
    "NETWORK_UNAVAILABLE",
    "We couldn’t connect to KampusOne. Check your internet connection and try again.",
  );
}
let accessToken: string | null = null;
let accessAccountId: string | null = null;
let accessScope: string | null = null;
let sessionEpoch = 0;
let sessionListener: ((session: Session | null) => void) | null = null;
let restrictionListener: (() => void) | null = null;
export function onAccountRestriction(listener: () => void) {
  restrictionListener = listener;
  return () => {
    if (restrictionListener === listener) restrictionListener = null;
  };
}
let refreshPromise: Promise<Session | null> | null = null;
let refreshAbortController: AbortController | null = null;
let credentialVersion = 0;
let cacheVersion = 0;
let sessionTransitionQueue: Promise<void> = Promise.resolve();
let queuedSessionTransitions = 0;
// A fallback is still a copy, even if the transport returned it successfully.
// The metadata is local to that object and has no effect on serialization.
const snapshotTimes = new WeakMap<object, number>();
export function snapshotSavedAt(value: unknown): number | undefined {
  return value && typeof value === "object" ? snapshotTimes.get(value) : undefined;
}
function fallback<T>(value: T, savedAt: number): T {
  if (value && typeof value === "object") snapshotTimes.set(value, savedAt);
  return value;
}
const reads = new Map<string, { savedAt: number; expires: number; retainUntil: number; value: unknown }>();
const readVersions = new Map<string, object>();
const inFlight = new Map<string, Promise<unknown>>();
const cacheable =
  /^\/v1\/(?!auth(?:\/|$)|media(?:\/|$))/;

const analyticsFeatureMatchers: Array<[RegExp, string]> = [
  [/^\/v1\/auth(?:\/|$)/, "authentication"],
  [/^\/v1\/student\/feed(?:\/|$)/, "social_feed"],
  [/^\/v1\/student\/timetable(?:\/|$)/, "timetable"],
  [/^\/v1\/student\/gpa(?:\/|$)/, "gpa"],
  [/^\/v1\/student\/campus(?:\/|$)/, "campus_map"],
  [/^\/v1\/student\/(?:orders|product-reviews)(?:\/|$)/, "store"],
  [/^\/v1\/ai(?:\/|$)/, "kira"],
  [/^\/v1\/messages(?:\/|$)/, "messages"],
  [/^\/v1\/media(?:\/|$)/, "media"],
  [/^\/v1\/learning(?:\/|$)/, "learning"],
  [/^\/v1\/calendar(?:\/|$)/, "academic_calendar"],
  [/^\/v1\/communities(?:\/|$)/, "communities"],
  [/^\/v1\/notifications(?:\/|$)/, "notifications"],
  [/^\/v1\/agents(?:\/|$)/, "agents"],
  [/^\/v1\/payments(?:\/|$)/, "payments"],
  [/^\/v1\/payout-setup(?:\/|$)/, "payouts"],
  [/^\/v1\/account(?:\/|$)/, "account"],
  [/^\/v1\/people(?:\/|$)/, "people"],
  [/^\/v1\/applications(?:\/|$)/, "applications"],
  [/^\/v1\/student(?:\/|$)/, "student"],
];

function analyticsFeatureForRequest(path: string) {
  if (
    path === "/v1/student/events" ||
    path === "/v1/auth/refresh" ||
    path.startsWith("/v1/analytics")
  ) {
    return undefined;
  }
  return analyticsFeatureMatchers.find(([pattern]) => pattern.test(path))?.[1];
}

function readCacheTtl(path: string) {
  return process.env.EXPO_PUBLIC_READ_CACHE_ENABLED === "false" ? 0 : readCachePolicy(path).freshMs;
}

export function clearApiCache() {
  cacheVersion += 1;
  reads.clear();
  readVersions.clear();
  inFlight.clear();
}


/** Invalidate only resources affected by a trusted event, retaining academic and
 * marketplace reads when a message or notification arrives. */
export function invalidateApiReads(prefixes: readonly string[]) {
  if (!prefixes.length) return;
  // A message receipt must not prevent an unrelated screen's in-flight read
  // from entering the cache. Only changed resources advance their generation.
  for (const key of new Set([...reads.keys(), ...inFlight.keys()])) {
    if (prefixes.some((prefix) => matchesRead(key, prefix)))
      readVersions.delete(key);
  }
  for (const key of reads.keys()) if (prefixes.some((prefix) => matchesRead(key, prefix))) reads.delete(key);
  for (const key of inFlight.keys()) if (prefixes.some((prefix) => matchesRead(key, prefix))) inFlight.delete(key);
}

function invalidateMutation(path: string) {
  const targets = invalidationTargets(path);
  if (targets === null) { clearApiCache(); return; }
  invalidateApiReads(targets);
}

/** Account-local, bounded in-memory data only. Never persisted or publicly cached. */
export function peekTransportCache<T>(path: string, options: { allowStale?: boolean } = {}): T | undefined {
  if (readCacheTtl(path) === 0) return undefined;
  const saved = reads.get(path);
  if (!saved || (options.allowStale ? saved.retainUntil : saved.expires) <= Date.now()) return undefined;
  reads.delete(path); reads.set(path, saved);
  return saved.value as T;
}

export function setAccessToken(token: string | null, accountId?: string, scope?: string) {
  const sameAccount = Boolean(token && accountId && accountId === accessAccountId);
  const nextScope = token ? scope ?? (sameAccount ? accessScope : accountId ?? null) : null;
  if (!token || nextScope !== accessScope || (!sameAccount && token !== accessToken)) {
    sessionEpoch++;
    clearApiCache();
  }
  setDeviceCacheScope(nextScope, accountId ?? "");
  accessToken = token;
  accessAccountId = token ? accountId ?? null : null;
  accessScope = nextScope;
  credentialVersion += 1;
}
function assertReadSession(epoch: number) {
  if (epoch !== sessionEpoch) throw new ApiError(409, "SESSION_CHANGED", "Your session changed. Please refresh this screen.");
}

export function onSessionChange(listener: (session: Session | null) => void) {
  sessionListener = listener;
  return () => {
    if (sessionListener === listener) sessionListener = null;
  };
}

export function restoreOfflineAccount(user: SessionUser) {
  if (accessToken || accessAccountId) return;
  accessAccountId = user.id;
  accessScope = cacheScopeForUser(user);
  setDeviceCacheScope(accessScope, user.id);
}

async function parse<T>(response: Response): Promise<T> {
  let payload: unknown;
  const denied=response.status===403?response.clone():null;
  try {
    payload = await response.json();
  } catch {
    if(denied){
      const text=await denied.text().catch(()=>"");
      if(/\berror\s*code\s*:\s*1010\b|\berror\s+1010\b/i.test(text)&&(response.headers.get('Server')?.toLowerCase()==='cloudflare'||response.headers.has('CF-Ray')||/^\s*error\s*code\s*:\s*1010\s*$/i.test(text)))
        throw new ApiError(403,'API_GATEWAY_BLOCKED','The service is blocking this app request. Your work is kept. Please try again later.',{gatewayCode:1010,requestId:response.headers.get('CF-Ray')??response.headers.get('X-Request-Id')??undefined});
    }
    if (!response.ok) {
      throw new ApiError(
        response.status,
        "REQUEST_FAILED",
        "KampusOne could not complete this request.",
      );
    }
    throw new ApiError(
      response.status,
      "INVALID_RESPONSE",
      "KampusOne returned an unreadable response. Please try again.",
    );
  }
  if (!response.ok) {
    const failure = payload as {
      error?: {
        code?: string;
        message?: string;
        details?: Record<string, unknown>;
      };
    } | null;
    if (failure?.error?.code === "ACCOUNT_RESTRICTED") {
      sessionEpoch++; clearApiCache(); restrictionListener?.();
    }
    const code = failure?.error?.code ?? "REQUEST_FAILED";
    const message =
      code === "INTERNAL_ERROR" &&
      (!failure?.error?.message ||
        failure.error.message === "The service could not complete this request.")
        ? "KampusOne is temporarily unavailable. Please try again shortly."
        : failure?.error?.message ?? "KampusOne could not complete this request.";
    throw new ApiError(
      response.status,
      code,
      message,
      { ...failure?.error?.details, requestId: response.headers.get("X-Request-Id") ?? undefined },
    );
  }
  return payload as T;
}

function isSession(value: unknown): value is Session {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<Session>;
  const user = candidate.user as Partial<SessionUser> | undefined;
  return (
    typeof candidate.accessToken === "string" &&
    candidate.accessToken.length > 0 &&
    typeof candidate.refreshToken === "string" &&
    candidate.refreshToken.length > 0 &&
    typeof candidate.expiresIn === "number" &&
    typeof candidate.refreshExpiresIn === "number" &&
    Boolean(user) &&
    typeof user?.id === "string" &&
    typeof user.email === "string" &&
    Array.isArray(user.roles) &&
    Array.isArray(user.operatorRoles)
  );
}

function isExplicitSessionRejection(caught: unknown) {
  return (
    caught instanceof ApiError &&
    ((caught.status === 401 && caught.code === "UNAUTHENTICATED") ||
      (caught.status === 403 && caught.code === "FORBIDDEN" && caught.details?.reason === "ACCOUNT_RESTRICTED"))
  );
}

function runSessionTransition<T>(operation: () => Promise<T>): Promise<T> {
  // Login, verification, and logout all mutate the refresh cookie. Queue them
  // behind any active refresh so a late Set-Cookie response cannot resurrect a
  // logged-out session or replace a newly authenticated account's cookie.
  queuedSessionTransitions += 1;
  const pending = sessionTransitionQueue.then(async () => {
    const activeRefresh = refreshPromise;
    if (activeRefresh) {
      // Interactive auth must never sit behind a stale cold-start refresh.
      // Abort the restore and wait only for its cancellation to settle.
      refreshAbortController?.abort();
      try {
        await activeRefresh;
      } catch {
        /* A cancelled/offline restore must not block sign-in or sign-up. */
      }
    }
    return operation();
  });
  sessionTransitionQueue = pending.then(
    () => undefined,
    () => undefined,
  );
  return pending.finally(() => {
    queuedSessionTransitions -= 1;
  });
}

async function securelyAcceptSession(session: Session) {
  if (!isSession(session)) {
    throw new ApiError(
      200,
      "INVALID_RESPONSE",
      "KampusOne returned an incomplete session. Please try again.",
    );
  }
  try {
    await saveRefreshToken(session.refreshToken);
  } catch {
    throw new ApiError(
      503,
      "SECURE_STORAGE_UNAVAILABLE",
      "This device could not securely save your session. Unlock the device and try again.",
    );
  }
  return session;
}

async function refreshSession() {
  if (isOffline()) throw new ApiError(0, 'NETWORK_UNAVAILABLE', 'Your network is disconnected. Saved content is available; reconnect to make changes.');
  if (!refreshPromise) {
    if (queuedSessionTransitions > 0) {
      throw new ApiError(
        409,
        "SESSION_TRANSITION",
        "A session change is already in progress. Please try again.",
      );
    }
    const versionAtStart = credentialVersion;
    const restoreOrigin = currentApiUrl();
    const restoreController = new AbortController();
    refreshAbortController = restoreController;
    const deadlineAt = Date.now() + 10_000;
    refreshPromise = withSessionLock(async () => {
      const refreshToken = await readRefreshToken();
      if (Platform.OS !== "web" && !refreshToken) return null;
      const remaining = () => Math.max(1, deadlineAt - Date.now());
      const attempt = (origin: string, budget = remaining()) => withRequestDeadline(async (signal) => {
        const response = await fetch(`${origin}/v1/auth/refresh`, {
          method: "POST", credentials: "include", signal,
          headers: { "Content-Type": "application/json", "X-Device-Label": "KampusOne mobile" },
          body: JSON.stringify(refreshToken ? { refreshToken } : {}),
        });
        const session = await parse<Session>(response);
        markApiOriginHealthy(origin);
        return session;
      }, budget, restoreController.signal);
      try {
        return await attempt(restoreOrigin, alternateApiUrl(restoreOrigin) ? Math.min(5_000, remaining()) : remaining());
      } catch (caught) {
        if (restoreController.signal.aborted || isExplicitSessionRejection(caught)) throw caught;
        if (!isConnectionFailure(caught) && !(caught instanceof ApiError && caught.status >= 500)) throw caught;
        // The server recovers the same rotated successor for 60 seconds, so a
        // lost refresh response can be retried without creating another session.
        if (remaining() <= 250) throw caught;
        const alternate = markApiOriginUnavailable(restoreOrigin) ?? restoreOrigin;
        return attempt(alternate);
      }
    })
      .then((session) => session && credentialVersion === versionAtStart ? securelyAcceptSession(session) : session)
      .then((session) => {
        // Do not let an older refresh overwrite a session established while it
        // was in flight (for example, a fresh interactive sign-in).
        if (session && credentialVersion === versionAtStart) {
          setAccessToken(session.accessToken, session.user.id, cacheScopeForUser(session.user));
          sessionListener?.(session);
        }
        return session;
      })
      .catch(async (caught: unknown) => {
        // A failed connection, a 5xx, or malformed JSON does not prove that a
        // refresh cookie or the current access token is invalid. Only the API's
        // explicit auth rejection is allowed to end the local session.
        if (isConnectionFailure(caught)) {
          markApiOriginUnavailable(restoreOrigin);
          throw networkUnavailableError(caught);
        }
        if (!isExplicitSessionRejection(caught)) throw caught;
        if (credentialVersion === versionAtStart) {
          setAccessToken(null);
          sessionListener?.(null);
          await Promise.allSettled([removeRefreshToken(), import('./offline-session').then(value => value.removeOfflineSession())]);
        }
        return null;
      })
      .finally(() => {
        if (refreshAbortController === restoreController) refreshAbortController = null;
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

// fetch has no upload progress event. Only raw media and verified upload paths opt into this
// adapter. The surrounding request still owns the origin, session, refresh,
// deadline, error parsing and invalidation. Never replay an uncertain write.
function sendPostImage(method:string, url:string, body:ArrayBuffer|Blob, headers:Headers, signal:AbortSignal, report:(ratio:number)=>void) {
  return new Promise<Response>((resolve,reject)=>{
    if(signal.aborted){reject(signal.reason ?? Error("Upload cancelled"));return;}
    const xhr=new XMLHttpRequest();
    const cancel=()=>{xhr.abort();reject(signal.reason ?? Error("Upload cancelled"));};
    const finish=()=>signal.removeEventListener("abort",cancel);
    xhr.open(method,url,true);
    xhr.withCredentials=true;
    headers.forEach((value,name)=>xhr.setRequestHeader(name,value));
    xhr.upload.onprogress=event=>{
      const total=event.total>0?event.total:body instanceof ArrayBuffer?body.byteLength:body.size;
      if(total>0 && !signal.aborted)report(Math.max(0,Math.min(1,event.loaded/total)));
    };
    xhr.onerror=()=>{finish();reject(TypeError("Network request failed"));};
    xhr.onabort=()=>{finish();reject(signal.reason ?? Error("Upload cancelled"));};
    xhr.onload=()=>{
      finish();
      try {
        if(xhr.status===0)throw TypeError("Network request failed");
        const responseHeaders=new Headers();
        for(const name of ["Content-Type","Server","CF-Ray","X-Request-Id"]){
          const value=xhr.getResponseHeader(name);
          if(value)responseHeaders.set(name,value);
        }
        resolve(new Response(xhr.responseText || null,{status:xhr.status,headers:responseHeaders}));
      } catch(error){reject(error);}
    };
    signal.addEventListener("abort",cancel,{once:true});
    try {xhr.send(body);}
    catch(error){finish();reject(error);}
  });
}

async function request<T>(
  path: string,
  init: ApiRequestInit = {},
  canRefresh = true,
  deadlineAt?: number,
): Promise<T> {
  const { timeoutMs, signal: parentSignal, onUploadProgress, reader, ...requestInit } = init;
  const epochAtStart = sessionEpoch;
  const guarded = !path.startsWith("/v1/auth/");
  if (isOffline()) throw new ApiError(0, 'NETWORK_UNAVAILABLE', 'Your network is disconnected. Saved content is available; reconnect to make changes.');
  if (guarded && accessAccountId && !accessToken) {
    const restored = await refreshSession();
    if (!restored) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in again to continue.');
  }
  const headers = new Headers(init.headers);
  if (init.cache === "reload" || init.cache === "no-store" || init.cache === "no-cache") headers.set("Cache-Control", "no-cache");
  if (
    init.body &&
    !(init.body instanceof FormData) &&
    !headers.has("Content-Type")
  )
    headers.set("Content-Type", "application/json");
  const sentWithToken = accessToken;
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  if (reader) headers.set("Accept", reader.type);
  // Expo SDK 57 uses the standard Blob/FormData model for file uploads. On a
  // phone it is also the one that can read a response while it is written.
  const send = Platform.OS !== "web" && (reader || init.body instanceof FormData)
    ? (await import("expo/fetch")).fetch
    : fetch;
  const method = (requestInit.method ?? "GET").toUpperCase();
  const mayRetryOnAnotherOrigin = method === "GET" || method === "HEAD";
  const requestTimeoutMs = timeoutMs ?? 15_000;
  const expiresAt = deadlineAt ?? Date.now() + requestTimeoutMs;
  const remainingTimeoutMs = () => Math.max(1, expiresAt - Date.now());
  if (expiresAt <= Date.now()) { const error = new Error("Request deadline reached"); error.name = "TimeoutError"; throw networkUnavailableError(error); }
  const attempt = (baseUrl: string, budgetMs = remainingTimeoutMs()) =>
    withRequestDeadline(async (signal) => {
      const response = onUploadProgress && typeof XMLHttpRequest !== "undefined" &&
        ((method==="POST" && (path.startsWith("/v1/media?kind=post&") || path.startsWith("/v1/media?kind=message&"))) ||
          (method==="PUT" && /^\/v1\/media\/message-uploads\/[0-9a-f-]+\/parts\/\d+$/i.test(path))) &&
        (init.body instanceof ArrayBuffer || (typeof Blob!=="undefined" && init.body instanceof Blob))
        ? await sendPostImage(method,`${baseUrl}${path}`,init.body,headers,signal,onUploadProgress)
        : await send(`${baseUrl}${path}`, {
          ...requestInit, signal, credentials: "include", headers,
        });
      if (signal.aborted) throw signal.reason ?? new Error("Request cancelled");
      if (guarded) assertReadSession(epochAtStart);
      markApiOriginHealthy(baseUrl);
      if (response.status === 401 && canRefresh && path !== "/v1/auth/refresh")
        return { response };
      if (reader && response.ok && response.headers.get("Content-Type")?.includes(reader.type))
        return { response, value: await reader.read(response, signal) as T };
      return { response, value: await parse<T>(response) };
    }, budgetMs, parentSignal);

  let result: { response: Response; value?: T };
  const binaryUpload = /^(?:PUT|POST)$/.test(method) && /^\/v1\/media(?:\/|\?|$)/.test(path) && init.body && typeof init.body !== "string";
  // Use the same-origin cookie and proxy for small browser uploads. A 5 MB
  // multipart chunk must go directly to the Worker, above the proxy body cap.
  const smallBinary = binaryUpload && (
    init.body instanceof ArrayBuffer && init.body.byteLength <= 4*1024*1024 ||
    typeof Blob !== "undefined" && init.body instanceof Blob && init.body.size <= 4*1024*1024
  );
  const primaryOrigin = binaryUpload && configuredFallbackUrl && !(Platform.OS==="web" && smallBinary)
    ? configuredFallbackUrl.replace(/\/$/, "") : currentApiUrl();
  // A stalled native read must leave time for its backup within the same total
  // deadline. Writes keep one full attempt: retrying them could duplicate work.
  const primaryBudgetMs = mayRetryOnAnotherOrigin && requestTimeoutMs > 500 && alternateApiUrl(primaryOrigin)
    ? Math.min(7_500, Math.max(1, Math.floor(requestTimeoutMs / 2)))
    : remainingTimeoutMs();
  try {
    result = await attempt(primaryOrigin, primaryBudgetMs);
  } catch (caught) {
    const connectionFailure = isConnectionFailure(caught);
    const alternate = connectionFailure
      ? markApiOriginUnavailable(primaryOrigin)
      : null;
    if (
      alternate &&
      // A failed name lookup/connect is known to precede delivery. Never
      // replay an ambiguous POST, timeout, HTTP rejection or gateway block.
      (mayRetryOnAnotherOrigin || (smallBinary && caught instanceof Error &&
        /unable to resolve host|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|failed to connect to/i.test(caught.message))) &&
      !parentSignal?.aborted &&
      remainingTimeoutMs() > 250
    ) {
      try {
        result = await attempt(alternate);
      } catch (fallbackError) {
        if (isConnectionFailure(fallbackError))
          throw networkUnavailableError(fallbackError);
        throw fallbackError;
      }
    } else {
      if (isConnectionFailure(caught)) throw networkUnavailableError(caught);
      throw caught;
    }
  }
  if (result.response.status === 401 && canRefresh && path !== "/v1/auth/refresh") {
    // Late 401s from simultaneous screen loads must reuse the winning refresh.
    // Never replay a request across account boundaries or after logout.
    if (guarded) assertReadSession(epochAtStart);
    if (guarded && accessToken && sentWithToken !== accessToken)
      return request<T>(path, init, false, expiresAt);
    const renewed = await withRequestDeadline(() => refreshSession(), remainingTimeoutMs(), parentSignal).catch(caught => { if (isConnectionFailure(caught)) throw networkUnavailableError(caught); throw caught; });
    if (guarded) assertReadSession(epochAtStart);
    if (renewed) return request<T>(path, init, false, expiresAt);
    return withRequestDeadline(() => parse<T>(result.response), remainingTimeoutMs(), parentSignal);
  }
  if (guarded) assertReadSession(epochAtStart);
  return result.value as T;
}

export async function api<T>(
  path: string,
  init: ApiRequestInit = {},
  canRefresh = true,
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const isRead = method === "GET";
  const snapshotKey = 'snapshot.' + path;
  if (isRead && isOffline() && init.cache !== 'no-store') {
    const saved = reads.get(path);
    if (saved && saved.retainUntil > Date.now()) return fallback(saved.value as T, saved.savedAt);
    const offlineEpoch = sessionEpoch;
    const record = await secureSnapshots.read<T>(snapshotKey);
    assertReadSession(offlineEpoch);
    if (record) return fallback(record.data, record.savedAt);
  }
  if (!isRead) {
    if (isOffline()) throw new ApiError(0, 'NETWORK_UNAVAILABLE', 'Your network is disconnected. Reconnect to make changes.');
    const mutationEpoch=sessionEpoch;
    invalidateMutation(path);
    const feature = analyticsFeatureForRequest(path);
    const startedAt = Date.now();
    const action = `${method.toLowerCase()}_request`;
    if (feature) {
      emitFeatureLifecycle("feature_started", feature, {
        action,
        component: "api_mutation",
      });
    }
    try {
      const value = await request<T>(path, init, canRefresh);
      if (feature) {
        emitFeatureLifecycle("feature_completed", feature, {
          action,
          component: "api_mutation",
          durationMs: Date.now() - startedAt,
        });
      }
      return value;
    } catch (caught) {
      if (feature) {
        emitFeatureLifecycle("feature_failed", feature, {
          action,
          component: "api_mutation",
          durationMs: Date.now() - startedAt,
          errorCode: caught instanceof ApiError ? caught.code : "REQUEST_FAILED",
        });
      }
      throw caught;
    } finally {
      if(mutationEpoch===sessionEpoch)invalidateMutation(path);
    }
  }
  // Explicit caller headers may alter representation; never share those requests.
  if (!cacheable.test(path) || init.headers || init.cache === "no-store" || init.credentials || init.mode || init.redirect || init.integrity || !canRefresh)
    return request<T>(path, init, canRefresh);
  if (init.signal?.aborted) throw init.signal.reason ?? new Error("Request cancelled");
  const ttlMs = readCacheTtl(path);
  const cached = reads.get(path);
  if (ttlMs > 0 && init.cache !== "reload" && init.cache !== "no-cache" && cached && cached.expires > Date.now()) {
    reads.delete(path); reads.set(path, cached); return cached.value as T;
  }
  const forceRefresh = init.cache === "reload" || init.cache === "no-cache";
  // Different request deadlines own separate transfers, but share fresh representations.
  const timedUnique=init.timeoutMs!==undefined&&init.timeoutMs!==15_000;
  const pending = forceRefresh || timedUnique ? undefined : inFlight.get(path);
  if (pending) return waitForRequest(pending as Promise<T>, init.signal);
  const cacheAtStart = cacheVersion;
  const epochAtStart = sessionEpoch;
  const readVersion = forceRefresh || timedUnique ? {} : readVersions.get(path) ?? {};
  readVersions.set(path, readVersion);
  // A single timed network request is shared by independently cancellable consumers.
  const { signal: _consumerSignal, ...sharedInit } = init;
  const operation = request<T>(path, timedUnique ? init : sharedInit, canRefresh)
    .then((value) => {
      assertReadSession(epochAtStart);
      if (ttlMs > 0 && cacheAtStart === cacheVersion && readVersion === readVersions.get(path)) {
        if (reads.size >= 60) {
          const oldest = reads.keys().next().value!;
          reads.delete(oldest);
          if (!inFlight.has(oldest)) readVersions.delete(oldest);
        }
        const now = Date.now();
        reads.delete(path);
        reads.set(path, {
          savedAt: now,
          value,
          expires: cacheExpiry(path, now, ttlMs),
          retainUntil: cacheExpiry(path, now, readCachePolicy(path).retainMs),
        });
      }
      if (cacheAtStart === cacheVersion && readVersion === readVersions.get(path)) {
        void secureSnapshots.write(snapshotKey, value, /\/messages\//.test(path) ? 12 * 3600_000 : 7 * 86400_000).catch(() => undefined);
      }
      return value;
    })
    .catch(async error => {
      if (epochAtStart === sessionEpoch && error instanceof ApiError && ['NETWORK_UNAVAILABLE', 'REQUEST_TIMEOUT'].includes(error.code)) {
        const record = await secureSnapshots.read<T>(snapshotKey);
        if (record && epochAtStart === sessionEpoch) return fallback(record.data, record.savedAt);
      }
      throw error;
    })
    .finally(() => {
      if (inFlight.get(path) === operation) inFlight.delete(path);
      if (!inFlight.has(path) && !reads.has(path)) readVersions.delete(path);
    });
  if(!timedUnique)inFlight.set(path, operation);
  return waitForRequest(operation, init.signal);
}

export const authApi = {
  socialComplete(authCode: string, codeVerifier: string) {
    return runSessionTransition(() =>
      api<Session>(
        "/v1/auth/social/complete",
        {
          method: "POST",
          timeoutMs: 35_000,
          body: JSON.stringify({
            authCode,
            codeVerifier,
            deviceLabel: "KampusOne " + Platform.OS,
          }),
        },
        false,
      ).then(securelyAcceptSession),
    );
  },
  register(input: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    acceptedTerms: true;
  }) {
    return api<{ status: string; email: string }>(
      "/v1/auth/register",
      {
        method: "POST",
        timeoutMs: 35_000,
        body: JSON.stringify({ ...input, legalVersion: "2026-10-06" }),
      },
      false,
    );
  },
  verify(email: string, code: string) {
    return runSessionTransition(() =>
      api<Session>(
        "/v1/auth/verify-email",
        {
          method: "POST",
          timeoutMs: 35_000,
          body: JSON.stringify({
            email,
            code,
            deviceLabel: "KampusOne mobile",
          }),
        },
        false,
      ).then(securelyAcceptSession),
    );
  },
  resend(email: string) {
    return api<{ status: string }>(
      "/v1/auth/resend-verification",
      {
        method: "POST",
        timeoutMs: 35_000,
        body: JSON.stringify({ email }),
      },
      false,
    );
  },
  login(email: string, password: string) {
    return runSessionTransition(() =>
      api<Session>(
        "/v1/auth/login",
        {
          method: "POST",
          timeoutMs: 35_000,
          body: JSON.stringify({
            email,
            password,
            deviceLabel: "KampusOne mobile",
          }),
        },
        false,
      ).then(securelyAcceptSession),
    );
  },
  refresh: refreshSession,
  pauseRestore() { credentialVersion++; refreshAbortController?.abort(); },
  forgotPassword(email: string) {
    return api<{ status: string }>(
      "/v1/auth/forgot-password",
      {
        method: "POST",
        body: JSON.stringify({ email }),
      },
      false,
    );
  },
  validateResetCode(email: string, code: string) {
    return api<{ status: string }>(
      "/v1/auth/validate-reset-code",
      {
        method: "POST",
        body: JSON.stringify({ email, code }),
      },
      false,
    );
  },
  resetPassword(email: string, code: string, password: string) {
    return api<{ status: string }>(
      "/v1/auth/reset-password",
      {
        method: "POST",
        body: JSON.stringify({ email, code, password }),
      },
      false,
    );
  },
  async logout() {
    return runSessionTransition(async () => {
      const refreshToken = await readRefreshToken();
      if (Platform.OS !== "web") {
        // Remove local credentials before attempting any network-dependent cleanup.
        await removeRefreshToken();
        setAccessToken(null);
        sessionListener?.(null);
      }
      let serverRevoked = false;
      try {
        const result = await api<{ status: string }>("/v1/auth/logout", {
          method: "POST", body: JSON.stringify(refreshToken ? { refreshToken } : {}), timeoutMs: 3_500,
        }, false);
        serverRevoked = result.status === "signed_out";
      } catch { /* Report unconfirmed remote revocation; never resurrect a removed native credential. */ }
      if (Platform.OS === "web" && !serverRevoked)
        throw new ApiError(503, "SIGN_OUT_NOT_CONFIRMED", "The server could not confirm sign-out. Try again when connected.");
      if (Platform.OS === "web") await removeRefreshToken();
      return { status: "signed_out" as const, serverRevoked };
    });

  },
};
