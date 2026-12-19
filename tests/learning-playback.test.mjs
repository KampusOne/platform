import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {typescript as ts} from './helpers/typescript.mjs';
import {hookRenderer,virtualClock} from './helpers/hook-renderer.mjs';

function moduleAt(name,mocks={},globals={}){
 const source=readFileSync(new URL('../mobile/src/'+name,import.meta.url),'utf8');
 const exports={};
 runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,
  {exports,require:key=>{if(!(key in mocks))throw Error('Missing '+key);return mocks[key]},...globals});
 return exports;
}
const play=moduleAt('lib/learning-playback.ts');
const jsx=(type,props)=>({type,props});
const event=(x,y=130)=>({nativeEvent:{pageX:x,pageY:y,locationX:x}});
function gestures(){
 const host=hookRenderer(),clock=virtualClock(),calls=[];
 let now=0;const advance=clock.advance;clock.advance=delay=>{now+=delay;return advance(delay)};
 const {LessonGestures}=moduleAt('components/lesson-gestures.tsx',{
   react:host.react,'react/jsx-runtime':{jsx,jsxs:jsx},
   'react-native':{Platform:{OS:'android'},StyleSheet:{absoluteFill:{}},View:'View',Text:'Text'},
   '@/src/lib/learning-playback':play
 },{Date:{now:()=>now},setTimeout:clock.schedule,clearTimeout:clock.cancel});
 // Deliberately never report the new position before another tap.
 const props=host.render(()=>LessonGestures({position:56,duration:100,rate:1.5,playing:true,
   onSeek:t=>calls.push(t),onTap:()=>calls.push('controls'),onSwipeUp:()=>calls.push('landscape'),
   onSwipeDown:()=>calls.push('portrait'),onRate:r=>calls.push('speed '+r)})).props;
 props.onLayout({nativeEvent:{layout:{width:320}}});
 return {calls,clock,props,tap:x=>{props.onResponderGrant(event(x));props.onResponderRelease(event(x))},unmount:host.unmount};
}
test('each additional tap seeks five more seconds while playback updates lag, within both ends', async()=>{
 const h=gestures();
 h.tap(260);assert.equal(h.calls.length,0);
 for(let n=0;n<9;n++)h.tap(260);
 assert.deepEqual(h.calls,[61,66,71,76,81,86,91,96,100]);
 h.tap(25);h.tap(25);assert.equal(h.calls.at(-1),95);
 await h.clock.advance(650);h.tap(25);await h.clock.advance(315);assert.equal(h.calls.at(-1),'controls');
 assert.equal(play.seekBurst(play.seekBurst(null,-1,1,4,60),-1,180,4,60).target,0);
 h.unmount();assert.equal(h.clock.timers.size,0);
});
test('holding temporarily speeds playback, swiping switches modes without seeking and cancellation restores the previous speed',async()=>{
 const h=gestures();
 h.props.onResponderGrant(event(200));await h.clock.advance(400);
 h.props.onResponderRelease(event(200,220));assert.deepEqual(h.calls,['speed 2','speed 1.5','portrait']);
 h.props.onResponderGrant(event(50));h.props.onResponderMove(event(50,65));await h.clock.advance(400);
 h.props.onResponderRelease(event(50,65));assert.equal(h.calls.at(-1),'landscape');
 h.props.onResponderGrant(event(50));await h.clock.advance(400);h.props.onResponderTerminate(event(50));
 assert.deepEqual(h.calls.slice(-2),['speed 2','speed 1.5']);
 h.unmount();assert.equal(h.clock.timers.size,0);
});
test('the floating notebook stays reachable and only the bottom bin dismisses it',()=>{
 assert.equal(play.notePosition(-200,850,320,680,40,20).left,0);
 assert.equal(play.notePosition(500,30,320,680,40,20).top,40);
 assert.equal(play.notePosition(138,593,320,680,40,20).remove,true);
 assert.equal(play.notePosition(8,593,320,680,40,20).remove,false);
 assert.equal(play.playbackTime(3724),'1:02:04');
 assert.equal(play.playbackTime(NaN),'0:00');
});

test('portrait detection ignores missing track information and invalid metadata',()=>{
  assert.equal(play.videoShape(1080,1920),'portrait');
  assert.equal(play.videoShape(1920,1080),'landscape');
  for (const arg of [undefined,0,-1,NaN,Infinity]) assert.equal(play.videoShape(1080,arg),undefined);
});

test('seeking suppresses stale progress briefly and follows real playback once it settles',()=>{
  const pending={target:70,at:500};
  assert.equal(play.lessonPosition(10,300,pending,650).position,70);
  const reached=play.lessonPosition(70.25,300,pending,680);
  assert.equal(reached.position,70.25);assert.equal(reached.pending,null);
  const failed=play.lessonPosition(12.6,300,pending,1620);
  assert.equal(failed.position,12.6);assert.equal(failed.pending,null);
  assert.equal(play.lessonPosition(999,200,null,650).position,200);
});

test('native video samples drive the timeline even when synchronous player properties lag',async()=>{
  const host=hookRenderer(),clock=virtualClock(),events={},samples=[],transport={current:null};
  const player={status:'loading',playing:false,currentTime:0,duration:NaN,availableVideoTracks:[],
    addListener(event,callback){events[event]=callback;return{remove:()=>delete events[event]};}};
  const {LessonSurface}=moduleAt('components/lesson-surface.tsx',{
    react:host.react,'react/jsx-runtime':{jsx,jsxs:jsx},
    'expo-video':{VideoView:'VideoView',useVideoPlayer:(_url,setup)=>{setup(player);return player;}},
    'expo-screen-capture':{usePreventScreenCapture(){}},'react-native-webview':{WebView:'WebView'},
    '@/src/lib/learning-playback':play,
  },{setTimeout:clock.schedule,clearTimeout:clock.cancel});
  const file=LessonSurface({kind:'file',url:'https://example.invalid/video.mp4',transport,report:s=>samples.push(s)});
  const video=host.render(()=>file.type(file.props));
  assert.equal(video.props.contentFit,'contain');
  assert.ok(player.timeUpdateEventInterval>0 && player.timeUpdateEventInterval<=0.25);
  events.sourceLoad({duration:120,availableVideoTracks:[{size:{width:720,height:1280}}]});
  events.statusChange({status:'readyToPlay'});
  events.playingChange({isPlaying:true});
  events.timeUpdate({currentTime:36.42});
  assert.equal(samples.at(-1).position,36.42);
  assert.equal(samples.at(-1).duration,120);
  assert.equal(samples.at(-1).shape,'portrait');
  assert.ok(samples.at(-1).playing);
  events.playingChange({isPlaying:false});
  transport.current.seek(70);
  assert.equal(player.currentTime,70);
  player.currentTime=69.82;
  await clock.advance(1200);
  assert.equal(samples.at(-1).position,69.82);
  events.playToEnd();
  assert.equal(samples.at(-1).position,120);
  assert.equal(samples.at(-1).playing,false);
  transport.current.seek(0);
  host.unmount();
  assert.equal(transport.current,null);
  assert.equal(Object.keys(events).length,0);
  assert.equal(clock.timers.size,0);
});

test("the native video track uses the rendered width, previews freely and commits one seek on release", () => {
  const host=hookRenderer(),calls=[];
  const {VideoTimeline}=moduleAt('components/video-timeline.tsx',{
    react:host.react,'react/jsx-runtime':{jsx,jsxs:jsx},
    'react-native':{View:'View'}, '@/src/lib/learning-playback':play,
  });
  const props=host.render(()=>VideoTimeline({duration:90,value:6,
    onPreview:value=>calls.push(["preview",value]),
    onSeek:value=>calls.push(["seek",value])})).props;
  assert.equal(props.onStartShouldSetResponder(), false);
  props.onLayout({nativeEvent:{layout:{width:300}}});
  props.onResponderGrant(event(100));props.onResponderMove(event(320));props.onResponderRelease(event(200));
  assert.deepEqual(calls, [["preview",30],["preview",90],["preview",null],["seek",60]]);
  props.onResponderGrant(event(160));props.onResponderTerminate();
  assert.deepEqual(calls.at(-1),["preview",null]);
  props.onAccessibilityAction({nativeEvent:{actionName:"decrement"}});
  assert.deepEqual(calls.at(-1),["seek",1]);
  host.unmount();
});
