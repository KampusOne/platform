import { getDeviceCacheRevision, hasDeviceCacheSession, onDeviceCacheReset } from './device-cache';

// Only the signed-in session owns the work. The queue must never store local
// paths or private post bodies in plaintext, even after an unsuccessful send.
type Stage = 'Preparing video' | 'Preparing file' | 'Starting upload' | 'Uploading' | 'Checking file' | 'Publishing';
type Publication = {
  title: string;
  run: (progress: (fraction: number) => void, signal: AbortSignal, setStage:(stage:Stage)=>void) => Promise<unknown>;
  onSuccess?: () => void;
  onFailure?: (error: unknown) => void;
  retryable?: boolean;
};
type Job = Publication & {
  id: string; revision: number; controller: AbortController;
  state: 'waiting' | 'sending' | 'published' | 'failed';
  percent?: number; error?: string; stage?: Stage;
};
const jobs = new Map<string, Job>();
const watchers = new Set<() => void>();
let sequence = 0;
function snapshot() {
  return Array.from(jobs.values(), ({id, title, state, stage, percent, error, retryable}) =>
    ({id, title, state, stage, percent, error, retryable: retryable !== false}));
}
let rows = snapshot();
function emit() {
  rows = snapshot();
  for (const fn of watchers) fn();
}
export const publicationSnapshot = () => rows;
export function subscribePublications(fn: () => void) {
  watchers.add(fn);
  return () => { watchers.delete(fn); };
}
onDeviceCacheReset(() => {
  for (const job of jobs.values()) job.controller.abort();
  jobs.clear();
  emit();
});
function current(job: Job) {
  return jobs.get(job.id) === job && job.revision === getDeviceCacheRevision() && !job.controller.signal.aborted;
}
function pump() {
  let available = 2 - [...jobs.values()].filter(j => j.state === 'sending').length;
  for (const job of jobs.values()) {
    if (available <= 0) break;
    if (job.state !== 'waiting' || !current(job)) continue;
    available--;
    job.state = 'sending';
    void submit(job);
  }
  emit();
}
async function submit(job: Job) {
  const progress = (value: number) => {
    if (!current(job) || job.state !== 'sending' || !Number.isFinite(value)) return;
    const percent = Math.min(99, Math.max(0, Math.floor(100 * value)));
    if (job.percent !== undefined && percent <= job.percent) return;
    job.percent = percent;
    emit();
  };
  try {
    await job.run(progress, job.controller.signal, stage => {
      if (!current(job) || job.state !== 'sending' || job.stage === stage) return;
      job.stage=stage;
      emit();
    });
  } catch (error) {
    if (!current(job)) return;
    job.state = 'failed';
    job.error = error instanceof Error ? error.message : 'Upload was not confirmed.';
    try { job.onFailure?.(error); } catch { /* The outbox still retains the request. */ }
    pump();
    return;
  }
  if (!current(job)) return;
  job.state = 'published';
  job.percent = 100;
  // Never repeat a successful request if refreshing the original screen fails.
  try { job.onSuccess?.(); } catch { /* The server confirmed delivery. */ }
  pump();
  setTimeout(() => { if (current(job)) { jobs.delete(job.id); emit(); } }, 3200);
}
export function queuePublication(input: Publication): string {
  if (!hasDeviceCacheSession()) throw Error('Please sign in again to post.');
  if (jobs.size >= 12) throw Error('Finish or dismiss earlier uploads on your profile first.');
  const id = 'upload-' + ++sequence;
  jobs.set(id, {...input, id, state: 'waiting', controller: new AbortController(), revision: getDeviceCacheRevision()});
  pump();
  return id;
}
export function retryPublication(id: string) {
  const job = jobs.get(id);
  if (!job || !current(job) || job.state !== 'failed' || job.retryable === false) return;
  delete job.stage;
  delete job.percent;
  delete job.error;
  job.state = 'waiting';
  pump();
}
export function dismissPublication(id: string) {
  if (jobs.get(id)?.state === 'failed') { jobs.delete(id); emit(); }
}
