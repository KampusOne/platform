import { useEffect, useRef } from "react";
import { videoShape } from "@/src/lib/learning-playback";
import type { SurfaceProps } from "./tutorial-player";

export function LessonSurface({ url, kind, label, transport, report }: SurfaceProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const allowed = /^https:\/\/player\.mediadelivery\.net\/embed\//.test(url);
  useEffect(() => {
    if (kind === "embed") {
      report({ playing: false, duration: 0, position: 0, status: allowed ? "provider" : "error" });
      return;
    }
    const video = ref.current;
    if (!video) return;
    const sync = () =>
      report({
        playing: !video.paused && !video.ended,
        shape: videoShape(video.videoWidth, video.videoHeight),
        position: video.currentTime,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
        buffered: video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0,
        quality: video.videoHeight && video.videoWidth ? Math.min(video.videoWidth, video.videoHeight) : undefined,
        status: video.error ? "error" : video.readyState >= 3 ? "ready" : "loading",
      });
    const events = [
      "timeupdate",
      "durationchange",
      "resize",
      "playing",
      "play",
      "pause",
      "seeked",
      "loadedmetadata",
      "progress",
      "waiting",
      "canplay",
      "error",
      "ended",
    ];
    events.forEach((e) => video.addEventListener(e, sync));
    sync();
    transport.current = {
      play: () =>
        void video.play().catch(() => report({ playing: false, position: 0, duration: 0, status: "error" })),
      pause: () => video.pause(),
      seek: (t) => {
        video.currentTime = t;
      },
      rate: (r) => {
        video.preservesPitch = true; video.playbackRate = r;
      },
    };
    return () => {
      transport.current = null;
      events.forEach((e) => video.removeEventListener(e, sync));
    };
  }, [transport, report, url, kind, allowed]);
  if (kind === "embed")
    return allowed ? (
      <iframe
        title={label}
        src={url}
        allow="autoplay; encrypted-media"
        referrerPolicy="strict-origin-when-cross-origin"
        style={{ border: 0, width: "100%", height: "100%" }}
      />
    ) : null;
  return (
    <video
      ref={ref}
      aria-label={label}
      src={url}
      preload="auto"
      playsInline
      controlsList="nodownload noremoteplayback"
      disablePictureInPicture
      onContextMenu={(e) => e.preventDefault()}
      style={{ width: "100%", height: "100%", objectFit: "contain" }}
    />
  );
}
