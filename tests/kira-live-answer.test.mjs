import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveFeed, readLiveAnswer } from '../mobile/src/lib/live-answer.ts';

const lines = events => events.map(event => JSON.stringify(event) + '\n').join('');
function pieces(text, size) {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({ start(controller) { for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.slice(at, at + size)); controller.close(); } }));
}
const failure = ({ httpStatus, error }) => Object.assign(Error(error.message), { status: httpStatus, code: error.code });

test('an answer is read as it arrives, however the network cuts it', async () => {
  const events = [{ t: 'wait' }, { t: 'note', v: 'Checking campus events' }, { t: 'text', v: 'Naïve ₦5,000 – ' }, { t: 'text', v: 'x² + y²' }, { t: 'done', v: { requestId: 'a', text: 'saved' } }];
  for (const size of [1, 3, 7, 4096]) {
    const seen = [];
    const result = await readLiveAnswer(pieces(lines(events), size), event => seen.push(event), failure);
    assert.deepEqual(result, { requestId: 'a', text: 'saved' });
    assert.deepEqual(seen, events.slice(0, -1));
  }
});
test('a platform without streams still gets the whole answer', async () => {
  const seen = [];
  const result = await readLiveAnswer({ body: null, text: async () => lines([{ t: 'text', v: 'Hi' }, { t: 'done', v: { ok: true } }]) }, event => seen.push(event.t), failure);
  assert.deepEqual([result, seen], [{ ok: true }, ['text']]);
});
test('a lost connection is reported as a network failure, so the same request is checked again', async () => {
  await assert.rejects(readLiveAnswer(pieces(lines([{ t: 'text', v: 'Half an ans' }]), 5), () => {}, failure), /Network request failed/);
});
test('a refused request keeps its own status and message', async () => {
  await assert.rejects(readLiveAnswer(pieces(lines([{ t: 'wait' }, { t: 'failed', v: { httpStatus: 429, error: { code: 'RATE_LIMITED', message: 'Chat limit reached' } } }]), 9), () => {}, failure), { status: 429, message: 'Chat limit reached' });
});
test('the preview is refreshed in steps, starts again after a lookup and empties when it is done', () => {
  const waiting = [], shown = [];
  const feed = createLiveFeed(run => waiting.push(run));
  const stop = feed.subscribe(() => shown.push(feed.get()));
  const refresh = () => waiting.splice(0).forEach(run => run());
  feed.push({ t: 'text', v: 'Let me ' }); feed.push({ t: 'text', v: 'check' });
  assert.equal(waiting.length, 1);
  assert.equal(feed.get().text, '');
  refresh();
  assert.equal(feed.get().text, 'Let me check');
  feed.push({ t: 'restart' }); feed.push({ t: 'note', v: 'Checking the marketplace' }); refresh();
  assert.deepEqual(feed.get(), { text: '', note: 'Checking the marketplace' });
  feed.push({ t: 'text', v: 'Two laptops' }); refresh();
  assert.deepEqual(feed.get(), { text: 'Two laptops', note: '' });
  feed.push({ t: 'text', v: ' more' }); feed.clear();
  assert.deepEqual(feed.get(), { text: '', note: '' });
  refresh();
  assert.deepEqual(feed.get(), { text: '', note: '' });
  assert.equal(shown.length, 4);
  stop();
});
