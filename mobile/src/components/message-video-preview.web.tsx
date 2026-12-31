import { useState } from "react";
import { chatVideoRatio } from "@/src/lib/chat-layout";

export function MessageVideoPreview({ url, width, thumbnail = false }: { url: string; width: number; thumbnail?: boolean }) {
  const [aspectRatio, setRatio] = useState(chatVideoRatio);
  const [seconds, setSeconds] = useState(0);
  return (
    <div style={{ width, position: "relative", pointerEvents: "none" }}>
      <video src={url + "#t=0.01"} muted playsInline preload="metadata" aria-label="Video preview"
        onLoadedMetadata={({ currentTarget: video }) => {
          setRatio(chatVideoRatio(video.videoWidth, video.videoHeight));
          setSeconds(Number.isFinite(video.duration) ? Math.floor(video.duration) : 0);
        }}
        style={{ width, display: "block", aspectRatio: thumbnail ? "1" : String(aspectRatio), objectFit: "cover", background: "#29231F", borderRadius: 16 }}
      />
      {!thumbnail && seconds > 0 && <span style={{ position: "absolute", left: 10, bottom: 9, color: "#fff", background: "#17130ebf", borderRadius: 7, fontSize: 11, padding: "3px 7px" }}>
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>}
    </div>
  );
}
