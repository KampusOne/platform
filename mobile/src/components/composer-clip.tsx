import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { VideoView, useVideoPlayer } from "expo-video";
import { useEvent } from "expo";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Animated, AppState, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";
import { useSignedMedia } from "@/src/lib/signed-media";
import { composerClipFrame, FAST_VIDEO_BUFFER_OPTIONS } from "@/src/lib/video-source";
import { useReducedMotionPreference } from "./visual-system";

/** Preview geometry is independent of the uploaded file and its persisted size. */
export function ComposerClip({ url, aspect, quoted = false }: { url: string; aspect?: number | undefined; quoted?: boolean }) {
  const { theme } = useAppearance();
  const [expanded, setExpanded] = useState(false);
  const [width, setWidth] = useState(0);
  const motion = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotionPreference();
  const frame = composerClipFrame(width, aspect);
  useEffect(() => {
    const target = expanded ? 1 : 0;
    if (reduced) { motion.setValue(target); return; }
    const animation = Animated.timing(motion, {
      toValue: target, duration: 220, useNativeDriver: false, easing: Easing.out(Easing.cubic),
    });
    animation.start();
    return () => animation.stop();
  }, [motion, expanded, reduced]);
  const source = useSignedMedia(url);
  const player = useVideoPlayer(source || null, instance => {
    instance.bufferOptions = FAST_VIDEO_BUFFER_OPTIONS;
    instance.loop = true;
    instance.muted = true;
  });
  const active = useRef(false);
  const { isPlaying } = useEvent(player, "playingChange", { isPlaying: player.playing });
  const { status } = useEvent(player, "statusChange", { status: player.status });
  const { muted } = useEvent(player, "mutedChange", { muted: player.muted });
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, [player]);
  useFocusEffect(useCallback(() => () => { if (active.current) player.pause(); }, [player]));
  useEffect(() => {
    const sub = AppState.addEventListener("change", state => {
      if (state !== "active" && active.current) player.pause();
    });
    return () => sub.remove();
  }, [player]);
  return <Animated.View onLayout={event => setWidth(Math.round(event.nativeEvent.layout.width))}
    style={{ width: "100%", borderRadius: 16, backgroundColor: "#181513", overflow: "hidden",
      ...(width ? { height: motion.interpolate({inputRange: [0, 1], outputRange: [frame.compact, frame.full]}) }
        : { aspectRatio: frame.collapsedRatio, maxHeight: 330 }) }}>
    <VideoView player={player} surfaceType="textureView" style={StyleSheet.absoluteFill}
      contentFit={expanded ? "contain" : "cover"} nativeControls={false} />
    <Pressable accessibilityRole="button" accessibilityLabel={isPlaying ? "Pause preview" : "Play preview"}
      onPress={event => {
        event.stopPropagation();
        if (!active.current) return;
        if (isPlaying) player.pause();
        else player.play();
      }}
      style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
      {status === "error" ? <Text style={{ color: "white", fontFamily: theme.font.medium }}>Preview unavailable</Text>
        : !isPlaying && <View style={{ padding: 13, borderRadius: 27, backgroundColor: "#1815139C" }}>
          <Ionicons name="play" color="white" size={25} />
        </View>}
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={muted ? "Unmute preview" : "Mute preview"}
      onPress={event => { event.stopPropagation(); if (active.current) player.muted = !muted; }}
      style={{ position: "absolute", left: 9, bottom: 9, width: 40, height: 40, borderRadius: 20,
        alignItems: "center", justifyContent: "center", backgroundColor: "#171310BA" }}>
      <Ionicons name={muted ? "volume-mute" : "volume-high"} size={18} color="#fff" />
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel={expanded ? "Collapse video" : "Expand video"}
      accessibilityState={{ expanded }} onPress={event => { event.stopPropagation(); setExpanded(value => !value); }}
      style={{ position: "absolute", right: 9, ...(quoted ? {top: 9} : {bottom: 9}),
        height: 38, borderRadius: 19, paddingHorizontal: 12, gap: 6,
        flexDirection: "row", alignItems: "center", backgroundColor: "#171310BA" }}>
      <Ionicons name={expanded ? "contract" : "expand"} size={16} color="#fff" />
      {expanded && <Text style={{ color: "white", fontFamily: theme.font.semibold, fontSize: 12 }}>Collapse</Text>}
    </Pressable>
  </Animated.View>;
}
