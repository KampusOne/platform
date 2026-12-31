import { VideoView, useVideoPlayer } from "expo-video";
import { useEventListener } from "expo";
import { useState } from "react";
import { Text, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";
import { chatVideoRatio } from "@/src/lib/chat-layout";

/** The texture respects rounded corners. The parent owns taps and long presses. */
export function MessageVideoPreview({ url, width, thumbnail = false }: { url: string; width: number; thumbnail?: boolean }) {
  const { theme } = useAppearance();
  const [seconds, setSeconds] = useState(0);
  const [aspectRatio, setRatio] = useState(chatVideoRatio);
  const player = useVideoPlayer(url, p => { p.muted = true; p.loop = false; });
  useEventListener(player, "sourceLoad", event => {
    const size = event.availableVideoTracks[0]?.size;
    setRatio(chatVideoRatio(size?.width, size?.height));
    setSeconds(Number.isFinite(event.duration) ? Math.max(0, Math.floor(event.duration)) : 0);
  });
  return (
    <View pointerEvents="none" style={{ width, aspectRatio: thumbnail ? 1 : aspectRatio, backgroundColor: theme.surfaceMuted, borderRadius: 16, overflow: "hidden" }}>
      <VideoView player={player} surfaceType="textureView" nativeControls={false} contentFit="cover" style={{ width: "100%", height: "100%" }} />
      {!thumbnail && seconds > 0 && <Text style={{ position: "absolute", left: 10, bottom: 9, backgroundColor: "#17130ebf", paddingHorizontal: 7,
        paddingVertical: 3, color: "#fff", fontSize: 11, fontFamily: theme.font.semibold, borderRadius: 7, fontVariant: ["tabular-nums"] }}>
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </Text>}
    </View>
  );
}
