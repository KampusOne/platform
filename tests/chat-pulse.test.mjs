import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
const ts = createRequire(new URL('../server/package.json', import.meta.url))('typescript');
const load = (file, globals = {}, mocks = {}) => { const exports = {}; runInNewContext(ts.transpileModule(readFileSync(new URL('../mobile/src/lib/' + file, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports, module: { exports }, require: name => mocks[name], Math, JSON, Map, Set, ...globals }); return exports; };
function clock() {
  let now = 1_000_000, next = 0; const timers = new Map();
  class Time extends Date { static now() { return now; } }
  return { Date: Time, setTimeout: (run, delay) => { timers.set(++next, { run, at: now + delay }); return next; }, clearTimeout: id => timers.delete(id), async advance(ms) { const end = now + ms; for (;;) { const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0]; if (!due) break; timers.delete(due[0]); now = due[1].at; due[1].run(); for (let i = 0; i < 12; i++) await Promise.resolve(); } now = end; } };
}
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

test('a chat asks far less often once the live channel is open, and looks at once when the server says so', async () => {
  const time = clock(), { startPulse, pulsePace } = load('typing-pulse.ts', time); let live = false, calls = [], answer = { typing: [], stamp: 'a' }, shown = [];
  const pulse = startPulse(async typing => { calls.push(typing); return answer; }, people => shown.push(people.length), () => undefined, () => pulsePace(live, true));
  await settle(); await time.advance(24_000); assert.ok(calls.length >= 14, 'without the channel it looks every 1.6 seconds'); calls = [];
  live = true; await time.advance(180_000); assert.ok(calls.length <= 9, 'with the channel it rests: ' + calls.length);
  calls = []; answer = { typing: [{ display_name: 'Ada', avatar_url: null }], stamp: 'a' }; pulse.look(); await settle(); assert.equal(calls.length, 1); assert.equal(shown.at(-1), 1);
  answer = { typing: [], stamp: 'a' }; pulse.look(); await settle(); assert.equal(shown.at(-1), 0);
  calls = []; pulse.onTyping('hello'); await settle(); assert.deepEqual(calls, [true], 'my own typing is told at once'); await time.advance(2800); assert.ok(calls.includes(false), 'and taken back when I stop');
  pulse.stop(); calls = []; await time.advance(600_000); assert.equal(calls.length, 0);
});
test('a typing signal reaches only the chat it belongs to', () => {
  const { onTypingSignal, tellTyping } = load('typing-signals.ts'); let a = 0, b = 0; const off = onTypingSignal('a', () => a++); onTypingSignal('b', () => b++);
  tellTyping('a'); tellTyping('c'); assert.deepEqual([a, b], [1, 0]); off(); tellTyping('a'); assert.deepEqual([a, b], [1, 0]);
});
test('events leave the phone together, with their age, and never for another account', async () => {
  const time = clock(), sent = []; let revision = 1;
  const { recordActivityEvent, sendActivity } = load('activity-events.ts', { ...time, document: undefined }, { 'react-native': { Platform: { OS: 'android' } }, 'expo-crypto': { randomUUID: () => 'id' }, './api': { api: async (path, init) => { sent.push({ path, ...JSON.parse(init.body) }); } }, './device-cache': { getDeviceCacheRevision: () => revision } });
  recordActivityEvent('screen_view', { screen: 'feed' }); await time.advance(12_000); recordActivityEvent('screen_view', { screen: 'map' }); assert.equal(sent.length, 0);
  await time.advance(9000); assert.equal(sent.length, 1); assert.equal(sent[0].path, '/v1/student/events/batch'); assert.deepEqual(sent[0].events.map(item => [item.event.screen, item.ago]), [['feed', 20], ['map', 8]]);
  for (let i = 0; i < 25; i++) recordActivityEvent('ui_interaction', { screen: 'feed', action: 'like_post' }); assert.equal(sent.length, 2); assert.equal(sent[1].events.length, 25);
  recordActivityEvent('screen_view', { screen: 'feed' }); revision = 2; sendActivity(); assert.equal(sent.length, 2, 'signed out: dropped');
  recordActivityEvent('screen_view', { screen: 'today' }); sendActivity(); assert.deepEqual(sent[2].events.map(item => item.event.screen), ['today']);
});
