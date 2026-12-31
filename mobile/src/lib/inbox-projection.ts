/** A preview may be acknowledged after its screen unmounts, or after a newer
 * send. Keep intent order independent of the network's response order. */
export type PreviewRow = {
  id: string;
  last_message: string | null;
  updated_at: string;
  unread_count: number;
};
export type PreviewSeed = {
  id: string;
  user_id?: string | undefined;
  display_name: string;
  profile_image_url?: string | null;
  status: string;
};
type Change = {
  intent: string;
  order: number;
  settled?: number;
  body: string;
  when: string;
  seed?: PreviewSeed | undefined;
};

export const removedText = "This message was deleted";
export const adminRemovedText = "This message was deleted by an admin";

export function removedLabel(row: { by_admin?: boolean; body: string }) {
  return row.by_admin === true || row.body === adminRemovedText ? adminRemovedText : removedText;
}

/** A new local preview must never inherit a previous message’s read receipt. */
export function inboxReceipt(row: { last_sender_id?: string|null; last_read_at?: string|null },
  me: string|undefined, preview?: { settled?: number; intent: string }) {
  if (preview) {
    if (preview.intent.startsWith("delete:")) return null;
    return preview.settled ? "sent" : "pending";
  }
  if (!me || row.last_sender_id!==me) return null;
  return row.last_read_at ? "read" : "sent";
}
export const groupPreviewId = (id: string, kind: "chat" | "study" | "info", legacy?: boolean) =>
  "group:" + (legacy ? kind === "info" ? "COMMUNITY" : "STUDY_GROUP" : kind) + ":" + id;

export function createProjection() {
  const edits = new Map<string, Change[]>();
  const listeners = new Set<() => void>();
  let sequence = 0;
  const changed = () => { sequence++; for (const listener of listeners) listener(); };
  function settle(id: string, intent: string, rejected = false) {
    const rows = edits.get(id);
    const entry = rows?.find(row => row.intent === intent);
    if (!rows || !entry) return;
    if (rejected) {
      if (rows.length===1) edits.delete(id);
      else edits.set(id, rows.filter(row => row !== entry));
    }
    else {
      entry.settled = sequence + 1;
      // An old receipt can never replace a newer receipt.
      edits.set(id, rows.filter(row => row.order >= entry.order));
    }
    changed();
  }
  return {
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    revision: () => sequence,
    clear: () => { edits.clear(); changed(); },
    discard: (id:string) => { if (edits.delete(id)) changed(); },
    stage(id:string, intent:string, body:string, when:string, seed?:PreviewSeed) {
      const rows = edits.get(id) ?? [];
      if (rows.some(row => row.intent === intent)) return;
      edits.set(id, [...rows.slice(-39), { intent, body:body.slice(0, 200), when, seed, order:sequence + 1 }]);
      if (edits.size > 100) edits.delete(edits.keys().next().value!);
      changed();
    },
    settle,
    // Drop only changes acknowledged before this successful request BEGAN.
    reconcile(start:number, applies:(id:string)=>boolean) {
      for (const [id,rows] of edits) {
        if (!applies(id)) continue;
        const pending = rows.filter(row => !row.settled || row.settled > start);
        if (pending.length) edits.set(id,pending);
        else edits.delete(id);
      }
    },
    current(id:string) { return edits.get(id)?.at(-1); },
    seeds() {
      return [...edits.values()].flatMap(rows => {
        const entry = rows.at(-1);
        return entry?.seed ? [{...entry.seed,last_message:entry.body,updated_at:entry.when,unread_count:0}] : [];
      });
    },
    apply<T extends PreviewRow>(row:T):T {
      const preview = edits.get(row.id)?.at(-1);
      return preview ? {...row,last_message:preview.body,updated_at:preview.when,unread_count:0} : row;
    },
  };
}

/** PUT specifies the desired state, so a lost response is safe to retry.
 * A successful server response must confirm the setting we requested. */
export async function saveNotificationPreference(
  enabled:boolean,
  request: (enabled:boolean) => Promise<{enabled:boolean}>,
  current: () => boolean,
) {
  let result;
  try {
    result=await request(enabled);
  } catch (error) {
    const failure=error as {status?:number;code?:string};
    if (!current() || !([502,503,504].includes(failure?.status ?? -1) || failure?.code==="REQUEST_TIMEOUT")) throw error;
    result=await request(enabled);
  }
  if (result?.enabled!==enabled) throw Error("The server did not confirm this notification setting.");
  return result.enabled;
}
