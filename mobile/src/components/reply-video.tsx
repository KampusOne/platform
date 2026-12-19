import { useEffect } from "react";
import { View, useWindowDimensions } from "react-native";
import { VideoView, useVideoPlayer } from "expo-video";
import { useSignedMedia } from "@/src/lib/signed-media";
import { cachedVideoSource, FAST_VIDEO_BUFFER_OPTIONS } from "@/src/lib/video-source";
import { readVideoPlaybackSession } from "@/src/lib/video-playback-session";

export function ReplyVideo({ url, postId }: { url: string; postId: string }) {
  const { height } = useWindowDimensions();
  const source = useSignedMedia(url);
  const player = useVideoPlayer(source ? cachedVideoSource(source) : null, p => {
    p.muted = true;
    p.loop = true;
    p.bufferOptions = FAST_VIDEO_BUFFER_OPTIONS;
  });
  useEffect(() => {
    if (!source) return;
    const time = readVideoPlaybackSession(postId)?.position ?? 0;
    let started = false;
    const start = () => {
      if (started || player.status !== "readyToPlay") return;
      started = true;
      if (time > 0 && time < player.duration) player.currentTime = time;
      player.play();
    };
    const subscription = player.addListener("statusChange", start);
    start();
    return () => subscription.remove();
  }, [player, postId, source]);
  return <View style={{height: Math.max(88, Math.min(height * 0.22, 186)), marginHorizontal: 14, borderRadius: 16, overflow: "hidden", backgroundColor: "#111"}}>
    <VideoView player={player} accessibilityLabel="Video you’re replying to" surfaceType="textureView" nativeControls
      contentFit="contain" playsInline style={{width:"100%",height:"100%"}} />
  </View>;
}
