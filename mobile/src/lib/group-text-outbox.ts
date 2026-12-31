import { getDeviceCacheRevision, isDeviceCacheOwner, readOwnedDraft, saveOwnedDraft } from "./device-cache";
import { confirmedGroupPost } from "./chat-layout";
import { groupAction } from "./group-thread";

// Keep just the sender's submitted text and IDs. A quoted user's message,
// media and Kira's response are never copied into this record.
export type GroupText = {
  requestId: string;
  body: string;
  replyTo?: string;
  quoteCommentId?: string;
  urgent?: boolean;
  venue?: string;
};
export type GroupScope = { owner: string; group: string; base: string; legacy: boolean; revision: number };
const writes = new Map<string, Promise<void>>();
const deliveries = new Map<string, Promise<void>>();
const inFlight = new Map<string, Promise<string>>();
function storageKey(scope: GroupScope) {
  return "message-draft." + scope.owner + (scope.legacy ? ".legacy." : ".circle.") + scope.group;
}
function check(scope: GroupScope) {
  if (!scope.owner || scope.revision !== getDeviceCacheRevision() || !isDeviceCacheOwner(scope.owner))
    throw Error("Your account changed. Reopen the group.");
}
async function read(scope: GroupScope) {
  check(scope);
  const saved = await readOwnedDraft<{batches: GroupText[]}>(storageKey(scope), scope.revision);
  check(scope);
  return saved?.batches ?? [];
}
function sequence<T>(chain: Map<string, Promise<void>>, key: string, action: () => Promise<T>) {
  const result = (chain.get(key) ?? Promise.resolve()).then(action);
  const end = result.then(() => {}, () => {});
  chain.set(key, end);
  void end.then(() => { if (chain.get(key) === end) chain.delete(key); });
  return result;
}
function update(scope: GroupScope, transform: (previous: GroupText[]) => GroupText[]) {
  const key = storageKey(scope);
  return sequence(writes, key, async () => {
    const batches = transform(await read(scope));
    await saveOwnedDraft(key, batches.length ? { batches } : null, scope.revision);
    check(scope);
  });
}
// On reopen interrupted sends require a deliberate retry with the same ID.
export async function recoverGroupTexts(scope: GroupScope) {
  const key = storageKey(scope);
  await deliveries.get(key);
  await writes.get(key);
  return (await read(scope)).filter(item => !inFlight.has(key + "." + item.requestId));
}
export function discardGroupText(scope: GroupScope, requestId: string) {
  if (inFlight.has(storageKey(scope) + "." + requestId)) throw Error("Wait for this message to finish sending.");
  return update(scope, items => items.filter(item => item.requestId !== requestId));
}
export function sendGroupText(scope: GroupScope, message: GroupText) {
  const key = storageKey(scope);
  const intent = key + "." + message.requestId;
  const existing = inFlight.get(intent);
  if (existing) return existing;
  // Stage all taps promptly, even while an earlier POST is waiting on a
  // slow connection. Network work has a separate per-group queue.
  const saved = update(scope, items => {
    if (items.some(item => item.requestId === message.requestId)) return items;
    if (items.length >= 40) throw Error("Retry your earlier messages first.");
    return [...items, message];
  });
  // A later text may be waiting for a long-running earlier delivery.
  void saved.catch(() => {});
  const result = sequence(deliveries, key, async () => {
    await saved;
    const [first] = await read(scope);
    if (first?.requestId !== message.requestId) throw Error("Retry the earlier message first.");
    check(scope);
    const receipt = await groupAction<{ id?: string; post?: { id: string } }>(
      scope.base, "/posts", { ...first, ...(scope.legacy ? { question: false, pollOptions: [] } : {}) },
    );
    const postId = confirmedGroupPost(receipt);
    check(scope);
    await update(scope, items => items.filter(item => item.requestId !== message.requestId));
    return postId;
  });
  inFlight.set(intent, result);
  const cleanup = () => { if (inFlight.get(intent) === result) inFlight.delete(intent); };
  void result.then(cleanup, cleanup);
  return result;
}
