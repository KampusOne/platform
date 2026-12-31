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
import { useLearningCapture } from "@/src/lib/learning-capture";
import { reportPlayingLesson } from "@/src/lib/foreground-usage";
import { LessonGestures } from "./lesson-gestures";
import { LessonSurface } from "./lesson-surface";
import { VideoTimeline } from "./video-timeline";
import { InlineLoading } from "./skeleton";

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
  buffered?: number | undefined;
  quality?: number | undefined;
  status: "ready" | "loading" | "error" | "provider";
};
export type SurfaceProps = {
  kind: "file" | "embed";
  url: string;
  label: string;
  alternate?: boolean;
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
  refreshFile,
  autoPlay = false,
  onQualifiedView,
  qualities,
  selectQuality,
}: {
  url: string;
  kind: "file" | "embed";
  label: string;
  mode: TheaterMode;
  setMode: (next: TheaterMode) => void;
  onRetry: () => void;
  refreshFile?: (signal: AbortSignal) => Promise<string>;
  autoPlay?: boolean;
  onQualifiedView?: () => void;
  qualities?: number[] | undefined;
  selectQuality?: ((quality: number | "original", signal: AbortSignal) => Promise<string>) | undefined;
}) {
  const { theme } = useAppearance();
  const protection = useLearningCapture("tutorial-player", true);
  const transport = useRef<Transport | null>(null);
  const [state, setState] = useState(initial),
    [visible, setVisible] = useState(true),
    [preview, scrub] = useState<number | null>(null),
    [speed, setSpeed] = useState(1);
  const pendingSeek = useRef<PendingSeek | null>(null);
  const handledShape = useRef(false);
  const [alternate, setAlternate] = useState(false);
  const [fileUrl, setFileUrl] = useState(url);
  const [renewing, setRenewing] = useState(false);
  const grantAt = useRef(Date.now());
  const [selectedQuality, setSelectedQuality] = useState<number | "original">("original");
  const [qualityMenu, setQualityMenu] = useState(false), [qualityBusy, setQualityBusy] = useState(false);
  const [qualityError, setQualityError] = useState("");
  const qualityRequest = useRef<AbortController | null>(null);
  useEffect(() => () => qualityRequest.current?.abort(), []);
  const choices: number[] = Array.from(new Set((qualities ?? []).filter(v => v === 480 || v === 720 || v === 1080))).sort((a,b)=>a-b);
  const refresh = useRef(refreshFile);
  refresh.current = selectedQuality !== "original" && selectQuality ? signal => selectQuality(selectedQuality, signal) : refreshFile;
  const lastPosition = useRef(0);
  const [requested, requestPlay] = useState(autoPlay);
  const resume = useRef<number | null>(null);
  const intent = useRef(autoPlay);
  const viewCallback = useRef(onQualifiedView);
  viewCallback.current = onQualifiedView;
  const watched = useRef({ last: null as number | null, seconds: 0, sent: false });
  const report = useCallback((sample: VideoProgress) => {
    const observation = watched.current;
    if (sample.playing && sample.status === "ready" && !pendingSeek.current && Number.isFinite(sample.position)) {
      if (observation.last !== null) {
        const delta = sample.position - observation.last;
        if (delta > 0 && delta <= 1.5) observation.seconds += delta;
      }
      observation.last = sample.position;
      if (!observation.sent && observation.seconds >= 1 && viewCallback.current) { observation.sent = true; viewCallback.current(); }
    } else observation.last = null;
    const { pending, position } = lessonPosition(
      sample.position,
      sample.duration,
      pendingSeek.current,
      Date.now(),
    );
    pendingSeek.current = pending;
    if (sample.status !== "error" && sample.duration > 0 && !pending) lastPosition.current = sample.position;
    if (sample.duration > 0 && sample.position >= sample.duration - 0.08 && !sample.playing) {
      intent.current = false;
      requestPlay(false);
    }
    setState({ ...sample, position });
  }, []);
  useEffect(() => {
    if (handledShape.current || !state.shape) return;
    handledShape.current = true;
    if (state.shape === "portrait" && mode === "inline") setMode("portrait");
  }, [state.shape, mode, setMode]);
  const [stalled, timeout] = useState(false);
  const [providerControls, setProviderControls] = useState(false);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const full = mode !== "inline";
  const [locked, lock] = useState(false);
  useEffect(()=>{if(mode!=="landscape" || state.status==="error") lock(false);},[mode,state.status]);
  const landscape = mode === "landscape";
  const { playing, duration, status } = state;
  useEffect(() => {
    if (!transport.current || status === "provider" || status === "error" || renewing || stalled) return;
    if (duration > 0 && resume.current !== null) {
      const target = boundedTime(resume.current, duration);
      resume.current = null;
      transport.current.rate(speed);
      transport.current.seek(target);
    }
    if (intent.current && !playing) transport.current.play();
  }, [alternate, status, duration, protection, renewing, stalled, fileUrl]);
  useFocusEffect(useCallback(() => {
    if (playing && status === "ready") return reportPlayingLesson();
  }, [playing, status]));
  const position = boundedTime(preview ?? state.position, duration);
  async function changeQuality(target: number | "original") {
    if (!selectQuality || qualityBusy || target === selectedQuality || (target !== "original" && !choices.includes(target))) { setQualityMenu(false); return; }
    const controller = new AbortController(); qualityRequest.current?.abort(); qualityRequest.current = controller;
    setQualityBusy(true); setQualityError("");
    try {
      const next = await selectQuality(target, controller.signal);
      if (controller.signal.aborted) return;
      resume.current = pendingSeek.current?.target ?? lastPosition.current;
      transport.current?.pause(); pendingSeek.current = null; scrub(null); watched.current.last = null;
      grantAt.current = Date.now(); setAlternate(false); setFileUrl(next); setSelectedQuality(target); setState(initial); timeout(false); setQualityMenu(false); setVisible(true);
    } catch {
      if (!controller.signal.aborted) setQualityError("That quality could not load. Your current video is unchanged.");
    } finally {
      if (!controller.signal.aborted) setQualityBusy(false);
    }
  }
  // An old signed grant can expire between two HTTP range requests. Renew it
  // through the original authenticated access route, never by extending its TTL.
  const refreshable = !!refresh.current && Date.now() - grantAt.current >= 45000;
  const canRecover = kind === "file" && (!alternate || refreshable);
  useEffect(() => {
    if (!renewing) return;
    let active = true;
    const abort = new AbortController();
    const get = refresh.current;
    void (async () => {
      try {
        const next = get ? await get(abort.signal) : url;
        if (!active) return;
        grantAt.current = Date.now();
        setFileUrl(next);
        setState(initial);
      } catch {
        if (active) timeout(true);
      } finally {
        if (active) setRenewing(false);
      }
    })();
    return () => { active = false; abort.abort(); };
  }, [renewing, url]);
  const failed = stalled || (status === "error" && !canRecover);
  const controls = status === "loading" || visible || !playing || preview !== null;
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
    if (stalled || renewing || status === "provider" || protection === "pending" || protection === "denied") return;
    if (status !== "error" && !requested && !playing) return;
    // Measure forward progress, including a decoder that reports playing at 0:00.
    // A paused, loaded lesson never times out. Bytes that still arrive are progress
    // too: starting again on a slow network would throw away what already came.
    const timer = setTimeout(() => {
      transport.current?.pause();
      const freshGrant = !!refresh.current && Date.now() - grantAt.current >= 45000;
      if (kind === "file" && (!alternate || freshGrant)) {
        resume.current = pendingSeek.current?.target ?? lastPosition.current;
        if (freshGrant) setRenewing(true);
        pendingSeek.current = null;
        scrub(null);
        setState(initial);
        // An old link is renewed in the same player first. The second player is only for a phone whose own one cannot play the file.
        if (status === "error" || !freshGrant) setAlternate(true);
        setVisible(true);
      } else {
        timeout(true);
      }
    }, status === "error" ? 0 : canRecover ? 20000 : 30000);
    return () => clearTimeout(timer);
  }, [status, duration, requested, playing, state.position, state.buffered, canRecover, stalled, protection, renewing, refreshable]);
  useFocusEffect(
    useCallback(() => {
      if (!full) return;
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        if(locked) { lock(false); setVisible(true); return true; }
        setMode("inline");
        return true;
      });
      return () => subscription.remove();
    }, [full, locked, setMode]),
  );
  useFocusEffect(
    useCallback(
      () => () => {
        if (lastPosition.current > 0) resume.current = lastPosition.current;
        intent.current = false;
        requestPlay(false);
        transport.current?.pause();
      },
      [],
    ),
  );
  function toggle() {
    intent.current = !(playing || intent.current);
    requestPlay(intent.current);
    if (!intent.current) transport.current?.pause();
    else {
      if (duration && position >= duration) seek(0);
      transport.current?.play();
    }
    wake();
  }
  function seek(value: number) {
    if (!duration) { scrub(null); wake(); return; }
    const target = boundedTime(value, duration);
    watched.current.last = null;
    pendingSeek.current = { at: Date.now(), target };
    lastPosition.current = target;
    setState((previous) => ({ ...previous, position: target }));
    transport.current?.seek(target);
    scrub(null);
    wake();
  }
  function step(direction: -1 | 1) {
    seek((pendingSeek.current?.target ?? position) + direction * 5);
  }
  function rotate() {
    setMode(landscape ? "inline" : "landscape");
  }
  const skip = (direction: -1 | 1) => (
    <Pressable accessibilityRole="button" accessibilityLabel={direction < 0 ? "Back five seconds" : "Forward five seconds"}
      disabled={!duration} onPress={() => step(direction)}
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
  if (protection === "pending") return <View style={{ flex: 1, backgroundColor: "#060606" }} />;
  if (protection === "denied") return <View style={styles.center}>
    <Text accessibilityRole="alert" style={styles.text}>Screen protection could not start.</Text>
    <Pressable accessibilityRole="button" onPress={onRetry} style={styles.action}><Text style={styles.text}>Retry video</Text></Pressable>
  </View>;
  return (
    <View style={{ flex: 1, backgroundColor: "#060606", overflow: "hidden" }}>
      <Stack.Screen
        options={{
          gestureEnabled: !locked,
          orientation: landscape ? "landscape" : "portrait",
          statusBarHidden: full,
          navigationBarHidden: full,
        }}
      />
      {/* Native video and WebView children can become Android touch targets.
          Only hand input to the WebView when it owns the transport. */}
      <View collapsable={false} pointerEvents={locked ? "none" : status === "provider" || providerControls ? "auto" : "none"} style={StyleSheet.absoluteFill}>
        {!renewing && !failed && <LessonSurface key={fileUrl + (alternate ? ":alternate" : ":native")} alternate={alternate} url={fileUrl} kind={kind} label={label} transport={transport} report={report} />}
      </View>
      {locked && !failed ? (
        <View style={[StyleSheet.absoluteFill,{justifyContent:"center",alignItems:"flex-start",paddingHorizontal:26}]} onStartShouldSetResponder={()=>true}>
          <Pressable accessibilityRole="button" accessibilityLabel="Unlock player" hitSlop={10} onPress={()=>{lock(false);wake();}} style={[styles.skip,{backgroundColor:"#211713AA"}]}>
            <Ionicons name="lock-closed" size={21} color="#FFE6D7"/>
          </Pressable>
        </View>
      ) : failed ? (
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
      ) : status === "provider" || providerControls ? (
        <View
          style={{ position: "absolute", top: 4, right: 4, backgroundColor: "#131313AB", borderRadius: 12 }}
        >
          {providerControls && icon("close", "Return to tutorial controls", () => setProviderControls(false))}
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
            sample={() => ({ position: pendingSeek.current?.target ?? position, duration })}
            onSeek={seek}
            onRate={(value) => transport.current?.rate(value)}
            onSwipeDown={() => setMode("portrait")}
            onSwipeUp={() => setMode("landscape")}
            onTap={() => {
              if (visible && playing) { clearTimeout(idle.current); setVisible(false); }
              else wake();
            }}
          >
          {status === "loading" && requested && (
            <View pointerEvents="none" accessibilityLabel="Video loading" style={{ position: "absolute", left: 14, top: full ? 72 : 12 }}>
              <InlineLoading size="small" color="white" />
            </View>
          )}
          {controls ? (
            <View pointerEvents="box-none" style={[styles.center, { flexDirection: "row", gap: 20 }]}>
              {skip(-1)}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={playing || requested ? "Pause video" : "Play video"}
                onPress={toggle}
                style={{
                  width: 54,
                  height: 54,
                  borderRadius: 27,
                  backgroundColor: "#A73F21E8",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Ionicons name={playing || requested ? "pause" : "play"} color="white" size={30} />
              </Pressable>
              {skip(1)}
            </View>
          ) : null}
          {controls && (
            <>
              <View pointerEvents="box-none" style={[styles.row, { zIndex: 2, top: full ? 25 : 0 }]}>
                {full && icon("chevron-down", "Exit full screen", () => setMode("inline"))}
                {full && icon("lock-open-outline", "Lock in landscape", () => {setQualityMenu(false); setMode("landscape");lock(true);})}
                <Text
                  numberOfLines={1}
                  pointerEvents="none"
                  style={[styles.text, { flex: 1, paddingLeft: full ? 0 : 8, fontFamily: theme.font.medium }]}
                >
                  {full ? label : ""}
                </Text>
                {kind === "embed" ? <Pressable accessibilityRole="button" accessibilityLabel="Video quality" onPress={() => { setProviderControls(true); wake(); }} style={styles.action}><Text style={styles.text}>Quality</Text></Pressable> : choices.length && selectQuality ? <Pressable accessibilityRole="button" accessibilityLabel="Video quality" onPress={() => { setQualityMenu(v=>!v); wake(); }} style={styles.action}><Text style={styles.text}>{selectedQuality === "original" ? "Original" : `${selectedQuality}p`}</Text></Pressable> : <Text style={styles.text}>{state.quality ? `${state.quality}p` : "Original"}</Text>}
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
              <View pointerEvents="box-none" style={[styles.row, { zIndex: 2, bottom: full ? 16 : 0, gap: 3, paddingHorizontal: 10, borderRadius:12, backgroundColor:"#0005" }]}>
                <Text style={[styles.text, styles.clock]}>{playbackTime(position)}</Text>
                <View style={{ flex: 1, height: 44, minWidth: 54, marginHorizontal: 4 }}>
                  <VideoTimeline
                    value={position}
                    duration={duration}
                    buffered={state.buffered}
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
          {qualityMenu && kind === "file" && <View style={{position:"absolute",right:10,top:full?78:50,zIndex:5,backgroundColor:"#171717",borderRadius:12,padding:8,minWidth:140}}>
            {(["original", ...choices] as const).map(q=><Pressable key={q} disabled={qualityBusy} accessibilityRole="button" accessibilityLabel={q === "original" ? "Original quality" : `${q}p quality`} accessibilityState={{selected:q===selectedQuality,disabled:qualityBusy}} onPress={()=>void changeQuality(q)} style={{minHeight:40,justifyContent:"center",paddingHorizontal:10}}><Text style={styles.text}>{q === "original" ? "Original" : `${q}p`}{q===selectedQuality ? " ✓" : ""}</Text></Pressable>)}
            {qualityBusy && <InlineLoading color="white" />}{!!qualityError && <Text accessibilityRole="alert" style={styles.text}>{qualityError}</Text>}
          </View>}
          </LessonGestures>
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
