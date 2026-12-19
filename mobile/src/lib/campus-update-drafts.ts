import { readOwnedDraft, saveOwnedDraft, writeCache, getDeviceCacheRevision } from "./device-cache";
import { restoreCampusDraft } from "./form-drafts";

// Existing installations kept a single draft for events, sports and opportunities.
// Move it once, after the new encrypted copy is confirmed. A sports draft must
// never become an event (or vice versa) just because the user opens another tool.
export function campusDraftReader(owner: string, events: boolean) {
  return async (key: string, revision: number) => {
    const current = await readOwnedDraft<unknown>(key, revision);
    if (current !== null) return current;
    const legacyKey = "campus-activity-draft." + owner;
    const old = await readOwnedDraft<unknown>(legacyKey, revision);
    if (!old || (restoreCampusDraft(old).kind === "EVENT") !== events) return null;
    await saveOwnedDraft(key, old, revision);
    if (getDeviceCacheRevision() === revision) await writeCache(legacyKey, null);
    return old;
  };
}
