import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { typescript as ts } from './helpers/typescript.mjs';
import { hookRenderer, virtualClock } from './helpers/hook-renderer.mjs';

function fixture({ loaded = true, seek, late = false, ...props } = {}) {
  const host = hookRenderer(), clock = virtualClock(), calls = [], retries = [];
  const status = { isLoaded: loaded, isBuffering: false, currentTime: 5, duration: 60, playing: false, didJustFinish: false, playbackState: loaded ? 'readyToPlay' : 'loading' };
  const player = { loop: false, play: () => calls.push('play'), pause: () => calls.push('pause'), seekTo: async value => { calls.push(['seek', value]); await seek?.(value); if (!late) status.currentTime = value; }, setPlaybackRate: value => calls.push(['rate', value]) };
  const mocks = {
    react: host.react, 'react/jsx-runtime': { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', ActivityIndicator: 'ActivityIndicator' }, '@expo/vector-icons': { Ionicons: 'Icon' },
    'expo-audio': { setAudioModeAsync:async mode=>calls.push(['mode',mode.shouldPlayInBackground,mode.interruptionMode]), useAudioPlayer: (url, options) => { assert.equal(url, 'https://private.invalid/audio?access=synthetic'); assert.equal(options.downloadFirst, false); return player; }, useAudioPlayerStatus: () => status },
    '@/src/lib/appearance': { useAppearance: () => ({ theme: { font: {} } }) }, './lesson-artwork':{LessonArtwork:'LessonArtwork'}, './playback-slider': { PlaybackSlider: 'Slider' }, './skeleton': { InlineLoading: 'InlineLoading' },
  };
  const exports = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL('../mobile/src/components/audiobook-player.tsx', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText,
    { exports, module: { exports }, require: name => { if (!(name in mocks)) throw Error('Missing mock ' + name); return mocks[name]; }, setTimeout: clock.schedule, clearTimeout: clock.cancel });
  let tree;
  const flatten = node => Array.isArray(node) ? node.flatMap(flatten) : node && typeof node === 'object' ? [node, ...flatten(node.props?.children)] : [];
  const render = () => host.render(() => tree = exports.AudiobookPlayer({ url: 'https://private.invalid/audio?access=synthetic', onRetry: () => retries.push(true), ...props }));
  const nodes = () => flatten(tree), by = label => nodes().find(n => n.props?.accessibilityLabel === label);
  const settle = async () => { for (let n = 0; n < 5; n++) { await clock.advance(0); render(); } };
  render(); return { status, player, calls, retries, by, nodes, render, settle, clock, unmount: host.unmount, slider: () => nodes().find(n => n.type === 'Slider') };
}

test('audio play, pause, bounded skips, scrub, repeat and speed use the live player', async () => {
  const h = fixture();
  h.by('Play audio').props.onPress(); await h.settle(); assert.equal(h.calls.at(-1), 'play');
  h.status.playing = true; h.render(); h.by('Pause audio').props.onPress(); await h.settle(); assert.equal(h.calls.at(-1), 'pause');
  h.by('Back 15 seconds').props.onPress(); await h.settle(); assert.deepEqual(h.calls.at(-1), ['seek', 0]);
  await h.clock.advance(350); h.render(); h.status.currentTime = 58; h.render(); h.by('Forward 15 seconds').props.onPress(); await h.settle(); assert.deepEqual(h.calls.at(-1), ['seek', 60]);
  h.slider().props.onPreview(23); h.render(); assert.equal(h.slider().props.value, 23);
  h.slider().props.onSeek(23); await h.settle(); assert.deepEqual(h.calls.at(-1), ['seek', 23]);
  h.by('Repeat audio').props.onPress(); await h.settle(); assert.equal(h.player.loop, true); assert.equal(h.by('Turn repeat off').props.accessibilityState.selected, true);
  h.by('Turn repeat off').props.onPress(); await h.settle(); assert.equal(h.player.loop, false);
  for (const [before, after] of [[1, 1.25], [1.25, 1.5], [1.5, 2], [2, 1]]) {
    h.by(`Playback speed ${before} times. Change speed`).props.onPress(); await h.settle(); assert.deepEqual(h.calls.at(-1), ['rate', after]);
  }
  assert.equal(h.nodes().some(n => /download/i.test(n.props?.accessibilityLabel ?? '')), false); h.unmount();
});

test('completed audio restarts at zero before replay, and duplicate pending seeks are ignored', async () => {
  let finish; const h = fixture({ seek: () => new Promise(resolve => finish = resolve) });
  h.status.didJustFinish = true; h.status.currentTime = 60; h.render();
  h.by('Play audio').props.onPress(); h.by('Play audio').props.onPress(); h.render();
  assert.deepEqual(h.calls, [['seek', 0]]); assert.equal(h.by('Play audio').props.disabled, true);
  finish(); await h.settle(); assert.deepEqual(h.calls, [['seek', 0], 'play']); h.unmount();
});

test('unloaded audio disables controls, recovers when loaded, and offers a signed-link retry after a stall', async () => {
  const h = fixture({ loaded: false });
  assert.equal(h.by('Play audio').props.disabled, true); assert.equal(h.slider().props.disabled, true);
  h.by('Play audio').props.onPress(); assert.equal(h.calls.length, 0);
  await h.clock.advance(15000); h.render(); assert.ok(h.by('Retry audio'));
  h.by('Retry audio').props.onPress(); assert.equal(h.retries.length, 1);
  h.status.isLoaded = true; h.render(); h.render(); assert.equal(h.by('Retry audio'), undefined); assert.equal(h.by('Play audio').props.disabled, false);
  h.unmount(); assert.equal(h.clock.timers.size, 0);
});

test('playback failures are visible and chapter controls invoke real callbacks', async () => {
  const chapter = [], h = fixture({ chapter: 'Chapter 2 of 3', onPrevious: () => chapter.push(1), onNext: () => chapter.push(3), seek: async () => { throw Error('Source expired'); } });
  h.by('Previous chapter').props.onPress(); h.by('Next chapter').props.onPress(); assert.deepEqual(chapter, [1, 3]);
  h.slider().props.onSeek(20); await h.settle(); assert.ok(h.by('Retry audio')); assert.equal(h.by('Play audio').props.disabled, true); h.unmount();
  const first = fixture({ chapter: 'Chapter 1 of 2', onNext() {} }); assert.equal(first.by('Previous chapter').props.disabled, true); first.unmount();
});

test('lessons configure background playback and lock screen controls without disclosing the signed stream',async()=>{
 const h=fixture({title:'Lesson',artist:'Ada',album:'Physics'});
 const controls=[];
 h.player.setActiveForLockScreen=(...args)=>controls.push(args);
 h.player.clearLockScreenControls=()=>controls.push('cleared');
 h.by('Play audio').props.onPress();await h.settle();
 assert.deepEqual(h.calls,[['mode',true,'doNotMix'],'play']);
 const [active,metadata,options]=controls[0];assert.equal(active,true);assert.equal(metadata.artist,'Ada');
 assert.equal(options.showSeekForward,true);assert.equal(options.showSeekBackward,true);
 assert.doesNotMatch(JSON.stringify(controls),/access=|private.invalid/);
 h.unmount();assert.equal(controls.at(-1),'cleared');assert.equal(h.calls.at(-1)[1],false);
});
test('rapid audiobook taps preserve the final queued seek while a native seek is busy',async()=>{
 const waits=[],h=fixture({title:'Lesson',seek:()=>new Promise(resolve=>waits.push(resolve))});
 const art=h.nodes().find(n=>n.type==='LessonArtwork');
 art.props.onSeek(15);art.props.onSeek(25);art.props.onSeek(35);
 assert.deepEqual(h.calls,[['seek',15]]);
 waits.shift()();await h.settle();assert.deepEqual(h.calls,[['seek',15],['seek',35]]);
 waits.shift()();await h.settle();h.unmount();
});

test('a slider move during a jump of the buttons is carried out afterwards', async () => {
  const waiting = []; const h = fixture({ seek: () => new Promise(resolve => waiting.push(resolve)) });
  h.by('Forward 15 seconds').props.onPress(); h.render();
  assert.equal(h.by('Forward 15 seconds').props.disabled, true); assert.equal(h.slider().props.disabled, false);
  h.slider().props.onSeek(31); h.slider().props.onSeek(32); h.render(); assert.deepEqual(h.calls, [['seek', 20]]);
  waiting.shift()(); await h.settle(); assert.deepEqual(h.calls, [['seek', 20], ['seek', 32]]);
  waiting.shift()(); await h.settle(); assert.equal(h.by('Forward 15 seconds').props.disabled, false); h.unmount();
});
test('Studio seeks and restores speed before playing, with one advance per completion',async()=>{
  let advances=0, stops=0;const progress=[];
  const h=fixture({studio:true,chapter:'Part 3 of 5',initialSeconds:18.5,initialSpeed:1.5,autoPlay:true,
    onPlayback:(...values)=>progress.push(values),continueOnEnd:true,onNext:()=>advances++,onStop:()=>stops++});
  await h.settle();
  assert.deepEqual(h.calls,[['seek',18.5],['rate',1.5],'play']);
  h.status.playing=true;h.status.currentTime=23;h.render();
  assert.deepEqual(progress.at(-1),[23,60,1.5,true,false]);
  assert.ok(h.by('Next part'));
  h.by('Stop audio').props.onPress();assert.equal(stops,1);
  h.status.playing=false;h.status.didJustFinish=true;h.render();await h.settle();
  assert.equal(advances,1);h.unmount();
});

test('switching lessons during a resume seek prevents orphaned playback',async()=>{
  let finish;const h=fixture({studio:true,autoPlay:true,initialSeconds:12,seek:()=>new Promise(resolve=>finish=resolve)});
  h.unmount();finish();await h.clock.advance(0);
  assert.deepEqual(h.calls,[['seek',12]]);
});

test('a jump shows its goal at once and the next press counts from there, also while the player still reports the old place',async()=>{
  const h=fixture({late:true});
  h.by('Forward 15 seconds').props.onPress();await h.settle();
  assert.equal(h.slider().props.value,20);
  h.by('Forward 15 seconds').props.onPress();await h.settle();
  assert.deepEqual(h.calls,[['seek',20],['seek',35]]);assert.equal(h.slider().props.value,35);
  // A late report from before the jump changes nothing. The first one after it is believed.
  h.status.currentTime=20;h.render();h.render();assert.equal(h.slider().props.value,35);
  await h.clock.advance(350);h.render();assert.equal(h.slider().props.value,35);
  h.status.currentTime=35.5;h.render();h.render();assert.equal(h.slider().props.value,35.5);
  // A player that never arrives does not keep the line at the goal for ever.
  h.by('Back 15 seconds').props.onPress();await h.settle();assert.equal(h.slider().props.value,20.5);
  await h.clock.advance(350);h.render();await h.clock.advance(1200);h.render();assert.equal(h.slider().props.value,35.5);
  h.unmount();assert.equal(h.clock.timers.size,0);
});
test('a place chosen before the first play is played instead of the saved one',async()=>{
  const h=fixture({initialSeconds:18,initialSpeed:1.5});
  h.slider().props.onSeek(40);await h.settle();
  h.by('Play audio').props.onPress();await h.settle();
  assert.deepEqual(h.calls,[['seek',40],['rate',1.5],'play']);h.unmount();
});
