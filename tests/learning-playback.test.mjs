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
function gestures(options={}){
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
   onSwipeDown:()=>calls.push('portrait'),onRate:r=>calls.push('speed '+r),...options})).props;
 props.onLayout({nativeEvent:{layout:{width:320}}});
 return {calls,clock,props,tap:x=>{props.onResponderGrant(event(x));props.onResponderRelease(event(x))},unmount:host.unmount};
}
test('inline gestures leave horizontal swipes to the carousel and cancel pending tap or hold',async()=>{
 const h=gestures({allowParentScroll:true,onSwipeUp:undefined,onSwipeDown:undefined});
 assert.equal(h.props.onResponderGrant(event(280)),false);
 assert.equal(h.props.onResponderTerminationRequest(),true);
 h.props.onResponderMove(event(42));
 h.props.onResponderTerminate(event(42));await h.clock.advance(600);
 assert.deepEqual(h.calls,[]);
 h.tap(280);h.tap(280);
 assert.deepEqual(h.calls,[61]);
 h.unmount();
});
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
  events.statusChange({status:'readyToPlay'});
  player.duration=119;
  events.timeUpdate({currentTime:.2});
  assert.equal(samples.at(-1).duration,119,'a late native duration activates seeking');
  player.duration=NaN;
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

test('the Android scrubber tracks an offset rail across child touch targets and commits once',()=>{
 const host=hookRenderer(),preview=[],seek=[];
 const {VideoTimeline}=moduleAt('components/video-timeline.tsx',{
   react:host.react,'react/jsx-runtime':{jsx,jsxs:jsx},'react-native':{View:'View'},
   '@/src/lib/learning-playback':play,
 });
 const render=duration=>host.render(()=>VideoTimeline({duration,value:3,onPreview:v=>preview.push(v),onSeek:v=>seek.push(v)})).props;
 const initial=render(0);
 initial.onLayout({nativeEvent:{layout:{width:240}}});
 assert.equal(initial.onStartShouldSetResponder(),false);
 const timeline=render(120);
 assert.equal(timeline.onStartShouldSetResponder(),true);
 assert.equal(timeline.onResponderGrant({nativeEvent:{pageX:68,locationX:20}}),true);
 timeline.onResponderMove({nativeEvent:{pageX:168,locationX:8}});
 timeline.onResponderRelease({nativeEvent:{pageX:228,locationX:0}});
 assert.deepEqual(preview,[10,60,null]);assert.deepEqual(seek,[90]);
 timeline.onAccessibilityAction({nativeEvent:{actionName:'decrement'}});
 assert.deepEqual(seek,[90,0]);host.unmount();
});

test("window protection follows viewer visibility and releases on deactivation, navigation and unmount",()=>{
 const host=hookRenderer(), calls=[];
 let focused=true;
 const {useLearningCapture}=moduleAt('lib/learning-capture.ts',{
   react:{...host.react,useId:()=>"-1"},
   "expo-router":{useFocusEffect:fn=>host.react.useEffect(()=>focused?fn():undefined,[fn,focused])},
   "expo-screen-capture":{
     preventScreenCaptureAsync:async key=>calls.push(["protect",key]),
     allowScreenCaptureAsync:async key=>calls.push(["release",key]),
   }
 });
 const render=playing=>host.render(()=>useLearningCapture("tutorial-player",playing));
 render(false);assert.equal(calls.length,0);
 render(true);render(true);render(false);
 focused=false;render(true);focused=true;render(true);
 focused=false;render(true);focused=true;render(true);host.unmount();
 assert.deepEqual(calls.map(([action])=>action),["protect","release","protect","release","protect","release"]);
 assert.ok(calls.every(([,key])=>key==="tutorial-player-1"));
});

test("tutorial transport accepts rapid seeks, controls, and scrubs in inline and both full-screen layouts",()=>{
 const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x?.props?[x,...flatten(x.props.children)]:[];
 for (const mode of ["inline","portrait","landscape"]) {
   const host=hookRenderer(),clock=virtualClock(),calls=[],protection=[];
   const {TutorialPlayer}=moduleAt('components/tutorial-player.tsx',{
     react:host.react,'react/jsx-runtime':{jsx,jsxs:jsx},
     "react-native":{StyleSheet:{absoluteFill:{},create:x=>x},View:'View',Text:'Text',Pressable:'Pressable',BackHandler:{addEventListener:()=>({remove(){}})}},
     "expo-router":{Stack:{Screen:"Screen"},useFocusEffect:fn=>host.react.useEffect(fn,[fn])},
     "@expo/vector-icons":{Ionicons:"Icon"},"@/src/lib/learning-playback":play,
     "@/src/lib/learning-capture":{useLearningCapture:(_,v)=>protection.push(v)},
     "@/src/lib/foreground-usage":{reportPlayingLesson:()=>undefined},
     "@/src/lib/appearance":{useAppearance:()=>({theme:{font:{}}})},
     "./lesson-gestures":{LessonGestures:"TouchPlane"},"./lesson-surface":{LessonSurface:"Video"},
     "./video-timeline":{VideoTimeline:"Timeline"},"./skeleton":{InlineLoading:"Loading"}
   },{setTimeout:clock.schedule,clearTimeout:clock.cancel});
   const props={url:'https://invalid.example/private',kind:'file',mode,label:'Lecture',setMode:()=>{}};
   const render=()=>flatten(host.render(()=>TutorialPlayer(props)));
   const media=render().find(n=>n.type==="Video").props;
   media.transport.current={seek:t=>calls.push(t),pause:()=>calls.push('pause'),play:()=>calls.push('play')};
   assert.equal(protection.at(-1),true,"the first frame must already be protected");
   render().find(n=>n.props.accessibilityLabel==="Play video").props.onPress();
   assert.equal(calls.pop(),"play","play is available before metadata arrives");
   media.report({playing:true,duration:100,position:12,status:'ready'});
   const controls=render().find(n=>n.type==="TouchPlane");
   assert.equal(protection.at(-1),true);
   const button=name=>flatten(controls).find(n=>n.props.accessibilityLabel===name).props;
   const forward=button("Forward five seconds");
   forward.onPress();forward.onPress();controls.props.onSeek(27);
   button("Pause video").onPress();
   media.report({playing:false,duration:100,position:27,status:'ready'});
   const tree=render(),rail=tree.find(n=>n.type==="Timeline");
   assert.equal(protection.at(-1),true,"paused lessons still display protected frames");
   rail.props.onPreview(83);rail.props.onSeek(83);
   tree.find(n=>n.props.accessibilityLabel==="Play video").props.onPress();
   assert.deepEqual(calls,[17,22,27,"pause",83,"play"]);
   host.unmount();
 }
});

test("metadata stalls preserve play, recover once and renew expired access without losing position",async()=>{
 let now=1000,renewed=0;
 const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x?.props?[x,...flatten(x.props.children)]:[];
 const mode="inline"; {
   const host=hookRenderer(),clock=virtualClock(),calls=[],protection=[];
   const {TutorialPlayer}=moduleAt('components/tutorial-player.tsx',{
     react:host.react,'react/jsx-runtime':{jsx,jsxs:jsx},
     "react-native":{StyleSheet:{absoluteFill:{},create:x=>x},View:'View',Text:'Text',Pressable:'Pressable',BackHandler:{addEventListener:()=>({remove(){}})}},
     "expo-router":{Stack:{Screen:"Screen"},useFocusEffect:fn=>host.react.useEffect(fn,[fn])},
     "@expo/vector-icons":{Ionicons:"Icon"},"@/src/lib/learning-playback":play,
     "@/src/lib/learning-capture":{useLearningCapture:(_,v)=>protection.push(v)},
     "@/src/lib/foreground-usage":{reportPlayingLesson:()=>undefined},
     "@/src/lib/appearance":{useAppearance:()=>({theme:{font:{}}})},
     "./lesson-gestures":{LessonGestures:"TouchPlane"},"./lesson-surface":{LessonSurface:"Video"},
     "./video-timeline":{VideoTimeline:"Timeline"},"./skeleton":{InlineLoading:"Loading"}
   },{setTimeout:clock.schedule,clearTimeout:clock.cancel,AbortController,Date:{now:()=>now}});
   const props={url:'https://invalid.example/private',kind:'file',mode,label:'Lecture',setMode:()=>{}};
   const render=()=>flatten(host.render(()=>TutorialPlayer(props)));

   props.refreshFile=async()=>{renewed++;return "https://invalid.example/fresh";};
   const source=()=>render().find(x=>x.type==="Video")?.props;
   const transport={play:()=>calls.push("play"),pause:()=>calls.push("pause"),rate:()=>{},seek:x=>calls.push(x)};
   const media=source();
   media.transport.current=transport;
   await clock.advance(20000);
   assert.equal(source().alternate,false,"paused until user opts into playback");
   render().find(n=>n.props.accessibilityLabel==="Play video").props.onPress();
   render();
   for(let loaded=1;loaded<=4;loaded++){
     // A slow network still brings bytes. The player waits instead of starting again.
     media.report({playing:false,position:0,duration:200,buffered:loaded,status:"loading"});
     render();await clock.advance(15000);
     assert.equal(source().alternate,false,"arriving bytes count as progress");
   }
   await clock.advance(20001);
   const fallback=source();
   assert.equal(fallback.alternate,true);
   assert.equal(calls.at(-1),"play");
   fallback.report({playing:true,position:23,duration:200,status:"ready"});
   render();
   now+=95000;
   fallback.report({playing:false,position:0,duration:0,status:"error"});
   render();
   await clock.advance(1);
   render();await clock.advance(1);
   const next=source();
   assert.equal(next.url,"https://invalid.example/fresh");
   assert.equal(renewed,1);
   next.report({playing:false,position:0,duration:200,status:"ready"});
   render();
   assert.ok(calls.includes(23));
   assert.equal(calls.at(-1),"play");
   host.unmount();
 }
});

test('quality switch uses an actual authorized variant, preserves playhead, and counts only advancing playback',async()=>{
 const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x?.props?[x,...flatten(x.props.children)]:[];
 const host=hookRenderer(),clock=virtualClock(),calls=[],grants=[];let views=0;
 const {TutorialPlayer}=moduleAt('components/tutorial-player.tsx',{
    react:host.react,'react/jsx-runtime':{jsx,jsxs:jsx},
    'react-native':{StyleSheet:{absoluteFill:{},create:x=>x},View:'View',Text:'Text',Pressable:'Pressable',ActivityIndicator:'Spinner',BackHandler:{addEventListener:()=>({remove(){}})}},
    'expo-router':{Stack:{Screen:'Screen'},useFocusEffect:fn=>host.react.useEffect(fn,[fn])},
    '@expo/vector-icons':{Ionicons:'Icon'},'@/src/lib/learning-playback':play,'@/src/lib/learning-capture':{useLearningCapture:()=>"ready"},
    '@/src/lib/foreground-usage':{reportPlayingLesson:()=>undefined},'@/src/lib/appearance':{useAppearance:()=>({theme:{font:{}}})},
    './lesson-gestures':{LessonGestures:'TouchPlane'},'./lesson-surface':{LessonSurface:'Video'},'./video-timeline':{VideoTimeline:'Timeline'},'./skeleton':{InlineLoading:'Loading'}
 },{setTimeout:clock.schedule,clearTimeout:clock.cancel,AbortController});
 const props={url:'https://private.invalid/original',kind:'file',mode:'inline',label:'Lecture',setMode(){},onRetry(){},qualities:[480,720],onQualifiedView:()=>views++,selectQuality:async q=>{grants.push(q);return 'https://private.invalid/'+q}};
 const render=()=>flatten(host.render(()=>TutorialPlayer(props))),source=()=>render().find(n=>n.type==='Video').props;
 const media=source();media.transport.current={play:()=>calls.push('play'),pause:()=>calls.push('pause'),rate:()=>{},seek:n=>calls.push(n)};
 media.report({playing:false,duration:120,position:70,status:'ready'});assert.equal(views,0);
 render().find(n=>n.props.accessibilityLabel==='Play video').props.onPress();
 media.report({playing:true,duration:120,position:70,status:'ready'});media.report({playing:true,duration:120,position:70.5,status:'ready'});media.report({playing:true,duration:120,position:71.2,status:'ready'});assert.equal(views,1);
 render().find(n=>n.props.accessibilityLabel==='Video quality').props.onPress();
 let menu=render();assert.equal(menu.filter(n=>n.props.accessibilityLabel==='1080p quality').length,0);
 menu.find(n=>n.props.accessibilityLabel==='480p quality').props.onPress();await new Promise(setImmediate);
 const next=source();assert.equal(next.url,'https://private.invalid/480');assert.deepEqual(grants,[480]);
 next.report({playing:false,duration:120,position:0,status:'ready'});render();assert.ok(calls.some(n=>typeof n==='number'&&Math.abs(n-71.2)<0.01));
 host.unmount();
});

test('Android native slider keeps finger position against incoming ticks, and commits one seek',()=>{
 const h=hookRenderer(),calls=[];const {VideoTimeline}=moduleAt('components/video-timeline.native.tsx',{
 react:h.react,'react/jsx-runtime':{jsx,jsxs:jsx},'react-native':{View:'View'},'@react-native-community/slider':{default:'Slider'},'@/src/lib/learning-playback':play});
 const flat=x=>Array.isArray(x)?x.flatMap(flat):x?.props?[x,...flat(x.props.children)]:[];
 const render=value=>flat(h.render(()=>VideoTimeline({duration:120,value,buffered:90,onPreview:v=>calls.push(['preview',v]),onSeek:v=>calls.push(['seek',v])}))).find(n=>n.props.accessibilityLabel==='Video position').props;
 render(10).onSlidingStart(10);render(11).onValueChange(61);const during=render(12);assert.equal(during.value,61);
 during.onSlidingComplete(63);assert.deepEqual(calls,[['preview',10],['preview',61],['preview',null],['seek',63]]);assert.equal(render(63).value,63);h.unmount();
});
