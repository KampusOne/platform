import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";
import { playbackTime } from "@/src/lib/learning-playback";
import { VideoTimeline } from "./video-timeline";

export const socialSpeeds = [1, 1.25, 1.5, 2] as const;

type Controls = {
  elapsed: number;
  duration: number;
  speed: number;
  playing: boolean;
  muted: boolean;
  ready: boolean;
  onPlay(): void;
  onSpeed(): void;
  onMute(): void;
  onSeek(value: number): void;
  onPreview(value: number | null): void;
};

/** Same play, seek, speed and mute row for public and private playback.
 * Never share a source, playback session or mute state between those players. */
export function SocialVideoControls(props: Controls) {
  const { theme } = useAppearance();
  const [width, setWidth] = useState(0);
  const compact = width > 0 && width < 300;
  return (
    <View style={styles.controls} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <Pressable accessibilityRole="button" accessibilityLabel={props.playing ? "Pause video" : "Play video"}
        disabled={!props.playing && !props.ready} onPress={props.onPlay} style={styles.button}>
        <Ionicons name={props.playing ? "pause" : "play"} size={23} color="#FFFFFF" />
      </Pressable>
      <Text style={[styles.clock, {fontFamily:theme.font.medium}]}>{playbackTime(props.elapsed)}</Text>
      <View style={{flex:1, marginHorizontal:10}}>
        <VideoTimeline value={props.elapsed} duration={props.duration} onSeek={props.onSeek} onPreview={props.onPreview} />
      </View>
      {!compact && <Text style={[styles.clock, {fontFamily:theme.font.medium}]}>{playbackTime(props.duration)}</Text>}
      <Pressable accessibilityRole="button" accessibilityLabel={"Playback speed " + props.speed + " times"}
        onPress={props.onSpeed} style={styles.button}>
        <Text style={{fontFamily:theme.font.semibold,color:"white",fontSize:14}}>{props.speed}×</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={props.muted ? "Unmute video" : "Mute video"}
        onPress={props.onMute} style={styles.button}>
        <Ionicons name={props.muted ? "volume-mute-outline" : "volume-high-outline"} size={22} color="#FFFFFF" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  controls: {
    position:"absolute", left:0, right:0, bottom:0, minHeight:48, paddingHorizontal:6,
    backgroundColor:"rgba(0,0,0,.52)", flexDirection:"row", alignItems:"center", justifyContent:"space-between",
  },
  button: {minWidth:44,minHeight:44,alignItems:"center",justifyContent:"center"},
  clock: {color:"#FFFFFF",fontVariant:["tabular-nums"],fontSize:11},
});
