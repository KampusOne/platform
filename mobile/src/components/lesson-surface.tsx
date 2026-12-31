import { useEffect, useRef } from "react";
import { VideoView, useVideoPlayer } from "expo-video";
import { WebView } from "react-native-webview";
import { videoShape } from "@/src/lib/learning-playback";
import type { SurfaceProps, VideoProgress } from "./tutorial-player";

// A lesson is watched for a long time on networks that come and go. When the
// connection is fast the player keeps up to two minutes in hand, so a weak
// minute later does not stop it. The size limit protects phones with little memory.
export const LESSON_BUFFER = { minBufferForPlayback: 0.8, preferredForwardBufferDuration: 120, maxBufferBytes: 32 * 1024 * 1024, prioritizeTimeOverSizeThreshold: false };
export function LessonSurface(props: SurfaceProps) {
  return props.kind === "file" && !props.alternate ? <FileSurface {...props} /> : <EmbedSurface {...props} />;
}
function FileSurface({ url, label, transport, report }: SurfaceProps) {
  const player = useVideoPlayer({ uri: url, contentType: "progressive", useCaching: true }, (p) => {
    p.loop = false;
    p.muted = false;
    p.timeUpdateEventInterval = 0.2;
    p.seekTolerance = { toleranceBefore: 0, toleranceAfter: 0 };
    p.staysActiveInBackground = false;
    if ("allowsExternalPlayback" in p) p.allowsExternalPlayback = false;
    p.bufferOptions = LESSON_BUFFER;
  });
  useEffect(() => {
    const size = player.videoTrack?.size ?? player.availableVideoTracks[0]?.size;
    let state: VideoProgress = {
      playing: player.playing,
      position: player.currentTime,
      buffered: Math.max(0, player.bufferedPosition || 0),
      duration: Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0,
      shape: videoShape(size?.width, size?.height),
      status: player.status === "error" ? "error" : player.status === "readyToPlay" ? "ready" : "loading",
    };
    const sync = (update: Partial<VideoProgress>) => {
      // Some Android streams publish duration only after the first decoded
      // frame. An early 0 must not disable seeking for the entire lesson.
      const duration = update.duration || player.duration;
      const next = { ...state, ...update, duration: Number.isFinite(duration) && duration > 0 ? duration : state.duration };
      if (next.position === state.position && next.duration === state.duration && next.playing === state.playing && next.status === state.status && next.buffered === state.buffered && next.quality === state.quality && next.shape === state.shape) return;
      state = next; report(state);
    };
    // Certain Android decoders stop emitting timeUpdate after a network handoff.
    // Probe the actual playback head only while samples are missing.
    let probe: ReturnType<typeof setTimeout> | undefined;
    const watchClock = () => {
      clearTimeout(probe);
      // Poll even when native says paused/ready: some releases omit playingChange.
      // Polls are measured from the native head, not a fabricated JS clock.
      probe = setTimeout(() => {
        const position = player.currentTime;
        if (Number.isFinite(position)) sync({
          position, playing: player.playing,
          buffered: Math.max(0, player.bufferedPosition || 0),
          status: player.status === "error" ? "error" : player.status === "readyToPlay" ? "ready" : state.status,
        });
        watchClock();
      }, 480);
    };
    watchClock();
    let pausedSeek: ReturnType<typeof setTimeout> | undefined;
    transport.current = {
      play: () => player.play(),
      pause: () => player.pause(),
      seek: (position) => {
        player.currentTime = position;
        // Read once after seek when paused, since timeUpdate may be suspended.
        clearTimeout(pausedSeek);
        pausedSeek = setTimeout(() => {
          if (!state.playing) sync({ position: player.currentTime });
        }, 1150);
      },
      rate: (rate) => {
        player.preservesPitch = true; player.playbackRate = rate;
      },
    };
    const events = [
      player.addListener("statusChange", ({ status }) => {
        const duration = player.duration;
        sync({
          status: status === "error" ? "error" : status === "readyToPlay" ? "ready" : "loading",
          duration: Number.isFinite(duration) && duration > 0 ? duration : state.duration,
        });
      }),
      player.addListener("playingChange", ({ isPlaying }) => { sync({ playing: isPlaying }); watchClock(); }),
      player.addListener("timeUpdate", ({ currentTime, bufferedPosition }) => {
        if (Number.isFinite(currentTime)) sync({ position: currentTime, buffered: Number.isFinite(bufferedPosition) ? Math.max(0, bufferedPosition) : state.buffered });
        watchClock();
      }),
      player.addListener("sourceLoad", ({ duration, availableVideoTracks }) => {
        const size = player.videoTrack?.size ?? availableVideoTracks[0]?.size;
        sync({
          duration: Number.isFinite(duration) && duration > 0 ? duration : state.duration,
          shape: videoShape(size?.width, size?.height) ?? state.shape,
          quality: size?.height ? Math.min(size.width, size.height) : undefined,
        });
      }),
      player.addListener("videoTrackChange", ({ videoTrack }) => {
        const size = videoTrack?.size;
        sync({ shape: videoShape(size?.width, size?.height) ?? state.shape, quality: size?.height ? Math.min(size.width, size.height) : state.quality });
      }),
      player.addListener("playToEnd", () => sync({ playing: false, position: state.duration })),
    ];
    report(state);
    return () => {
      transport.current = null;
      clearTimeout(probe);
      clearTimeout(pausedSeek);
      events.forEach((e) => e.remove());
    };
  }, [player, transport, report]);
  return (
    <VideoView
      accessibilityLabel={label}
      pointerEvents="none"
      player={player}
      surfaceType="textureView"
      nativeControls={false}
      fullscreenOptions={{ enable: false }}
      contentFit="contain"
      style={{ flex: 1 }}
      allowsPictureInPicture={false}
    />
  );
}

// A signed Bunny player stays inside its own origin. Only video state comes
// out. If the provider uses a different renderer, keep its controls available.
const attach = `(function(){
 let attempts=0;
 if (window.lessonBridge) return;
 window.lessonBridge=true;
 const find=setInterval(function(){
   const video=document.querySelector('video');
   if (!video) {
     if(++attempts===30){ clearInterval(find);window.ReactNativeWebView.postMessage(document.getElementById("lessonFile")?"failed":"provider"); }
     return;
   }
   clearInterval(find);
   video.controls=false;video.playsInline=true;video.loop=false;video.preload="metadata";
   let provider=false;
   function sync(){if(provider)return; window.ReactNativeWebView.postMessage(JSON.stringify({
     width:video.videoWidth,height:video.videoHeight,position:video.currentTime,duration:Number.isFinite(video.duration)?video.duration:0,playing:!video.paused&&!video.ended,buffered:video.buffered&&video.buffered.length?video.buffered.end(video.buffered.length-1):0,status:video.error?'error':video.readyState<3?'loading':'ready'}))}
   const tick=setInterval(()=>{if(!video.isConnected||provider){clearInterval(tick);if(!provider){provider=true;window.ReactNativeWebView.postMessage('provider')}return} if(!video.paused&&video.readyState>1)sync()},350);
   ['loadedmetadata','resize','durationchange','timeupdate','playing','play','pause','seeked','waiting','canplay','progress','error','ended'].forEach(name=>video.addEventListener(name,sync));
   window.handleLesson=function(command,value){
     if(command==='play')video.play().catch(e=>{
       if(e.name==='AbortError')return;
       if(video.id==='lessonFile'){window.ReactNativeWebView.postMessage('failed');return;}
       provider=true;video.controls=true;window.ReactNativeWebView.postMessage('provider');
     });
     if(command==='pause')video.pause();
     if(command==='seek')video.currentTime=value;
     if(command==='rate'){video.preservesPitch = true; video.playbackRate =value;}
   };
   (window.lessonPending||[]).forEach(x=>window.handleLesson(x[0],x[1]));
   window.lessonPending=[];
   sync();
 },100);
})();true;`;
// The fallback uses the same short-lived, authorized HTTPS file grant as the
// native player. No intermediate download, public share link or third-party page.
function filePage(url: string) {
  const src = JSON.stringify(url).replace(/</g, "\\u003c");
  return `<!doctype html><html><head><meta name="referrer" content="no-referrer">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>body{margin:0;background:#060606}video{width:100%;height:100%;position:absolute;object-fit:contain}</style>
    </head><body><video id="lessonFile" playsinline disablepictureinpicture preload="auto"></video>
    <script>document.getElementById("lessonFile").src=${src};</script></body></html>`;
}
// Bunny's supported control API works only in an iframe, not by querying
// the provider page's private DOM. Keep the signed URL and native capture gate.
const bunnyBridge = `(function(){
 if(window.lessonBridge)return;window.lessonBridge=true;
 const iframe=document.getElementById('lessonBunny');
 let player;
 let state={position:0,duration:0,buffered:0,playing:false,status:'loading'};
 const send=()=>window.ReactNativeWebView.postMessage(JSON.stringify(state));
 const measure=()=>{player.getCurrentTime(v=>{if(Number.isFinite(v)){state.position=v;send()}});player.getDuration(v=>{if(Number.isFinite(v)&&v>0){state.duration=v;send()}})};
 const fallback=()=>window.ReactNativeWebView.postMessage('provider');
 if(!iframe||!window.playerjs){fallback();return;}
 try{player=new window.playerjs.Player(iframe);}catch(e){fallback();return;}
 let ready=false;const timer=setTimeout(()=>{if(!ready)fallback()},5000);
 player.on('ready',()=>{
   if(ready)return;ready=true;clearTimeout(timer);state.status='ready';
   window.handleLesson=(command,value)=>{
     if(command==='play')player.play();else if(command==='pause')player.pause();
     else if(command==='seek')player.setCurrentTime(value);else if(command==='rate')player.setPlaybackRate(value);
   };
   player.on('timeupdate',data=>{if(Number.isFinite(data.seconds))state.position=data.seconds;if(Number.isFinite(data.duration)&&data.duration>0)state.duration=data.duration;state.status='ready';send()});
   player.on('progress',data=>{if(Number.isFinite(data.seconds))state.buffered=data.seconds;send()});
   player.on('play',()=>{state.playing=true;send();measure()});
   player.on('pause',()=>{state.playing=false;send();measure()});
   player.on('seeked',()=>measure());
   player.on('ended',()=>{state.playing=false;state.position=state.duration;send()});
   player.on('error',()=>{state.playing=false;fallback()});
   (window.lessonPending||[]).forEach(x=>window.handleLesson(x[0],x[1]));window.lessonPending=[];
   measure();send();
 });
})();true;`;
function bunnyPage(url: string) {
  const source = JSON.stringify(url).replace(/</g, "\\u003c");
  return `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="strict-origin-when-cross-origin"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src https://player.mediadelivery.net; script-src 'unsafe-inline' https://assets.mediadelivery.net; style-src 'unsafe-inline'"><style>html,body,iframe{border:0;margin:0;width:100%;height:100%;background:#060606}</style><script src="https://assets.mediadelivery.net/playerjs/playerjs-latest.min.js"></script></head><body><iframe id="lessonBunny" allow="autoplay; encrypted-media" referrerpolicy="strict-origin-when-cross-origin"></iframe><script>document.getElementById('lessonBunny').src=${source};</script></body></html>`;
}
function EmbedSurface({ url, transport, report, kind }: SurfaceProps) {
  const view = useRef<WebView>(null);
  const file = kind === "file";
  const safe = file ? /^https:\/\/[^\s/]+\//i.test(url) : /^https:\/\/player\.mediadelivery\.net\/embed\//.test(url);
  const pending = useRef(new Map<string, number>());
  const ready = useRef(false);
  const inject = (command: string, value: number) => {
    const args = JSON.stringify([command, value]);
    view.current?.injectJavaScript(
      "if(window.handleLesson)window.handleLesson.apply(null," + args + ");else(window.lessonPending=window.lessonPending||[]).push(" + args + ");true;",
    );
  };
  useEffect(() => {
    if (!safe) {
      report({ playing: false, duration: 0, position: 0, status: "error" });
      return;
    }
    function send(command: string, value = 0) {
      if (!Number.isFinite(value)) return;
      if (ready.current) inject(command, value);
      else pending.current.set(command === "play" || command === "pause" ? "intent" : command, command === "play" ? 1 : value);
    }
    transport.current = {
      play: () => send("play"),
      pause: () => send("pause"),
      seek: (v) => send("seek", v),
      rate: (v) => send("rate", v),
    };
    return () => {
      transport.current = null;
    };
  }, [safe, transport, report]);
  if (!safe) return null;
  return (
    <WebView
      ref={view}
      source={file ? { html: filePage(url), baseUrl: "https://lesson.invalid/" } : { html: bunnyPage(url), baseUrl: "https://mobile.kampusone.app/" }}
      style={{ flex: 1, backgroundColor: "#090909" }}
      allowsFullscreenVideo={false}
      mixedContentMode="never"
      allowFileAccess={false}
      cacheEnabled={false}
      allowsPictureInPictureMediaPlayback={false}
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      setSupportMultipleWindows={false}
      // Apply the navigation filter below to every scheme, including external links.
      originWhitelist={["*"]}
      onShouldStartLoadWithRequest={(r) =>
        r.url === "about:blank" || (file ? r.url === "https://lesson.invalid/" : r.url === "https://mobile.kampusone.app/" || /^https:\/\/player\.mediadelivery\.net\/embed\//.test(r.url))
      }
      onLoadStart={() => { ready.current = false; }}
      injectedJavaScript={file ? attach : bunnyBridge}
      onLoadEnd={() => view.current?.injectJavaScript(file ? attach : bunnyBridge)}
      onHttpError={() => report({ playing: false, position: 0, duration: 0, status: "error" })}
      onError={() => report({ playing: false, position: 0, duration: 0, status: "error" })}
      onMessage={({ nativeEvent }) => {
        if (nativeEvent.data === "failed" || (file && nativeEvent.data === "provider")) {
          report({ playing: false, position: 0, duration: 0, status: "error" });
          return;
        }
        if (nativeEvent.data === "provider") {
          report({ playing: false, position: 0, duration: 0, status: "provider" });
          return;
        }
        try {
          const v = JSON.parse(nativeEvent.data);
          if (Number.isFinite(v.position) && Number.isFinite(v.duration)) {
            ready.current = true;
            pending.current.forEach((value, name) => inject(name === "intent" ? (value ? "play" : "pause") : name, value));
            pending.current.clear();
            report({
              playing: v.playing === true,
              shape: videoShape(v.width, v.height),
              position: v.position,
              duration: v.duration,
              buffered: Number.isFinite(v.buffered) ? Math.max(0, v.buffered) : 0,
              status: v.status === "error" ? "error" : v.status === "loading" ? "loading" : "ready",
            });
          }
        } catch {
          /* Ignore unrelated provider messages. */
        }
      }}
    />
  );
}
