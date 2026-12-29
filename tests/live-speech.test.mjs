import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { typescript as ts } from './helpers/typescript.mjs';

const source = ts.transpileModule(readFileSync(new URL('../mobile/src/lib/live-speech.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function load({ platform = 'web', window: page, navigator: device = { onLine: true, userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/144.0 Safari/537.36' }, offline = false, module } = {}) {
  const exports = {}, listeners = [];
  const modules = {
    'expo-crypto': { randomUUID },
    './network-state': { isOffline: () => offline },
    'react-native': { Platform: { OS: platform }, NativeModules: { KiraDictation: module }, NativeEventEmitter: class { addListener(_name, run) { listeners.push(run); return { remove() { listeners.splice(listeners.indexOf(run), 1); } }; } } },
  };
  Function('exports', 'require', 'window', 'navigator', source)(exports, key => modules[key], page, device);
  return { ...exports, listeners };
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const heard = () => { const log = []; return { log, onText: text => log.push(text), onLevel: () => {}, onDone: text => log.push('done: ' + text), onFail: () => log.push('failed') }; };
/** A browser recogniser that the test drives by hand. */
class Fake {
  static made = [];
  static script = 'normal';
  constructor() { Fake.made.push(this); }
  start() { if (Fake.script === 'refused') setTimeout(() => { this.onerror({ error: 'network' }); this.onend(); }, 1); else if (Fake.script !== 'silent') setTimeout(() => this.onstart(), 1); }
  stop() { setTimeout(() => this.onend(), 1); }
  abort() { setTimeout(() => this.onend?.(), 1); }
  say(...parts) { this.onresult({ results: parts.map(transcript => ({ 0: { transcript } })) }); }
}
const fresh = script => { Fake.made = []; Fake.script = script; };

test('words show while talking and everything is returned once, across pauses', async () => {
  fresh('normal');
  const { startRecognizer } = load(), talk = heard();
  const speech = await startRecognizer(() => new Fake(), talk, 200);
  Fake.made[0].say('explain'); Fake.made[0].say('explain ohms law');
  assert.deepEqual(talk.log, ['Explain', 'Explain ohms law']);
  Fake.made[0].onend();
  await wait(160);
  assert.equal(Fake.made.length, 2, 'it listens again after a pause');
  Fake.made[1].say('with an example');
  speech.stop();
  await wait(10);
  assert.deepEqual(talk.log.slice(-2), ['Explain ohms law with an example', 'done: Explain ohms law with an example']);
  await wait(160);
  assert.equal(Fake.made.length, 2, 'nothing keeps listening after stop');
});
test('a refused or silent service answers null, so the ordinary recording starts', async () => {
  for (const script of ['refused', 'silent']) {
    fresh(script);
    const { startRecognizer } = load(), talk = heard();
    assert.equal(await startRecognizer(() => new Fake(), talk, 40), null);
    assert.deepEqual(talk.log, []);
  }
});
test('losing the service while talking is reported once and keeps quiet afterwards', async () => {
  fresh('normal');
  const { startRecognizer } = load(), talk = heard();
  await startRecognizer(() => new Fake(), talk, 200);
  Fake.made[0].say('first part');
  Fake.made[0].onerror({ error: 'network' }); Fake.made[0].onend();
  Fake.made[0].say('late'); await wait(160);
  assert.deepEqual(talk.log, ['First part', 'failed']);
  assert.equal(Fake.made.length, 1);
});
test('cancelling never delivers words', async () => {
  fresh('normal');
  const { startRecognizer } = load(), talk = heard();
  const speech = await startRecognizer(() => new Fake(), talk, 200);
  speech.cancel(); await wait(10); Fake.made[0].say('late');
  assert.deepEqual(talk.log, []);
});
test('a poor connection goes straight to the ordinary recording without a wait', async () => {
  for (const [name, options] of Object.entries({
    offline: { offline: true },
    'slow network': { navigator: { onLine: true, userAgent: 'Chrome', connection: { effectiveType: '2g' } } },
    'data saver': { navigator: { onLine: true, userAgent: 'Chrome', connection: { effectiveType: '4g', saveData: true } } },
  })) {
    fresh('normal');
    const speech = load({ window: { webkitSpeechRecognition: Fake }, ...options });
    assert.equal(await speech.startLiveSpeech(heard()), null, name);
    assert.equal(Fake.made.length, 0, name);
    assert.equal(speech.liveSpeechAvailable(), true, 'a bad moment does not switch it off');
  }
});
test('after a failure the next recordings do not wait for live words', async () => {
  fresh('refused');
  const speech = load({ window: { webkitSpeechRecognition: Fake } });
  assert.equal(await speech.startLiveSpeech(heard()), null);
  assert.equal(speech.liveSpeechAvailable(), false);
  assert.equal(await speech.startLiveSpeech(heard()), null);
  assert.equal(Fake.made.length, 1);
});
test('a computer records alongside, a phone and Safari use one at a time, and other browsers only record', () => {
  const page = { webkitSpeechRecognition: Fake };
  const agents = { computer: 'Mozilla/5.0 (Windows NT 10.0) Chrome/144.0 Safari/537.36', phone: 'Mozilla/5.0 (Linux; Android 15) Chrome/144.0 Mobile Safari/537.36', safari: 'Mozilla/5.0 (Macintosh) Version/19.0 Safari/605.1.15' };
  const alongside = Object.fromEntries(Object.entries(agents).map(([name, userAgent]) => [name, load({ window: page, navigator: { onLine: true, userAgent } }).recordsAlongside()]));
  assert.deepEqual(alongside, { computer: true, phone: false, safari: false });
  assert.equal(load({ window: {} }).liveSpeechAvailable(), false);
});
test('Android words come from the phone itself; a start that fails stays silent', async () => {
  const calls = [];
  const works = load({ platform: 'android', module: { start: async id => { calls.push(['start', id]); return true; }, finish: (id, cancel) => calls.push(['finish', cancel]) } });
  const talk = heard(), speech = await works.startLiveSpeech(talk), id = calls[0][1];
  works.listeners[0]({ id, kind: 'text', text: 'set an alarm', level: 0 });
  works.listeners[0]({ id: 'someone else', kind: 'text', text: 'no', level: 0 });
  speech.stop();
  works.listeners[0]({ id, kind: 'done', text: 'set an alarm for six', level: 0 });
  assert.deepEqual(talk.log, ['Set an alarm', 'done: Set an alarm for six']);
  assert.equal(works.listeners.length, 0);
  const broken = heard(), fails = load({ platform: 'android', module: { start: async id => { fails.listeners[0]({ id, kind: 'error', level: 0 }); return true; }, finish() {} } });
  assert.equal(await fails.startLiveSpeech(broken), null);
  assert.deepEqual(broken.log, []);
});
