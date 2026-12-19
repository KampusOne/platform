import { useEffect, useRef } from "react";
import { VideoView, useVideoPlayer } from "expo-video";
import { usePreventScreenCapture } from "expo-screen-capture";
import { WebView } from "react-native-webview";
import { videoShape } from "@/src/lib/learning-playback";
import type { SurfaceProps, VideoProgress } from "./tutorial-player";

export function LessonSurface(props: SurfaceProps) {
  usePreventScreenCapture("tutorial-player");
  return props.kind === "file" ? <FileSurface {...props} /> : <EmbedSurface {...props} />;
}
function FileSurface({ url, label, transport, report }: SurfaceProps) {
  const player = useVideoPlayer(url, (p) => {
    p.loop = false;
    p.muted = false;
    p.timeUpdateEventInterval = 0.12;
    p.bufferOptions = { minBufferForPlayback: 0.35, preferredForwardBufferDuration: 6, prioritizeTimeOverSizeThreshold: true };
  });
  useEffect(() => {
    const size = player.videoTrack?.size ?? player.availableVideoTracks[0]?.size;
    let state: VideoProgress = {
      playing: player.playing,
      position: player.currentTime,
      duration: Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0,
      shape: videoShape(size?.width, size?.height),
      status: player.status === "error" ? "error" : player.status === "readyToPlay" ? "ready" : "loading",
    };
    const sync = (update: Partial<VideoProgress>) => {
      state = { ...state, ...update };
      report(state);
    };
    // Certain Android decoders stop emitting timeUpdate after a network handoff.
    // Probe the actual playback head only while samples are missing.
    let probe: ReturnType<typeof setTimeout> | undefined;
    const watchClock = () => {
      clearTimeout(probe);
      if (!state.playing) return;
      probe = setTimeout(() => {
        const position = player.currentTime;
        if (Number.isFinite(position)) sync({ position });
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
        player.playbackRate = rate;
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
      player.addListener("timeUpdate", ({ currentTime }) => { if (Number.isFinite(currentTime)) sync({ position: currentTime }); watchClock(); }),
      player.addListener("sourceLoad", ({ duration, availableVideoTracks }) => {
        const size = player.videoTrack?.size ?? availableVideoTracks[0]?.size;
        sync({
          duration: Number.isFinite(duration) && duration > 0 ? duration : state.duration,
          shape: videoShape(size?.width, size?.height) ?? state.shape,
        });
      }),
      player.addListener("videoTrackChange", ({ videoTrack }) => {
        const size = videoTrack?.size;
        sync({ shape: videoShape(size?.width, size?.height) ?? state.shape });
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
 const find=setInterval(function(){
   const video=document.querySelector('video');
   if (!video) {
     if(++attempts===30){ clearInterval(find);window.ReactNativeWebView.postMessage('provider'); }
     return;
   }
   clearInterval(find);
   video.controls=false;video.playsInline=true;video.loop=false;
   let provider=false;
   function sync(){if(provider)return; window.ReactNativeWebView.postMessage(JSON.stringify({
     width:video.videoWidth,height:video.videoHeight,position:video.currentTime,duration:Number.isFinite(video.duration)?video.duration:0,playing:!video.paused&&!video.ended,status:video.error?'error':'ready'}))}
   const tick=setInterval(()=>{if(!video.isConnected||provider){clearInterval(tick);return} if(!video.paused&&video.readyState>1)sync()},350);
   ['loadedmetadata','resize','durationchange','timeupdate','playing','play','pause','seeked','error','ended'].forEach(name=>video.addEventListener(name,sync));
   window.handleLesson=function(command,value){
     if(command==='play')video.play().catch(()=>{ provider=true;video.controls=true; window.ReactNativeWebView.postMessage('provider'); });
     if(command==='pause')video.pause();
     if(command==='seek')video.currentTime=value;
     if(command==='rate')video.playbackRate=value;
   };
   sync();
 },150);
})();true;`;
function EmbedSurface({ url, transport, report }: SurfaceProps) {
  const view = useRef<WebView>(null);
  const safe = /^https:\/\/player\.mediadelivery\.net\/embed\//.test(url);
  useEffect(() => {
    if (!safe) {
      report({ playing: false, duration: 0, position: 0, status: "error" });
      return;
    }
    function send(command: string, value = 0) {
      if (Number.isFinite(value))
        view.current?.injectJavaScript(
          "window.handleLesson && window.handleLesson('" + command + "'," + value + ");true;",
        );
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
      source={{ uri: url }}
      style={{ flex: 1, backgroundColor: "#090909" }}
      allowsFullscreenVideo
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      setSupportMultipleWindows={false}
      originWhitelist={["https://player.mediadelivery.net"]}
      onShouldStartLoadWithRequest={(r) =>
        r.url === "about:blank" || /^https:\/\/player\.mediadelivery\.net\//.test(r.url)
      }
      injectedJavaScript={attach}
      onError={() => report({ playing: false, position: 0, duration: 0, status: "error" })}
      onMessage={({ nativeEvent }) => {
        if (nativeEvent.data === "provider") {
          report({ playing: false, position: 0, duration: 0, status: "provider" });
          return;
        }
        try {
          const v = JSON.parse(nativeEvent.data);
          if (Number.isFinite(v.position) && Number.isFinite(v.duration))
            report({
              playing: v.playing === true,
              shape: videoShape(v.width, v.height),
              position: v.position,
              duration: v.duration,
              status: v.status === "error" ? "error" : "ready",
            });
        } catch {
          /* Ignore unrelated provider messages. */
        }
      }}
    />
  );
}
