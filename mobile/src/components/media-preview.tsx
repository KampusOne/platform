import { LessonGestures } from "@/src/components/lesson-gestures";
import {useSignedMedia} from '@/src/lib/signed-media';
import { useEvent } from "expo";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Image,
  Platform,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { VideoView, useVideoPlayer } from "expo-video";
import { useAppearance } from "@/src/lib/appearance";
import { SkeletonBlock } from "@/src/components/skeleton";
import { downloadPostMedia } from "@/src/lib/media-downloads";
import { useToast } from "@/src/components/toast";
import { readVideoPlaybackSession, writeVideoPlaybackSession } from "@/src/lib/video-playback-session";
import { isFeedRoutePlaybackActive, subscribeFeedRoutePlayback, isFeedMuted, setFeedMuted, subscribeFeedMute } from "@/src/lib/feed-video-playback";
import { cachedVideoSource, FAST_VIDEO_BUFFER_OPTIONS, postPreviewAspect } from "@/src/lib/video-source";
import { createNativeMediaLifetime } from "@/src/lib/native-media-lifetime";

const playbackSpeeds = [1, 1.25, 1.5, 2] as const;

export type MediaPlaybackMode = "unmanaged" | "feed-autoplay" | "manual-managed";

export type MediaPlaybackHandle = {
  measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void;
  setViewportVisible(visible: boolean): void;
};

function formatClock(value: number) {
  if (!Number.isFinite(value) || value < 0) return "0:00";
  const total = Math.floor(value);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

type VideoProps = {
  url: string;
  label: string;
  watermark?: string;
  initialAspect?: number | undefined;
  onAspect?: ((value: number) => void) | undefined;
  playbackMode: MediaPlaybackMode;
  onPlaybackHandle?: ((handle: MediaPlaybackHandle | null) => void) | undefined;
  suspended: boolean;
  playbackKey?: string | undefined;
  frameHeight?: number | undefined;
  onWatch?: ((seconds:number, duration:number) => void) | undefined;
  onOpen?: ((state: { position: number; muted: boolean }) => void) | undefined;
};

/** Register the viewport before creating an expensive native player/source. */
function ManagedVideo(props: VideoProps) {
  const [activated, setActivated] = useState(props.playbackMode === 'unmanaged');
  const shell = useRef<View>(null);
  const visible = useRef(props.playbackMode === 'unmanaged');
  const nativeHandle = useRef<MediaPlaybackHandle | null>(null);
  const mounted = useRef(true);
  const [measured, setMeasured] = useState<number>();
  const release = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      nativeHandle.current = null;
      if (release.current) clearTimeout(release.current);
    };
  }, []);

  useEffect(() => {
    if (props.playbackMode === 'unmanaged' || !props.onPlaybackHandle) return;
    const handle: MediaPlaybackHandle = {
      measureInWindow(callback) {
        if (!mounted.current || !shell.current) { callback(0, 0, 0, 0); return; }
        shell.current.measureInWindow(callback);
      },
      setViewportVisible(value) {
        if (!mounted.current || visible.current === value) return;
        visible.current = value;
        nativeHandle.current?.setViewportVisible(value);
        if (release.current) clearTimeout(release.current);
        release.current = null;
        if (value) setActivated(true);
        else if (props.playbackMode === "feed-autoplay") {
          // FlatList retains the first cells. Pause immediately, keep brief
          // scroll reversals smooth, then release their paused network players.
          release.current = setTimeout(() => {
            if (!mounted.current || visible.current) return;
            release.current = null;
            setActivated(false);
          }, 1_500);
        }
      },
    };
    props.onPlaybackHandle(handle);
    return () => props.onPlaybackHandle?.(null);
  }, [props.playbackMode, props.onPlaybackHandle]);

  const registerNativeHandle = useCallback((handle: MediaPlaybackHandle | null) => {
    nativeHandle.current = handle;
    if (mounted.current) handle?.setViewportVisible(visible.current);
  }, []);
  const ratio = props.initialAspect ?? measured;
  const aspect = postPreviewAspect(ratio ?? 16 / 9);
  return <View ref={shell} collapsable={false} style={{ width: '100%' }}>
    {activated ? <Video {...props} initialAspect={ratio} onAspect={setMeasured} onPlaybackHandle={props.playbackMode === 'unmanaged' ? undefined : registerNativeHandle} /> :
      <Pressable accessibilityRole="button" accessibilityLabel={props.label}
        onPress={e => {
          e.stopPropagation();
          if (props.onOpen) props.onOpen({
            position: readVideoPlaybackSession(props.playbackKey)?.position ?? 0, muted: isFeedMuted(),
          });
          else setActivated(true);
        }}
        style={[styles.videoShell, props.frameHeight ? {height:props.frameHeight} : { aspectRatio: aspect }, { maxHeight: 440, backgroundColor: '#080808', justifyContent: 'center', alignItems: 'center' }]}>
        <Ionicons name="play" size={30} color="#FFFFFF" />
      </Pressable>}
  </View>;
}

function Video({
  url,
  label,
  watermark,
  initialAspect,
  onAspect,
  playbackMode,
  onPlaybackHandle,
  suspended,
  playbackKey,
  frameHeight,
  onWatch,
  onOpen,
}: VideoProps) {
  const { theme } = useAppearance();
  const toast = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<(typeof playbackSpeeds)[number]>(1);
  const [trackWidth, setTrackWidth] = useState(0);
  const [aspect, setAspect] = useState(initialAspect && initialAspect > 0 ? initialAspect : 16 / 9);
  const [seekHint, setSeekHint] = useState("");
  const [isViewportVisible, setIsViewportVisible] = useState(playbackMode === "unmanaged");
  const shellRef = useRef<View>(null);
  const videoView = useRef<VideoView>(null);
  const lastTap = useRef({ side: 0, at: 0 });
  const seekHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewportVisibleRef = useRef(playbackMode === "unmanaged");
  const resumeWhenVisibleRef = useRef(false);
  const manuallyPausedRef = useRef(false);
  const didApplyInitialFeedMute = useRef(false);
  const suspendedRef = useRef(suspended);
  const feedRouteActiveRef = useRef(playbackMode !== "feed-autoplay" || isFeedRoutePlaybackActive());

  const signedSource=useSignedMedia(url);
  const player = useVideoPlayer(signedSource?cachedVideoSource(signedSource):null, (instance) => {
    instance.loop = playbackMode === "feed-autoplay" || Boolean(onOpen);
    instance.preservesPitch = true; instance.playbackRate = 1;
    instance.bufferOptions = FAST_VIDEO_BUFFER_OPTIONS;
    if (playbackMode === "feed-autoplay") instance.muted = isFeedMuted();
  });
  const lifetime = useMemo(() => createNativeMediaLifetime(), [player]);
  // Expo's hook releases before subsequent passive-effect cleanups. Stop stale
  // list/viewability callbacks before they can read the released native player.
  useLayoutEffect(() => { lifetime.activate(); return () => lifetime.dispose(); }, [lifetime]);
  const playingEvent = useEvent(player, "playingChange", {
    isPlaying: player.playing,
  });
  const mutedEvent = useEvent(player, "mutedChange", {
    muted: player.muted,
  });
  const statusEvent = useEvent(player, "statusChange", {
    status: player.status,
  });
  const isPlaying = playingEvent?.isPlaying ?? player.playing;
  const isMuted = mutedEvent?.muted ?? player.muted;
  const status = statusEvent?.status ?? player.status;
  const error = statusEvent?.error;
  const managed = playbackMode !== "unmanaged";
  const feed = playbackMode === "feed-autoplay";
  const poster = playbackMode === "unmanaged" && !!onOpen;

  // Measure only forward playback while the foreground player is visible.
  // Fast seeks, stalls, loops and off-screen time never count as completion.
  const watch = useRef({key: playbackKey, seconds: 0, highWater: 0});
  useEffect(() => {
    if (!onWatch || !isPlaying || !isViewportVisible || suspended || !lifetime.isActive()) return;
    if (watch.current.key !== playbackKey) watch.current = {key: playbackKey, seconds: 0, highWater: 0};
    let previous = Number(player.currentTime), at = Date.now();
    const timer = setInterval(() => {
      if (!lifetime.isActive() || !viewportVisibleRef.current || suspendedRef.current || !player.playing) return;
      const now = Date.now(), elapsed = (now - at) / 1000;
      const current = Number(player.currentTime), length = Number(player.duration);
      const delta = current - previous;
      const unseen = current - Math.max(previous, watch.current.highWater);
      previous = current;
      at = now;
      if (!Number.isFinite(current + delta + length) || length <= 0 || elapsed <= 0 || elapsed > 2 ||
        unseen <= 0 || delta > elapsed * Math.max(1, player.playbackRate) + 0.2) return;
      watch.current.seconds = Math.min(length, watch.current.seconds + unseen);
      watch.current.highWater = current;
      onWatch(watch.current.seconds, length);
    }, 500);
    return () => clearInterval(timer);
  }, [onWatch,isPlaying,isViewportVisible,suspended,lifetime,player,playbackKey]);

  const setViewportVisible = useCallback((visible: boolean) => {
    if (!lifetime.isActive()) return;
    if (!visible && viewportVisibleRef.current && playbackMode === "feed-autoplay" && player.status === "readyToPlay") {
      writeVideoPlaybackSession(playbackKey, Number(player.currentTime), player.muted);
    }
    viewportVisibleRef.current = visible;
    setIsViewportVisible(visible);

    if (!visible || suspendedRef.current || (playbackMode === "feed-autoplay" && !feedRouteActiveRef.current)) {
      if (player.playing && !manuallyPausedRef.current) resumeWhenVisibleRef.current = true;
      player.pause();
      return;
    }

    if (playbackMode === "feed-autoplay") {
      const remembered = readVideoPlaybackSession(playbackKey);
      if (remembered) {
        if (Math.abs(Number(player.currentTime) - remembered.position) > 0.35) {
          player.currentTime = remembered.position;
        }
        player.muted = isFeedMuted();
        didApplyInitialFeedMute.current = true;
      } else if (!didApplyInitialFeedMute.current) {
        player.muted = isFeedMuted();
        didApplyInitialFeedMute.current = true;
      }
      if (!manuallyPausedRef.current) player.play();
      return;
    }

    if (resumeWhenVisibleRef.current && !manuallyPausedRef.current) {
      resumeWhenVisibleRef.current = false;
      player.play();
    }
  }, [playbackKey, playbackMode, player, lifetime]);

  useEffect(() => {
    if (playbackMode !== "feed-autoplay") return;
    return subscribeFeedMute(value => { if (lifetime.isActive()) player.muted = value; });
  }, [playbackMode, player, lifetime]);

  useEffect(() => {
    if (playbackMode !== "feed-autoplay") return;
    return subscribeFeedRoutePlayback((active) => {
      if (!lifetime.isActive()) return;
      feedRouteActiveRef.current = active;
      if (!active) {
        if (player.playing && !manuallyPausedRef.current) resumeWhenVisibleRef.current = true;
        player.pause();
        return;
      }
      if (!viewportVisibleRef.current || suspendedRef.current || manuallyPausedRef.current) return;
      const remembered = readVideoPlaybackSession(playbackKey);
      if (remembered) {
        if (Math.abs(Number(player.currentTime) - remembered.position) > 0.35) {
          player.currentTime = remembered.position;
        }
        player.muted = isFeedMuted();
        didApplyInitialFeedMute.current = true;
      } else if (!didApplyInitialFeedMute.current) {
        player.muted = isFeedMuted();
        didApplyInitialFeedMute.current = true;
      }
      player.play();
    });
  }, [playbackKey, playbackMode, player, lifetime]);

  useEffect(() => {
    if (!managed || !onPlaybackHandle) return;
    const handle: MediaPlaybackHandle = {
      measureInWindow(callback) {
        if (!lifetime.isActive()) { callback(0, 0, 0, 0); return; }
        const node = shellRef.current;
        if (!node) {
          callback(0, 0, 0, 0);
          return;
        }
        node.measureInWindow(callback);
      },
      setViewportVisible,
    };
    onPlaybackHandle(handle);
    return () => onPlaybackHandle(null);
  }, [managed, onPlaybackHandle, setViewportVisible, lifetime]);

  useEffect(() => {
    if (!lifetime.isActive()) return;
    suspendedRef.current = suspended;
    if (suspended) {
      if (player.playing && !manuallyPausedRef.current) resumeWhenVisibleRef.current = true;
      player.pause();
      return;
    }
    if (
      viewportVisibleRef.current &&
      resumeWhenVisibleRef.current &&
      !manuallyPausedRef.current &&
      (playbackMode !== "feed-autoplay" || feedRouteActiveRef.current)
    ) {
      resumeWhenVisibleRef.current = false;
      player.play();
    }
  }, [playbackMode, player, suspended, lifetime]);

  useEffect(() => {
    const update = () => {
      if (!lifetime.isActive()) return;
      const nextPosition = Number(player.currentTime);
      const nextDuration = Number(player.duration);
      if (Number.isFinite(nextPosition)) setPosition(Math.max(0, nextPosition));
      if (Number.isFinite(nextDuration)) setDuration(Math.max(0, nextDuration));
      const size = player.videoTrack?.size ?? player.availableVideoTracks?.[0]?.size;
      if (!initialAspect && size && size.width > 0 && size.height > 0) {
        setAspect(size.width / size.height);
        onAspect?.(size.width / size.height);
      }
    };
    update();
    // Off-screen feed videos stay paused without waking React four times per second.
    const shouldPoll = !feed && !poster && (!managed || (isViewportVisible && !suspended));
    const timer = shouldPoll ? setInterval(update, 500) : null;
    return () => {
      if (timer) clearInterval(timer);
      if (seekHintTimer.current) clearTimeout(seekHintTimer.current);
    };
  }, [initialAspect, onAspect, isViewportVisible, managed, player, status, suspended, lifetime, feed, poster]);

  const progress = duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0;
  function seekBy(seconds: number) {
    if (!lifetime.isActive()) return;
    try {
      player.seekBy(seconds);
    } catch {
      const next = Math.max(0, Math.min(duration || Number(player.duration) || 0, position + seconds));
      player.currentTime = next;
    }
  }

  function openViewer() {
    if (!onOpen || !lifetime.isActive()) return false;
    const current = Math.max(0, Number(player.currentTime) || 0);
    writeVideoPlaybackSession(playbackKey, current, player.muted);
    if (player.playing && !manuallyPausedRef.current) resumeWhenVisibleRef.current = true;
    player.pause();
    onOpen({ position: current, muted: player.muted });
    return true;
  }

  function doubleTap(side: number) {
    const now = Date.now();
    if (lastTap.current.side === side && now - lastTap.current.at < 330) {
      seekBy(side * 5);
      setSeekHint(side < 0 ? "−5 seconds" : "+5 seconds");
      if (seekHintTimer.current) clearTimeout(seekHintTimer.current);
      seekHintTimer.current = setTimeout(() => setSeekHint(""), 700);
    }
    lastTap.current = { side, at: now };
  }

  function cycleSpeed() {
    if (!lifetime.isActive()) return;
    const index = playbackSpeeds.indexOf(speed);
    const next = playbackSpeeds[(index + 1) % playbackSpeeds.length] ?? 1;
    player.preservesPitch = true; player.playbackRate = next;
    setSpeed(next);
  }

  function seekFromTrack(locationX: number) {
    if (!lifetime.isActive() || !trackWidth || !duration) return;
    player.currentTime = Math.max(0, Math.min(duration, (locationX / trackWidth) * duration));
  }

  return (
    <View ref={shellRef} style={[styles.videoShell, { backgroundColor: "#080808" }]}>
      <VideoView
        ref={videoView}
        accessibilityLabel={label}
        player={player}
        nativeControls={false}
        contentFit={feed || poster ? "cover" : "contain"}
        surfaceType="textureView"
        style={[styles.video, frameHeight ? {height:frameHeight} : { aspectRatio: postPreviewAspect(aspect), maxHeight: 440 }]}
      />

      {feed ? <LessonGestures allowParentScroll position={position} duration={duration} rate={speed} playing={isPlaying}
        sample={() => lifetime.run(() => ({position:player.currentTime, duration:player.duration})) ?? {position:0,duration:0}}
        onSeek={next => lifetime.run(() => { player.currentTime=next; })}
        onRate={rate => lifetime.run(() => { player.preservesPitch = true; player.playbackRate =rate; })}
        onTap={() => { if (feedRouteActiveRef.current) openViewer(); }}
      /> : <View style={styles.seekZones}>
        <Pressable accessible={false} onPress={(event) => { event.stopPropagation(); if (!openViewer()) doubleTap(-1); }} style={{ flex: 1 }} />
        <Pressable accessible={false} onPress={(event) => { event.stopPropagation(); if (!openViewer()) doubleTap(1); }} style={{ flex: 1 }} />
      </View>}
      {seekHint ? <View pointerEvents="none" style={styles.seekFeedback}><Text style={styles.speedText}>{seekHint}</Text></View> : null}

      {status === "loading" && !feed ? <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <SkeletonBlock width="100%" height="100%" radius={14} />
      </View> : null}

      {status === "error" ? (
        <View style={styles.errorOverlay}>
          <Ionicons name="alert-circle-outline" size={28} color="#FFFFFF" />
          <Text style={styles.errorText}>
            {error?.message || "This video could not load."}
          </Text>
        </View>
      ) : null}

      {feed ? (
        <Pressable accessibilityRole="button" accessibilityLabel={isMuted ? "Unmute video" : "Mute video"}
          hitSlop={6} onPress={event => { event.stopPropagation(); setFeedMuted(!isMuted); }}
          style={styles.sound}>
          <Ionicons name={isMuted ? "volume-mute" : "volume-high"} size={17} color="#fff" />
        </Pressable>
      ) : poster ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Play video full screen"
          onPress={event => { event.stopPropagation(); openViewer(); }}
          style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
          <View style={{ padding: 12, borderRadius: 25, backgroundColor: "#1814139D" }}>
            <Ionicons name="play" color="#fff" size={23} />
          </View>
        </Pressable>
      ) : <View style={styles.controls}>
        <View style={styles.controlRow}>
          <Pressable accessibilityLabel="Back 5 seconds" onPress={(event) => { event.stopPropagation(); seekBy(-5); }} style={styles.iconButton}>
            <Ionicons name="play-back" size={19} color="#FFFFFF" />
          </Pressable>
          <Pressable
            accessibilityLabel={isPlaying ? "Pause video" : "Play video"}
            accessibilityState={{ disabled: managed && !isViewportVisible }}
            disabled={managed && !isViewportVisible}
            onPress={(event) => {
              event.stopPropagation();
              if (!lifetime.isActive()) return;
              if (isPlaying) {
                manuallyPausedRef.current = true;
                resumeWhenVisibleRef.current = false;
                player.pause();
              } else {
                manuallyPausedRef.current = false;
                player.play();
              }
            }}
            style={[styles.playButton, managed && !isViewportVisible && styles.disabledControl]}
          >
            <Ionicons name={isPlaying ? "pause" : "play"} size={23} color="#FFFFFF" />
          </Pressable>
          <Pressable accessibilityLabel="Forward 5 seconds" onPress={(event) => { event.stopPropagation(); seekBy(5); }} style={styles.iconButton}>
            <Ionicons name="play-forward" size={19} color="#FFFFFF" />
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="adjustable"
          accessibilityLabel="Video progress"
          onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
          onPress={(event) => { event.stopPropagation(); seekFromTrack(event.nativeEvent.locationX); }}
          style={styles.progressTouch}
        >
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress * 100}%` }]} />
          </View>
        </Pressable>

        <View style={styles.bottomRow}>
          <Text style={styles.timeText}>
            {formatClock(position)} / {formatClock(duration)}
          </Text>
          <View style={styles.bottomActions}>
            <Pressable
              accessibilityLabel={isMuted ? "Unmute video" : "Mute video"}
              onPress={(event) => {
                event.stopPropagation();
                if (!lifetime.isActive()) return;
                player.muted = !isMuted;
              }}
              style={styles.iconButton}
            >
              <Ionicons name={isMuted ? "volume-mute-outline" : "volume-high-outline"} size={19} color="#FFFFFF" />
            </Pressable>
            <Pressable accessibilityLabel="View video full screen" onPress={(event) => { event.stopPropagation(); void videoView.current?.enterFullscreen(); }} style={styles.iconButton}><Ionicons name="expand-outline" size={19} color="#FFFFFF" /></Pressable>
            <Pressable accessibilityLabel={`Playback speed ${speed} times`} onPress={(event) => { event.stopPropagation(); cycleSpeed(); }} style={styles.speedButton}>
              <Text style={styles.speedText}>{speed}×</Text>
            </Pressable>
            <Pressable accessibilityLabel="More video options" onPress={(event) => { event.stopPropagation(); setMenuOpen(true); }} style={styles.iconButton}>
              <Ionicons name="ellipsis-horizontal" size={20} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
      </View>}

      <Modal visible={menuOpen} transparent animationType="fade" onRequestClose={() => setMenuOpen(false)}>
        <View style={styles.modalRoot}>
          <Pressable accessibilityLabel="Close video options" onPress={() => setMenuOpen(false)} style={StyleSheet.absoluteFill} />
          <View style={[styles.menu, { backgroundColor: theme.canvas, borderColor: theme.border }]}>
            <Text style={[styles.menuTitle, { color: theme.text }]}>Video</Text>
            {Platform.OS === 'android' && /^https:\/\//.test(url) ? <Pressable
              accessibilityRole="button"
              onPress={() => {
                setMenuOpen(false);
                void downloadPostMedia(url,true,watermark).catch(error=>toast(error.message,'error'));
              }}
              style={styles.menuRow}
            >
              <Ionicons name="download-outline" size={20} color={theme.deepBrand} />
              <View style={styles.menuCopy}>
                <Text style={[styles.menuLabel, { color: theme.text }]}>Download video</Text>
                <Text style={[styles.menuDetail, { color: theme.textMuted }]}>
                  Save to your gallery with a KampusOne watermark.
                </Text>
              </View>
            </Pressable> : null}
            <Pressable accessibilityRole="button" onPress={() => setMenuOpen(false)} style={styles.menuRow}>
              <Ionicons name="close-outline" size={20} color={theme.textMuted} />
              <Text style={[styles.menuLabel, { color: theme.text }]}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

export function MediaPreview({
  url,
  video = false,
  label = "Attached media",
  watermark,
  initialAspect,
  playbackMode = "unmanaged",
  onPlaybackHandle,
  suspended = false,
  playbackKey,
  frameHeight,
  onWatch,
  onOpen,
}: {
  url: string;
  video?: boolean;
  label?: string;
  watermark?: string;
  initialAspect?: number | undefined;
  playbackMode?: MediaPlaybackMode;
  onPlaybackHandle?: ((handle: MediaPlaybackHandle | null) => void) | undefined;
  suspended?: boolean;
  playbackKey?: string | undefined;
  frameHeight?: number | undefined;
  onWatch?: ((seconds:number, duration:number) => void) | undefined;
  onOpen?: ((state: { position: number; muted: boolean }) => void) | undefined;
}) {
  const { theme } = useAppearance();
  const [error, setError] = useState(false);

  return (
    <View style={{ marginVertical: frameHeight ? 0 : 10 }}>
      {video ? (
        <ManagedVideo
          key={url}
          url={url}
          label={label}
          initialAspect={initialAspect}
          playbackMode={playbackMode}
          onPlaybackHandle={onPlaybackHandle}
          suspended={suspended}
          playbackKey={playbackKey}
          frameHeight={frameHeight}
          onWatch={onWatch}
          onOpen={onOpen}
          {...(watermark ? { watermark } : {})}
        />
      ) : error ? (
        <Text style={{ color: theme.error }}>This image could not load.</Text>
      ) : (
        <Image
          accessibilityLabel={label}
          source={{ uri: url }}
          onError={() => setError(true)}
          resizeMode="contain"
          style={{ height: 240, width: "100%", borderRadius: 12 }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  sound: { position: "absolute", right: 9, bottom: 9, width: 34, height: 34, borderRadius: 17,
    justifyContent: "center", alignItems: "center", backgroundColor: "rgba(0,0,0,0.58)" },
  videoShell: {
    width: "100%",
    maxHeight: 440,
    borderRadius: 14,
    overflow: "hidden",
    position: "relative",
  },
  video: { width: "100%" },
  seekZones: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, flexDirection: "row" },
  seekFeedback: { position: "absolute", top: "30%", alignSelf: "center", padding: 12, borderRadius: 8, backgroundColor: "rgba(0,0,0,0.65)" },
  errorOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 24,
    backgroundColor: "rgba(24,20,18,0.78)",
  },
  errorText: { color: "#FFFFFF", fontSize: 12, textAlign: "center", lineHeight: 17 },
  controls: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    gap: 7,
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 8,
    backgroundColor: "rgba(20,16,14,0.62)",
  },
  controlRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 18 },
  iconButton: { minWidth: 38, minHeight: 36, alignItems: "center", justifyContent: "center" },
  playButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.18)",
  },
  progressTouch: { minHeight: 18, justifyContent: "center" },
  progressTrack: { height: 3, borderRadius: 2, overflow: "hidden", backgroundColor: "rgba(255,255,255,0.26)" },
  progressFill: { height: "100%", backgroundColor: "#FFFFFF" },
  bottomRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  bottomActions: { flexDirection: "row", alignItems: "center", gap: 4 },
  timeText: { color: "rgba(255,255,255,0.9)", fontSize: 10.5, fontWeight: "600" },
  speedButton: { minHeight: 34, minWidth: 42, alignItems: "center", justifyContent: "center" },
  speedText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  disabledControl: { opacity: 0.45 },
  modalRoot: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.35)", padding: 14 },
  menu: { borderWidth: 1, borderRadius: 20, padding: 14, gap: 4, maxWidth: 520, width: "100%", alignSelf: "center" },
  menuTitle: { fontSize: 16, fontWeight: "700", paddingHorizontal: 8, paddingBottom: 4 },
  menuRow: { minHeight: 50, flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 8 },
  menuCopy: { flex: 1, minWidth: 0 },
  menuLabel: { fontSize: 14, fontWeight: "600" },
  menuDetail: { fontSize: 10.5, lineHeight: 15, marginTop: 2 },
});
