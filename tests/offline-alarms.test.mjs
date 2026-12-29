import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { typescript as ts } from './helpers/typescript.mjs';

const source = ts.transpileModule(readFileSync(new URL('../mobile/src/lib/offline-alarms.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
class ApiError extends Error { constructor(status, code, message = code) { super(message); this.status = status; this.code = code; } }
const offline = () => { throw new ApiError(0, 'NETWORK_UNAVAILABLE'); };
function load(answer = offline, store = new Map()) {
  const exports = {}, calls = [];
  const state = { owner: 'student', answer };
  const modules = {
    'expo-crypto': { randomUUID },
    './api': { ApiError, api: async (path, init) => { const call = { path, method: init.method, body: JSON.parse(init.body) }; const result = await state.answer(call); calls.push(call); return result; } },
    './device-cache': { deviceCacheOwner: () => state.owner, readOwnedDraft: async key => structuredClone(store.get(key) ?? null), saveOwnedDraft: async (key, data) => { store.set(key, structuredClone(data)); return 'device'; } },
  };
  Function('exports', 'require', source)(exports, key => modules[key]);
  return { ...exports, calls, state, store };
}
const fields = (label, extra = {}) => ({ label, time: '06:00', days: [], firesAt: '2027-01-05T05:00:00.000Z', enabled: true, sound: 'default', vibration: true, snoozeMinutes: 5, ...extra });
const saved = (id, label) => ({ id, label, time: '07:00', days: [1, 2], enabled: true, sound: 'default', vibration: true, snooze_minutes: 5 });
const own = randomUUID();

test('an alarm made without a network rings next to the ones already on the phone', async () => {
  const phone = load();
  await phone.alarmsForPhone([saved('a', 'Lecture')]);
  const kept = await phone.keepAlarm(fields('Wake up'), own);
  assert.equal(kept.id, own);
  assert.deepEqual(kept.alarms.map(alarm => [alarm.id, alarm.label, alarm.fires_at ?? null]), [['a', 'Lecture', null], [own, 'Wake up', '2027-01-05T05:00:00.000Z']]);
  assert.deepEqual((await phone.alarmsForPhone([saved('a', 'Lecture')])).map(alarm => alarm.label), ['Lecture', 'Wake up'], 'a later sync keeps it');
  assert.equal(await phone.hasWaitingAlarms(), true);
  const restarted = load(offline, phone.store);
  assert.deepEqual((await restarted.alarmsOnPhone()).map(alarm => alarm.label), ['Lecture', 'Wake up'], 'it survives closing the app');
});
test('it reaches the account once, under its own request id, and rings under the account id afterwards', async () => {
  const phone = load();
  await phone.alarmsForPhone([saved('a', 'Lecture')]);
  await phone.keepAlarm(fields('Wake up'), own);
  assert.equal(await phone.sendWaitingAlarms(), false);
  assert.equal(await phone.hasWaitingAlarms(), true, 'still offline, nothing is lost');
  phone.state.answer = () => ({ id: 'server-id' });
  assert.deepEqual(await Promise.all([phone.sendWaitingAlarms(), phone.sendWaitingAlarms()]), [true, true]);
  assert.equal(phone.calls.length, 1);
  assert.deepEqual([phone.calls[0].path, phone.calls[0].method, phone.calls[0].body.requestId, phone.calls[0].body.label], ['/v1/learning/alarms', 'POST', own, 'Wake up']);
  assert.deepEqual((await phone.alarmsOnPhone()).map(alarm => alarm.id), ['a', 'server-id']);
  assert.equal(await phone.hasWaitingAlarms(), false);
});
test('changes and removals made offline are sent in order and merged per alarm', async () => {
  const phone = load();
  await phone.alarmsForPhone([saved('a', 'Lecture'), saved('b', 'Gym')]);
  await phone.keepAlarm(fields('Wake up'), own);
  await phone.keepAlarm(fields('Wake up early', { time: '05:30' }), own);
  await phone.keepRemoval(['b']);
  assert.deepEqual((await phone.alarmsOnPhone()).map(alarm => alarm.label), ['Lecture', 'Wake up early']);
  phone.state.answer = call => call.path.endsWith('bulk-delete') ? { deleted: 1 } : { id: 'server-id' };
  await phone.sendWaitingAlarms();
  assert.deepEqual(phone.calls.map(call => [call.method, call.path, call.body.label ?? call.body.ids]), [['POST', '/v1/learning/alarms', 'Wake up early'], ['POST', '/v1/learning/alarms/bulk-delete', ['b']]]);
});
test('an alarm added and removed before it was ever sent leaves nothing behind', async () => {
  const phone = load();
  await phone.keepAlarm(fields('Mistake'), own);
  assert.deepEqual(await phone.keepRemoval([own]), []);
  assert.equal(await phone.hasWaitingAlarms(), false);
});
test('editing an account alarm offline updates that alarm instead of adding another', async () => {
  const phone = load();
  const lecture = randomUUID();
  await phone.alarmsForPhone([saved(lecture, 'Lecture')]);
  const kept = await phone.keepAlarm(fields('Lecture moved', { days: [3], firesAt: null }), lecture);
  assert.deepEqual(kept.alarms.map(alarm => [alarm.id, alarm.label, alarm.days]), [[lecture, 'Lecture moved', [3]]]);
  phone.state.answer = () => ({ id: lecture });
  await phone.sendWaitingAlarms();
  assert.deepEqual([phone.calls[0].method, phone.calls[0].path, phone.calls[0].body.requestId], ['PUT', '/v1/learning/alarms/' + lecture, undefined]);
});
test('an alarm whose time has passed is dropped; a full list or a lost sign-in keeps it on the phone', async () => {
  for (const [status, waits] of [[400, false], [404, false], [409, true], [401, true], [500, true]]) {
    const phone = load();
    await phone.keepAlarm(fields('Wake up'), own);
    phone.state.answer = () => { throw new ApiError(status, 'X'); };
    await phone.sendWaitingAlarms();
    assert.equal(await phone.hasWaitingAlarms(), waits, String(status));
  }
});
test('a full alarm list does not hold back the removal that makes room', async () => {
  const phone = load();
  await phone.alarmsForPhone([saved('b', 'Gym')]);
  await phone.keepAlarm(fields('Wake up'), own);
  await phone.keepRemoval(['b']);
  phone.state.answer = call => { if (call.path.endsWith('bulk-delete')) return { deleted: 1 }; throw new ApiError(409, 'CONFLICT'); };
  assert.equal(await phone.sendWaitingAlarms(), true);
  assert.deepEqual((await phone.alarmsOnPhone()).map(alarm => alarm.label), ['Wake up']);
  phone.state.answer = () => ({ id: 'server-id' });
  await phone.sendWaitingAlarms();
  assert.equal(await phone.hasWaitingAlarms(), false);
});
test('a change made while the alarm is being sent is kept and sent to the saved alarm', async () => {
  const phone = load();
  await phone.keepAlarm(fields('Wake up'), own);
  let first = true;
  phone.state.answer = async call => {
    if (first) { first = false; await phone.keepAlarm(fields('Wake up later', { time: '08:00' }), own); }
    return { id: 'server-id' };
  };
  await phone.sendWaitingAlarms();
  assert.deepEqual(phone.calls.map(call => [call.method, call.path, call.body.label]), [['POST', '/v1/learning/alarms', 'Wake up'], ['PUT', '/v1/learning/alarms/server-id', 'Wake up later']]);
  assert.deepEqual((await phone.alarmsOnPhone()).map(alarm => [alarm.id, alarm.label]), [['server-id', 'Wake up later']]);
});
test('one account never sees the alarms of another', async () => {
  const phone = load();
  await phone.keepAlarm(fields('Mine'), own);
  phone.state.owner = 'someone-else';
  assert.deepEqual(await phone.alarmsOnPhone(), []);
  phone.state.owner = '';
  assert.deepEqual(await phone.alarmsForPhone([saved('a', 'Lecture')]).then(rows => rows.map(alarm => alarm.id)), ['a']);
});
