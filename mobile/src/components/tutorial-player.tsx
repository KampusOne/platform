import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, Pressable, StyleSheet, Text, View } from "react-native";
import { Stack, useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  boundedTime,
  playbackTime,
  lessonPosition,
  type PendingSeek,
  type TheaterMode,
} from "@/src/lib/learning-playback";
import { useAppearance } from "@/src/lib/appearance";
import { LessonGestures } from "./lesson-gestures";
import { LessonSurface } from "./lesson-surface";
import { VideoTimeline } from "./video-timeline";

export type Transport = {
  play: () => void;
  pause: () => void;
  seek: (value: number) => void;
  rate: (value: number) => void;
};
export type VideoProgress = {
  shape?: "portrait" | "landscape" | undefined;
  playing: boolean;
  position: number;
  duration: number;
  status: "ready" | "loading" | "error" | "provider";
};
export type SurfaceProps = {
  kind: "file" | "embed";
  url: string;
  label: string;
  transport: { current: Transport | null };
  report: (status: VideoProgress) => void;
};
const initial: VideoProgress = { playing: false, position: 0, duration: 0, status: "loading" };
const white = "#fff";
export function TutorialPlayer({
  url,
  kind,
  label,
  mode,
  setMode,
  onRetry,
  autoPlay = false,
}: {
  url: string;
  kind: "file" | "embed";
  label: string;
  mode: TheaterMode;
  setMode: (next: TheaterMode) => void;
  onRetry: () => void;
  autoPlay?: boolean;
}) {
  const { theme } = useAppearance();
  const transport = useRef<Transport | null>(null);
  const [state, setState] = useState(initial),
    [visible, setVisible] = useState(true),
    [preview, scrub] = useState<number | null>(null),
    [speed, setSpeed] = useState(1);
  const pendingSeek = useRef<PendingSeek | null>(null);
  const handledShape = useRef(false);
  const autoPlayAttempt = useRef(false);
  const report = useCallback((sample: VideoProgress) => {
    const { pending, position } = lessonPosition(
      sample.position,
      sample.duration,
      pendingSeek.current,
      Date.now(),
    );
    pendingSeek.current = pending;
    setState({ ...sample, position });
  }, []);
  useEffect(() => {
    if (handledShape.current || !state.shape) return;
    handledShape.current = true;
    if (state.shape === "portrait" && mode === "inline") setMode("portrait");
  }, [state.shape, mode, setMode]);
  const [stalled, timeout] = useState(false);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const full = mode !== "inline";
  const landscape = mode === "landscape";
  const { playing, duration, status } = state;
  useEffect(() => {
    if (kind !== "file" || !autoPlay || autoPlayAttempt.current || status !== "ready" || !transport.current) return;
    autoPlayAttempt.current = true;
    if (!playing) transport.current.play();
  }, [autoPlay, kind, playing, status]);
  const position = boundedTime(preview ?? state.position, duration);
  const failed = stalled || status === "error";
  const controls = visible || !playing || preview !== null;
  const wake = useCallback(() => {
    clearTimeout(idle.current);
    setVisible(true);
    if (playing) idle.current = setTimeout(() => setVisible(false), 3000);
  }, [playing]);
  useEffect(() => {
    wake();
    return () => clearTimeout(idle.current);
  }, [wake, mode]);
  useEffect(() => {
    timeout(false);
    if (status !== "loading") return;
    const timer = setTimeout(() => timeout(true), 18000);
    return () => clearTimeout(timer);
  }, [status]);
  useFocusEffect(
    useCallback(() => {
      if (!full) return;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        setMode("inline");
        return true;
      });
      return () => subscription.remove();
    }, [full, setMode]),
  );
  useFocusEffect(
    useCallback(
      () => () => {
        transport.current?.pause();
      },
      [],
    ),
  );
  function toggle() {
    if (playing) transport.current?.pause();
    else {
      if (duration && position >= duration) seek(0);
      transport.current?.play();
    }
    wake();
  }
  function seek(value: number) {
    if (!duration) return;
    const target = boundedTime(value, duration);
    pendingSeek.current = { at: Date.now(), target };
    setState((previous) => ({ ...previous, position: target }));
    transport.current?.seek(target);
    scrub(null);
    wake();
  }
  function rotate() {
    setMode(landscape ? "inline" : "landscape");
  }
  const skip = (direction: -1 | 1) => (
    <Pressable accessibilityRole="button" accessibilityLabel={direction < 0 ? "Back five seconds" : "Forward five seconds"}
      disabled={!duration} onPress={() => seek(position + direction * 5)}
      style={({pressed}) => [styles.skip, { opacity: pressed ? 0.55 : 1 }]}>
      <Ionicons name="refresh-outline" color="white" size={31}
        style={{transform:[{scaleX: direction}]}} />
      <Text style={{position:"absolute", color:"#fff", fontSize:11, fontFamily:theme.font.semibold}}>5</Text>
    </Pressable>
  );
  const icon = (
    name: keyof typeof Ionicons.glyphMap,
    accessibilityLabel: string,
    press: () => void,
    size = 23,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={press}
      style={({ pressed }) => ({
        minHeight: 44,
        minWidth: 44,
        justifyContent: "center",
        alignItems: "center",
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Ionicons name={name} size={size} color={white} />
    </Pressable>
  );
  return (
    <View style={{ flex: 1, backgroundColor: "#060606", overflow: "hidden" }}>
      <Stack.Screen
        options={{
          orientation: landscape ? "landscape" : "portrait",
          statusBarHidden: full,
          navigationBarHidden: full,
        }}
      />
      <LessonSurface url={url} kind={kind} label={label} transport={transport} report={report} />
      {failed ? (
        <View style={[styles.center, { gap: 12, padding: 18, backgroundColor: "#110F0DDE" }]}>
          <Text accessibilityRole="alert" style={styles.text}>
            The lesson couldn’t play. Check your connection.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setMode("inline");
              onRetry();
            }}
            style={styles.action}
          >
            <Text style={styles.text}>Retry video</Text>
          </Pressable>
          {full && icon("contract-outline", "Exit full screen", () => setMode("inline"))}
        </View>
      ) : status === "provider" ? (
        <View
          style={{ position: "absolute", top: 4, right: 4, backgroundColor: "#131313AB", borderRadius: 12 }}
        >
          {icon(
            full ? "contract-outline" : "expand-outline",
            full ? "Exit full screen" : "Portrait full screen",
            () => setMode(full ? "inline" : "portrait"),
          )}
          {!landscape && icon("phone-landscape-outline", "Landscape full screen", () => setMode("landscape"))}
        </View>
      ) : (
        <>
          {controls && (
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: "#0003" }]} />
          )}
          <LessonGestures
            position={position}
            duration={duration}
            playing={playing}
            rate={speed}
            onSeek={seek}
            onRate={(value) => transport.current?.rate(value)}
            onSwipeDown={() => setMode("portrait")}
            onSwipeUp={() => setMode("landscape")}
            onTap={() => {
              if (visible && playing) setVisible(false);
              else wake();
            }}
          />
          {status === "loading" ? (
            <View pointerEvents="none" style={styles.center}>
              <View
                accessibilityRole="progressbar"
                accessibilityLabel="Buffering video"
                accessibilityState={{ busy: true }}
                style={{
                  backgroundColor: "#161413CB",
                  paddingHorizontal: 16,
                  paddingVertical: 10,
                  gap: 8,
                  flexDirection: "row",
                  alignItems: "center",
                  borderRadius: 12,
                }}
              >
                <Ionicons name="play-circle-outline" size={20} color={white} />
                <Text style={[styles.text, { fontFamily: theme.font.medium }]}>Buffering…</Text>
              </View>
            </View>
          ) : controls ? (
            <View pointerEvents="box-none" style={[styles.center, { flexDirection: "row", gap: 20 }]}>
              {skip(-1)}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={playing ? "Pause video" : "Play video"}
                onPress={toggle}
                style={{
                  width: 54,
                  height: 54,
                  borderRadius: 27,
                  backgroundColor: "#101010BD",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Ionicons name={playing ? "pause" : "play"} color="white" size={30} />
              </Pressable>
              {skip(1)}
            </View>
          ) : null}
          {controls && (
            <>
              <View pointerEvents="box-none" style={[styles.row, { top: full ? 25 : 0 }]}>
                {full && icon("chevron-down", "Exit full screen", () => setMode("inline"))}
                <Text
                  numberOfLines={1}
                  pointerEvents="none"
                  style={[styles.text, { flex: 1, paddingLeft: full ? 0 : 8, fontFamily: theme.font.medium }]}
                >
                  {full ? label : ""}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={"Video speed " + speed + " times"}
                  style={styles.action}
                  onPress={() => {
                    const next = speed >= 2 ? 0.75 : speed + 0.25;
                    transport.current?.rate(next);
                    setSpeed(next);
                    wake();
                  }}
                >
                  <Text style={styles.text}>{speed}×</Text>
                </Pressable>
              </View>
              <View style={[styles.row, { bottom: full ? 16 : 0, gap: 3, paddingHorizontal: 10, borderRadius:12, backgroundColor:"#0005" }]}>
                <Text style={[styles.text, styles.clock]}>{playbackTime(position)}</Text>
                <View style={{ flex: 1, marginHorizontal: 8 }}>
                  <VideoTimeline
                    value={position}
                    duration={duration}
                    onPreview={(v) => {
                      scrub(v);
                      if (v !== null) clearTimeout(idle.current);
                      else wake();
                    }}
                    onSeek={seek}
                  />
                </View>
                <Text style={[styles.text, styles.clock]}>{playbackTime(duration)}</Text>
                {!landscape &&
                  icon(
                    mode === "portrait" ? "contract-outline" : "phone-portrait-outline",
                    mode === "portrait" ? "Return to lesson" : "Portrait full screen",
                    () => setMode(mode === "portrait" ? "inline" : "portrait"),
                    21,
                  )}
                {icon(
                  landscape ? "contract-outline" : "expand-outline",
                  landscape ? "Return to lesson" : "Landscape full screen",
                  rotate,
                )}
              </View>
            </>
          )}
        </>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  row: { position: "absolute", left: 4, right: 4, flexDirection: "row", alignItems: "center", minHeight: 44 },
  center: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  text: {
    fontSize: 13,
    color: "#fff",
    fontVariant: ["tabular-nums"],
    textShadowColor: "#111",
    textShadowRadius: 3,
  },
  clock: { fontSize: 11, marginHorizontal: 3, fontVariant: ["tabular-nums"] },
  skip: { width: 46, height: 46, borderRadius: 23, justifyContent: "center", alignItems: "center", backgroundColor: "#08080885" },
  action: {
    minHeight: 44,
    minWidth: 46,
    paddingHorizontal: 8,
    justifyContent: "center",
    alignItems: "center",
  },
});
