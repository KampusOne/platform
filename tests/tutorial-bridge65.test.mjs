import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {typescript as ts} from "./helpers/typescript.mjs";
import {hookRenderer} from "./helpers/hook-renderer.mjs";
import * as playback from "../mobile/src/lib/learning-playback.ts";

const code=ts.transpileModule(
  readFileSync(new URL("../mobile/src/components/lesson-surface.tsx",import.meta.url),"utf8"),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}},
).outputText;

// Exercise the actual two-way bridge JavaScript, with fake media events and
// asynchronous native message delivery. This doesn't claim device decode.
function fixture(kind="file"){
  const report=[],calls=[],transport={current:null};
  const events=new Map(),timers=new Set(),queued=[];
  const host=hookRenderer(),exports={};
  const jsx=(type,props)=>({type,props});
  const mocks={
    react:host.react,"react/jsx-runtime":{jsx,jsxs:jsx},
    "expo-video":{},"react-native-webview":{WebView:"WebView"},
    "@/src/lib/learning-playback":playback,
  };
  runInNewContext(code,{exports,require:name=>mocks[name]});
  const url=kind==="file"?"https://storage.example.invalid/file.mp4?access=synthetic":
    "https://player.mediadelivery.net/embed/100/123?autoplay=false";
  const surface=exports.LessonSurface({kind,url,alternate:true,transport,report:p=>report.push(p)});
  const view=host.render(()=>surface.type(surface.props)).props;
  const video={
    id:kind==="file"?"lessonFile":"",currentTime:0,duration:NaN,videoWidth:0,videoHeight:0,readyState:0,
    paused:true,ended:false,isConnected:true,error:null,
    addEventListener(name,fn){events.set(name,fn);},
    async play(){this.paused=false;calls.push("play");events.get("play")();},
    pause(){this.paused=true;calls.push("pause");events.get("pause")();},
  };
  const providerHandlers=new Map();
  class Player {
    on(name,fn){providerHandlers.set(name,fn)}
    getCurrentTime(fn){fn(video.currentTime)}
    getDuration(fn){fn(Number.isFinite(video.duration)?video.duration:0)}
    play(){video.paused=false;calls.push('play');providerHandlers.get('play')?.()}
    pause(){video.paused=true;calls.push('pause');providerHandlers.get('pause')?.()}
    setCurrentTime(value){video.currentTime=value;providerHandlers.get('seeked')?.()}
    setPlaybackRate(value){video.playbackRate=value}
  }
  const window={playerjs:{Player},ReactNativeWebView:{postMessage:data=>queued.push(()=>view.onMessage({nativeEvent:{data}}))}};
  const environment={window,
    document:{querySelector:()=>video,getElementById:id=>kind==="embed"&&id==="lessonBunny"?{}:video.id===id?video:null},
    setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:id=>timers.delete(id),
    setInterval:fn=>{timers.add(fn);return fn;},clearInterval:id=>timers.delete(id)};
  view.ref.current={injectJavaScript:script=>queued.push(()=>runInNewContext(script,environment))};
  async function flush(){
    await new Promise(setImmediate);
    while(queued.length)queued.shift()();
    await new Promise(setImmediate);
    while(queued.length)queued.shift()();
  }
  const tick=()=>[...timers].forEach(fn=>fn());
  async function mount(){
    view.onLoadStart();
    runInNewContext(view.injectedJavaScript,environment);
    view.onLoadEnd();
    await flush();
    assert.equal(timers.size,1,"duplicate load callbacks attach only once");
    if(kind==="embed"){providerHandlers.get("ready")();await flush();}else{tick();await flush();}
  }
  return {mount,tick,flush,view,video,events,providerHandlers,report,calls,transport,unmount:host.unmount};
}
for(const kind of ["file","embed"]){
  test(kind+" tutorial plays after an early Play, samples metadata, seeks, pauses, and releases",async()=>{
    const h=fixture(kind);
    try {
      const controls=h.transport.current;
      controls.play();
      await h.mount();
      assert.deepEqual(h.calls,["play"]);
      assert.equal(h.report.at(-1).status,kind==="embed"?"ready":"loading");
      Object.assign(h.video,{videoWidth:1280,videoHeight:720,readyState:3,duration:135});
      if(kind==="embed")h.providerHandlers.get("timeupdate")({seconds:0,duration:135});else h.events.get("loadedmetadata")();
      await h.flush();
      assert.equal(h.report.at(-1).duration,135);
      if(kind==="file") assert.equal(h.report.at(-1).shape,"landscape");
      controls.rate(1.5);controls.seek(53);
      await h.flush();h.tick();await h.flush();
      assert.equal(h.video.playbackRate,1.5);
      assert.equal(h.report.at(-1).position,53);
      controls.pause();
      await h.flush();
      assert.equal(h.report.at(-1).playing,false);
      assert.equal(h.view.onShouldStartLoadWithRequest({url:"https://unrelated.example.invalid/"}),false);
    }finally{h.unmount();}
    assert.equal(h.transport.current,null);
  });
}

test("an early pause replaces a pending play, and a cancelled play promise leaves controls available",async()=>{
  const h=fixture();
  try{
    const controls=h.transport.current;
    controls.play();controls.pause();
    await h.mount();
    assert.deepEqual(h.calls,["pause"]);
    h.video.play=async()=>{throw Object.assign(Error("pause"),{name:"AbortError"});};
    controls.play();controls.pause();await h.flush();
    assert.equal(h.report.at(-1).status,"loading");
    assert.equal(h.report.at(-1).playing,false);
    h.video.play=async()=>{throw Object.assign(Error("format"),{name:"NotSupportedError"});};
    controls.play();await h.flush();
    assert.equal(h.report.at(-1).status,"error");
  }finally{h.unmount();}
});
