import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createVoicePlaybackSession } from '../src/lib/voice-playback.ts';
test("pausing, resuming and replaying a completed note reuse one player and source", async () => {
  let emit, streams = 0, starts = 0, seeks = [], resets = 0;
  const loaded = { isLoaded: true, duration: 12, currentTime: 0, playing: false };
  const player = {
    currentStatus: loaded,
    addListener(_, callback) { emit = callback; return {remove() {}}; },
    play() { starts++; emit({...loaded, playing:true}); },
    pause() { emit(loaded); },
    release() { resets++; },
    setPlaybackRate() {},
    async seekTo(t) { seeks.push(t); emit({...loaded,currentTime:t}); },
  };
  const session = createVoicePlaybackSession({
    createPlayer: () => player, prepareAudio: async () => {}, onStatus() {}, onLoading() {}, onError(m) { assert.equal(m, ""); }
  });
  const source = async () => { streams++; return 'file:///note'; };
  await session.toggle(source);
  await session.toggle(source);
  await session.toggle(source);
  emit({...loaded, didJustFinish:true, currentTime:12});
  await session.toggle(source);
  assert.equal(starts, 3);
  assert.deepEqual(seeks, [0]);
  assert.equal(streams, 1);
  assert.equal(resets, 0);
  session.dispose();
  assert.equal(resets, 1);
});
