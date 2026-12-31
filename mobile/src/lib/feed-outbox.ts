import { stageFeedDraft, discardFeedDraft } from "./feed-draft-files";
import type { UploadStage } from "./message-upload";
import { api, invalidateApiReads } from "./api";
import { getDeviceCacheRevision, isDeviceCacheOwner, readOwnedDraft, saveOwnedDraft, onDeviceCacheReset } from "./device-cache";
import { uploadPostMedia, type PostMedia, type UploadedFile } from "./uploads";

// Composer and feed share the very same promise for each selection. Edits
// produce a new PostMedia object, so a slow old upload cannot replace the edit.
type Transfer = {
  revision: number;
  started: number;
  ratio: number;
  stage: UploadStage;
  result: Promise<UploadedFile>;
  receipt?: string;
};
const transfers = new WeakMap<PostMedia, Transfer>();
const preparedFiles = new WeakMap<PostMedia, PostMedia>();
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
    return uploadPostMedia(preparedFiles.get(file) ?? file, (value) => {
      const task = transfers.get(file);
      if (!task || task.revision !== revision || !Number.isFinite(value)) return;
      task.ratio = Math.min(1, Math.max(0, value));
      if (jobs.size) emit();
    }, stage => {
      const task = transfers.get(file);
      if (!task || task.revision !== revision) return;
      task.stage = stage;
      if (jobs.size) emit();
    }, prepared => {
      preparedFiles.set(file,prepared);
      for (const job of jobs.values()) if (current(job) && job.media.includes(file)) checkpoint(job);
    });
  });
  const task: Transfer = { revision, started, ratio: 0, stage:file.type.startsWith("video/")?"Preparing video":"Preparing file", result };
  transfers.set(file, task);
  void result.then(
    (receipt) => {
      task.receipt = receipt.id;
      for (const job of jobs.values()) if (current(job) && job.media.includes(file)) checkpoint(job);
      task.ratio = 1;
      task.stage = "Ready";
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
type Job = Draft & { createdAt:number; state: "sending" | "published" | "failed"; error: string };
const jobs = new Map<string, Job>();
const listeners = new Set<() => void>();
const current = (job: Pick<Draft, "revision" | "owner">) =>
  job.revision === getDeviceCacheRevision() && isDeviceCacheOwner(job.owner);
// Persist only after an explicit Post. A restored job never sends itself.
type SavedJob = Omit<Draft,"revision"|"media"> & {
  createdAt:number;
  media:Array<{file:PostMedia;receipt?:string|undefined}>;
};
const keyFor = (owner:string) => "publishing-draft."+owner+".feed-outbox";
const recovery = new Map<number, Promise<void>>();
const copies = new Map<string, Promise<void>>();
let storage:Promise<void> = Promise.resolve();
onDeviceCacheReset(() => {
  jobs.clear();
  recovery.clear();
  copies.clear();
  emit();
});

export function restorePostOutbox(owner:string) {
  const revision=getDeviceCacheRevision();
  if (!isDeviceCacheOwner(owner)) return Promise.resolve();
  const previous=recovery.get(revision);
  if (previous) return previous;
  const pending=readOwnedDraft<SavedJob[]>(keyFor(owner),revision).then(saved=>{
    if (!current({owner,revision}) || !Array.isArray(saved)) return;
    for (const record of saved) {
      if (record.owner!==owner || !record.requestId || jobs.has(record.requestId) ||
        !Array.isArray(record.media) || record.media.length>5) continue;
      if (Date.now()-record.createdAt > 48*3600_000) {
        void discardFeedDraft(owner,record.requestId).catch(()=>{});
        continue;
      }
      const media=record.media.map(({file,receipt})=>{
        const local={...file,ownerRevision:revision};
        if (receipt) transfers.set(local,{
          revision,receipt,ratio:1,stage:"Ready",started:Date.now(),
          result: Promise.resolve({id:receipt,url:"",kind:"post",private:false}),
        });
        return local;
      });
      jobs.set(record.requestId,{...record,revision,media,state:"failed",
        error:"Upload paused. Retry to resume or dismiss this draft."});
    }
    emit();
  }).catch(()=>{
    // A failed read must never authorize overwriting the encrypted record.
    recovery.delete(revision);
  });
  recovery.set(revision,pending);
  return pending;
}

function rememberQueue(owner:string,revision:number) {
  if (!current({owner,revision})) return;
  const loaded=restorePostOutbox(owner);
  storage=storage.then(async()=>{
    await loaded;
    if (!current({owner,revision}) || !recovery.has(revision)) return;
    const saved:SavedJob[]=[];
    for (const row of jobs.values()) {
      if (!current(row) || row.state==="published") continue;
      const {requestId,campusOnly,body,quotedPostId,createdAt}=row;
      saved.push({owner,requestId,campusOnly,body,createdAt,...(quotedPostId?{quotedPostId}:{}),
        media:row.media.map(local=>{
          const {uri,type,name,width,height,durationMs,resumeKey,prepared}=preparedFiles.get(local)??local;
          return {file:{uri,type,name,width,height,durationMs,resumeKey,prepared},receipt:transfers.get(local)?.receipt};
        })});
    }
    await saveOwnedDraft(keyFor(owner),saved.length?saved:null,revision);
  }).catch(()=>{
    // Disk pressure must not invalidate a successful server receipt.
    for (const row of jobs.values()) if(current(row)&&row.state==="failed")
      row.error="Couldn’t save this draft on your device. Retry before closing the app.";
    emit();
  });
}

function checkpoint(job:Job) {
  if (!current(job)) return;
  rememberQueue(job.owner,job.revision);
  job.media.forEach((file,index)=>{
    const prepared=preparedFiles.get(file);
    if (!prepared || transfers.get(file)?.receipt) return;
    const key=job.requestId+":"+index;
    if (copies.has(key)) return;
    const copy=stageFeedDraft(job.owner,job.requestId,job.revision,index,prepared.uri).then(uri=>{
      if (!current(job) || job.state==="published" || jobs.get(job.requestId)!==job) {
        return discardFeedDraft(job.owner,job.requestId);
      }
      if(uri!==prepared.uri) {
        preparedFiles.set(file,{...prepared,uri});
        rememberQueue(job.owner,job.revision);
      }
    }).catch(()=>{ copies.delete(key); });
    copies.set(key,copy);
  });
}

function clearCheckpoint(job:Job) {
  rememberQueue(job.owner,job.revision);
  job.media.forEach((_,index)=>copies.delete(job.requestId+":"+index));
  void discardFeedDraft(job.owner,job.requestId).catch(()=>{});
}

function snapshot(job: Job) {
  const files = job.media.map((file) => transfers.get(file));
  const ratio = files.length ? files.reduce((sum, file) => sum + (file?.ratio ?? 0), 0) / files.length : 1;
  const stage = job.state === "failed" ? "Failed" : job.state === "published" ? "Posted" :
    files.find(file => file?.stage === "Uploading")?.stage ??
    files.find(file => file?.stage && file.stage !== "Ready")?.stage ?? "Publishing";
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
    stage,
    caption: job.body.trim().slice(0,80) || (job.media.length > 1
      ? `${job.media.length} attachments` : job.media[0]?.type.startsWith("video/") ? "Video" : job.media.length ? "Photo" : "Post"),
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
    clearCheckpoint(job);
    invalidateApiReads(["/v1/student/feed", "/v1/student/home"]);
    setTimeout(() => {
      if (jobs.get(job.requestId) === job) {
        jobs.delete(job.requestId);
        emit();
      }
    }, 1800);
  } catch (error) {
    job.state = "failed";
    checkpoint(job);
    job.error = error instanceof Error ? error.message : "Couldn't publish your post. Check your connection.";
  } finally {
    emit();
  }
}

// A lost response retries with the identical request ID. Publication
// metadata uses the existing owner- and campus-scoped encrypted draft store.
export function queuePost(draft: Draft) {
  prune();
  if (!current(draft)) throw Error("Your account changed. Please reopen the composer.");
  if (jobs.has(draft.requestId)) return;
  if (jobs.size >= 8) throw Error("Finish or dismiss previous uploads before adding another post.");
  const job: Job = { ...draft, createdAt:Date.now(), state: "sending", error: "" };
  jobs.set(draft.requestId, job);
  checkpoint(job);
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
    clearCheckpoint(job);
    emit();
  }
}
