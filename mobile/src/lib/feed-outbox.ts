import { api, invalidateApiReads } from "./api";
import { getDeviceCacheRevision, isDeviceCacheOwner } from "./device-cache";
import { uploadPostMedia, type PostMedia, type UploadedFile } from "./uploads";

// Composer and feed share the very same promise for each selection. Edits
// produce a new PostMedia object, so a slow old upload cannot replace the edit.
type Transfer = {
  revision: number;
  started: number;
  ratio: number;
  result: Promise<UploadedFile>;
};
const transfers = new WeakMap<PostMedia, Transfer>();
let active = 0;
const waiting: Array<() => void> = [];
async function withSlot<T>(work: () => Promise<T>): Promise<T> {
  // Avoid loading five full-resolution photos into JS memory at once.
  if (active >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
  else active++;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export function startPostUpload(file: PostMedia) {
  const previous = transfers.get(file);
  const revision = getDeviceCacheRevision();
  if (previous?.revision === revision) return previous.result;
  const started = Date.now();
  const result = withSlot(async () => {
    if (revision !== getDeviceCacheRevision()) throw Error("Your account changed. Select your media again.");
    return uploadPostMedia(file, (value) => {
      const task = transfers.get(file);
      if (!task || task.revision !== revision || !Number.isFinite(value)) return;
      task.ratio = Math.min(1, Math.max(0, value));
      if (jobs.size) emit();
    });
  });
  const task: Transfer = { revision, started, ratio: 0, result };
  transfers.set(file, task);
  void result.then(
    () => {
      task.ratio = 1;
      if (jobs.size) emit();
    },
    () => {
      if (transfers.get(file) === task) transfers.delete(file);
    },
  );
  return result;
}

type Draft = {
  owner: string;
  revision: number;
  requestId: string;
  campusOnly: boolean;
  media: PostMedia[];
  body: string;
  quotedPostId?: string;
};
type Job = Draft & { state: "sending" | "published" | "failed"; error: string };
const jobs = new Map<string, Job>();
const listeners = new Set<() => void>();
const current = (job: Pick<Draft, "revision" | "owner">) =>
  job.revision === getDeviceCacheRevision() && isDeviceCacheOwner(job.owner);
function snapshot(job: Job) {
  const files = job.media.map((file) => transfers.get(file));
  const ratio = files.length ? files.reduce((sum, file) => sum + (file?.ratio ?? 0), 0) / files.length : 1;
  const now = Date.now();
  const seconds = (now - Math.min(now, ...files.map((file) => file?.started ?? now))) / 1000;
  // Estimate only from measured progress. Media and server confirmation are
  // distinct phases. A completed transfer alone never counts as a sent post.
  const eta = ratio > 0 && ratio < 1 && seconds >= 1 ? Math.ceil((seconds * (1 - ratio)) / ratio) : null;
  return {
    id: job.requestId,
    owner: job.owner,
    revision: job.revision,
    state: job.state,
    error: job.error,
    caption:
      job.body.trim().slice(0, 80) ||
      (job.media[0]?.type.startsWith("video/")
        ? "Video"
        : job.media.length === 1
          ? "Photo"
          : job.media.length + " photos"),
    percent: Math.floor(ratio * 100),
    eta,
  };
}
let rows: ReturnType<typeof snapshot>[] = [];
function prune() {
  for (const job of jobs.values()) if (!current(job)) jobs.delete(job.requestId);
}
function emit() {
  prune();
  rows = Array.from(jobs.values(), snapshot);
  listeners.forEach((listener) => listener());
}
export const getPostOutbox = () => rows;
export function subscribePostOutbox(listener: () => void) {
  listeners.add(listener);
  if (rows.some((row) => !current(row))) emit();
  return () => {
    listeners.delete(listener);
  };
}

async function submit(job: Job) {
  job.state = "sending";
  job.error = "";
  try {
    const pending = job.media.map(startPostUpload);
    emit();
    const results = await Promise.allSettled(pending);
    if (!current(job)) return;
    const media = results.map((result, i) => {
      if (result.status === "rejected") throw result.reason;
      return { mediaId: result.value.id, width: job.media[i]!.width, height: job.media[i]!.height };
    });
    const response = await api<{ id: string }>(
      job.campusOnly ? "/v1/student/feed/campus-post" : "/v1/student/feed",
      {
        method: "POST",
        body: JSON.stringify({
          body: job.body,
          requestId: job.requestId,
          language: "und",
          ...(media.length ? { media } : {}),
          ...(job.quotedPostId ? { quotedPostId: job.quotedPostId } : {}),
        }),
      },
    );
    if (!current(job)) return;
    if (!response?.id) throw Error("Couldn't confirm the post. Tap retry to check again.");
    job.state = "published";
    invalidateApiReads(["/v1/student/feed", "/v1/student/home"]);
    setTimeout(() => {
      if (jobs.get(job.requestId) === job) {
        jobs.delete(job.requestId);
        emit();
      }
    }, 1800);
  } catch (error) {
    job.state = "failed";
    job.error = error instanceof Error ? error.message : "Couldn't publish your post. Check your connection.";
  } finally {
    emit();
  }
}

// Session-only. Text, local URIs and unposted attachments never enter
// unencrypted storage. A lost response retries with the identical request ID.
export function queuePost(draft: Draft) {
  prune();
  if (!current(draft)) throw Error("Your account changed. Please reopen the composer.");
  if (jobs.has(draft.requestId)) return;
  if (jobs.size >= 8) throw Error("Finish or dismiss previous uploads before adding another post.");
  const job: Job = { ...draft, state: "sending", error: "" };
  jobs.set(draft.requestId, job);
  void submit(job);
}
export function retryPost(id: string) {
  const job = jobs.get(id);
  if (job?.state === "failed" && current(job)) void submit(job);
}
export function discardPost(id: string) {
  const job = jobs.get(id);
  if (job?.state === "failed" && current(job)) {
    jobs.delete(id);
    emit();
  }
}
