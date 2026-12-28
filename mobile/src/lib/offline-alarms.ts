import { randomUUID } from 'expo-crypto';
import { api, ApiError } from './api';
import { deviceCacheOwner, readOwnedDraft, saveOwnedDraft } from './device-cache';
import type { Alarm } from './alarms';

/**
 * Alarms belong to the phone first. The list that was last set on this phone is kept here in the
 * encrypted store, together with changes made without a network. Those ring straight away and are
 * sent to the account later. Each new alarm carries its own request id, so sending it twice still
 * makes one alarm.
 */
export type AlarmFields = { label: string; time: string; days: number[]; firesAt: string | null; enabled: boolean; sound: Alarm['sound']; vibration: boolean; snoozeMinutes: number };
export type AlarmChange = { kind: 'save'; id: string; made: boolean; fields: AlarmFields } | { kind: 'remove'; id: string };
type Kept = { list: Alarm[]; changes: AlarmChange[] };

const place = () => { const owner = deviceCacheOwner(); return owner ? 'alarm-outbox.' + owner : ''; };
const empty: Kept = { list: [], changes: [] };
async function kept(): Promise<Kept> {
  const key = place();
  if (!key) return empty;
  const saved = await readOwnedDraft<Kept>(key).catch(() => null);
  return { list: Array.isArray(saved?.list) ? saved.list : [], changes: Array.isArray(saved?.changes) ? saved.changes : [] };
}
let queue: Promise<unknown> = Promise.resolve();
/** One change to the store at a time, so a sync cannot overwrite an alarm that is being added. */
function update<T>(work: (now: Kept) => Promise<{ next: Kept; value: T }> | { next: Kept; value: T }): Promise<T> {
  const turn = queue.catch(() => undefined).then(async () => {
    const key = place(), now = await kept(), { next, value } = await work(now);
    if (key && key === place() && next !== now) await saveOwnedDraft(key, next);
    return value;
  });
  queue = turn;
  return turn;
}

const blank: Alarm = { id: '', label: 'Alarm', time: '08:00', days: [], enabled: true, sound: 'default', vibration: true, snooze_minutes: 5 };
export const alarmFrom = (id: string, fields: AlarmFields, base: Alarm = blank): Alarm => ({ ...base, id, label: fields.label, time: fields.time, days: fields.days, fires_at: fields.days.length ? null : fields.firesAt, enabled: fields.enabled, sound: fields.sound, vibration: fields.vibration, snooze_minutes: fields.snoozeMinutes });

/** The account's alarms with the changes on top that have not been sent yet. */
export function withChanges(alarms: Alarm[], changes: AlarmChange[]): Alarm[] {
  const rows = new Map(alarms.map((alarm) => [alarm.id, alarm]));
  for (const change of changes)
    if (change.kind === 'remove') rows.delete(change.id);
    else rows.set(change.id, alarmFrom(change.id, change.fields, rows.get(change.id)));
  return [...rows.values()];
}
/** A later change to the same alarm replaces the earlier one. Removing an alarm that was never sent leaves nothing to send. */
export function addChange(changes: AlarmChange[], change: AlarmChange): AlarmChange[] {
  const before = changes.find((item) => item.id === change.id), rest = changes.filter((item) => item.id !== change.id);
  const made = before?.kind === 'save' && before.made;
  if (change.kind === 'remove') return made ? rest : [...rest, change];
  return [...rest, { ...change, made: made || change.made }];
}

/** Called with the account's list each time alarms are set on this phone. Returns what should ring. */
export async function alarmsForPhone(alarms: Alarm[]): Promise<Alarm[]> {
  return update((now) => {
    const own = new Set(now.changes.filter((change) => change.kind === 'save' && change.made).map((change) => change.id));
    const list = alarms.filter((alarm) => !own.has(alarm.id));
    return { next: JSON.stringify(list) === JSON.stringify(now.list) ? now : { list, changes: now.changes }, value: withChanges(list, now.changes) };
  }).catch(() => alarms);
}
export const alarmsOnPhone = async () => { const now = await kept(); return withChanges(now.list, now.changes); };
export const hasWaitingAlarms = async () => (await kept()).changes.length > 0;
export const isConnectionProblem = (error: unknown) => error instanceof ApiError && ['NETWORK_UNAVAILABLE', 'REQUEST_TIMEOUT'].includes(error.code);

/** Keeps a change on the phone and returns the full list that should ring now. */
export function keepAlarm(fields: AlarmFields, id?: string): Promise<{ id: string; alarms: Alarm[] }> {
  const own = id && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? id : randomUUID();
  return update((now) => {
    const changes = addChange(now.changes, { kind: 'save', id: own, made: !now.list.some((alarm) => alarm.id === own), fields });
    return { next: { list: now.list, changes }, value: { id: own, alarms: withChanges(now.list, changes) } };
  });
}
export function keepRemoval(ids: string[]): Promise<Alarm[]> {
  return update((now) => {
    const changes = ids.reduce((all, id) => addChange(all, { kind: 'remove', id }), now.changes);
    return { next: { list: now.list, changes }, value: withChanges(now.list, changes) };
  });
}

async function sendChange(change: AlarmChange): Promise<Alarm | undefined> {
  if (change.kind === 'remove') { await api('/v1/learning/alarms/bulk-delete', { method: 'POST', body: JSON.stringify({ ids: [change.id] }) }); return undefined; }
  const saved = await api<{ id: string }>('/v1/learning/alarms' + (change.made ? '' : '/' + encodeURIComponent(change.id)), {
    method: change.made ? 'POST' : 'PUT', body: JSON.stringify({ ...change.fields, ...(change.made ? { requestId: change.id } : {}) }),
  });
  return alarmFrom(typeof saved?.id === 'string' && saved.id ? saved.id : change.id, change.fields);
}
let sending: Promise<boolean> | undefined;
/** Sends what was changed without a network, oldest first. True when something reached the account. */
export function sendWaitingAlarms(): Promise<boolean> {
  sending ??= (async () => {
    let sent = false;
    const full = new Set<string>();
    for (;;) {
      const change = (await kept()).changes.find((item) => !full.has(item.id));
      if (!change) return sent;
      let saved: Alarm | undefined;
      try { saved = await sendChange(change); }
      catch (error) {
        const status = error instanceof ApiError ? error.status : 0;
        // The account's list is full. This one stays on the phone, and a later removal may make room.
        if (status === 409) { full.add(change.id); continue; }
        // A one-time alarm whose moment has passed, or one that is gone, has nothing left to save.
        if (![400, 404].includes(status)) return sent;
      }
      sent = true;
      await update((now) => ({ value: undefined, next: {
        // Something may have been changed again while it was on its way.
        changes: now.changes.flatMap((item): AlarmChange[] => item.id !== change.id ? [item] : JSON.stringify(item) === JSON.stringify(change) ? [] : item.kind === 'save' ? [{ ...item, id: saved?.id ?? item.id, made: false }] : [{ kind: 'remove', id: saved?.id ?? item.id }]),
        list: [...now.list.filter((alarm) => alarm.id !== change.id && alarm.id !== saved?.id), ...(saved ? [saved] : [])],
      } }));
    }
  })().finally(() => { sending = undefined; });
  return sending;
}
