import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LessonArtwork } from "./lesson-artwork";
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useAppearance } from "@/src/lib/appearance";
import { PlaybackSlider } from "./playback-slider";
import { InlineLoading } from "./skeleton";

const speeds = [1, 1.25, 1.5, 2];
const time = (value: number) => {
  const seconds = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
type Props = {
  title?: string;
  artist?: string;
  album?: string;
  cover?: string | null | undefined;
  url: string;
  studio?: boolean;
  continueOnEnd?:boolean;
  autoPlay?:boolean;
  initialSeconds?: number;
  initialSpeed?: number;
  onPlayback?: (seconds: number, duration: number, speed: number, playing: boolean, ended: boolean) => void;
  onStop?: () => void;
  onRetry: () => void;
  onPrevious?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  chapter?: string | undefined;
};

export function AudiobookPlayer({
  url,
  initialSeconds = 0,
  initialSpeed = 1,
  onPlayback,
  onStop,
  onRetry,
  onPrevious,
  onNext,
  chapter,
  studio,
  continueOnEnd, autoPlay,
  title,
  album,
  artist,
  cover,
}: Props) {
  const { theme } = useAppearance();
  const player = useAudioPlayer(url, { updateInterval: 250, downloadFirst: false });
  const status = useAudioPlayerStatus(player);
  const [preview, setPreview] = useState<number | null>(null);
  // Where a jump goes, until the player says that it is there. The player reports a few times a second only, so without this
  // the line jumps back for a moment and the next press counts from the old place.
  const [landing, setLanding] = useState<{ at: number; settled: boolean } | null>(null);
  const [repeat, setRepeat] = useState(false),
    [speed, setSpeed] = useState(initialSpeed);
  const [busy, setBusy] = useState(false),
    [actionError, setActionError] = useState(""),
    [timedOut, setTimedOut] = useState(false);
  const alive = useRef(true),
    pending = useRef(false),
    moved = useRef(false);
  const locked = useRef(false);
  const [backgroundError, warn] = useState(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (locked.current) {
        try {
          player.clearLockScreenControls();
        } catch {
          /* Expo may already have released the player. */
        }
        void setAudioModeAsync({ shouldPlayInBackground: false }).catch(() => undefined);
        locked.current = false;
      }
    };
  }, [player]);
  useEffect(() => {
    if (status.isLoaded && !status.isBuffering) {
      setTimedOut(false);
      return;
    }
    const timer = setTimeout(() => setTimedOut(true), 15000);
    return () => clearTimeout(timer);
  }, [status.isLoaded, status.isBuffering]);
  useEffect(() => {
    if (!landing) return;
    // At first a report from before the jump may still arrive, so nothing is believed yet. Later the goal is given up.
    const timer = setTimeout(
      () => setLanding(landing.settled ? null : { at: landing.at, settled: true }),
      landing.settled ? 1200 : 350,
    );
    return () => clearTimeout(timer);
  }, [landing]);
  useEffect(() => {
    if (landing?.settled && Math.abs(status.currentTime - landing.at) < 1) setLanding(null);
  }, [landing, status.currentTime]);
  const error =
    actionError ||
    (timedOut || status.playbackState === "error" || ("error" in status && status.error)
      ? "Audio could not load. Check your connection and try again."
      : "");
  const ready = status.isLoaded && !error;
  const duration = Number.isFinite(status.duration) ? Math.max(0, status.duration) : 0;
  const position = Math.min(
    duration,
    Math.max(0, preview ?? landing?.at ?? (Number.isFinite(status.currentTime) ? status.currentTime : 0)),
  );
  const run = async (action: () => void | Promise<void>) => {
    if (pending.current || !ready) return;
    pending.current = true;
    setBusy(true);
    setActionError("");
    try {
      await action();
    } catch {
      if (alive.current) {
        setLanding(null);
        setActionError("Audio could not play. Check your connection and try again.");
      }
    } finally {
      pending.current = false;
      if (alive.current) {
        setBusy(false);
        setPreview(null);
        // Somebody moved the slider while something else was on its way.
        if (queued.current !== null) void followSlider();
      }
    }
  };
  const jump = (value: number) => {
    const target = Math.min(duration, Math.max(0, value));
    moved.current = true;
    setLanding({ at: target, settled: false });
    return player.seekTo(target);
  };
  const seek = (value: number) => {
    void run(() => jump(value));
  };
  const restored = useRef(false);
  const togglePlayback = () => {
    void run(async () => {
      if (status.playing) player.pause();
      else {
        // Somebody who moved the line before the first play wants to hear that place, not the saved one.
        if (!restored.current && !moved.current && initialSeconds > 0 && duration > 0) {
          await player.seekTo(initialSeconds < duration ? initialSeconds : 0);
          if (!alive.current) return;
        } else if (status.didJustFinish || (duration > 0 && status.currentTime >= duration)) {
          await player.seekTo(0);
          if (!alive.current) return;
        }
        if (!restored.current && speed !== 1) player.setPlaybackRate(speed);
        restored.current = true;
        if (title && !locked.current) {
          try {
            await setAudioModeAsync({
              allowsRecording: false,
              playsInSilentMode: true,
              shouldPlayInBackground: true,
              interruptionMode: "doNotMix",
            });
            if (!alive.current) return;
            player.setActiveForLockScreen(
              true,
              { title, artist: artist || "KampusOne", albumTitle: album || title },
              { showSeekForward: true, showSeekBackward: true },
            );
            locked.current = true;
            warn(false);
          } catch {
            if (alive.current) warn(true);
          }
        }
        if (alive.current) player.play();
      }
    });
  };
  const started=useRef(false), advanced=useRef(false);
  useEffect(()=>{
    if (autoPlay && ready && !started.current && (initialSeconds <= 0 || duration > 0)) {
      started.current=true;
      if(!status.playing)togglePlayback();
    }
    if (continueOnEnd && status.didJustFinish && !repeat && !advanced.current) {
      advanced.current=true;
      onNext?.();
    }
  },[autoPlay,ready,status.playing,status.didJustFinish,continueOnEnd,repeat,onNext,duration,initialSeconds]);
  const playback = useRef(onPlayback);
  playback.current = onPlayback;
  useEffect(() => {
    // Skip transient zero positions during a resumed seek, and never save the
    // gesture preview as played time. Completed clips advance through onNext.
    if (!ready || busy || pending.current || !restored.current || duration <= 0) return;
    const seconds = Number.isFinite(status.currentTime) ? Math.max(0, Math.min(status.currentTime, duration)) : 0;
    playback.current?.(seconds, duration, speed, status.playing, status.didJustFinish && !repeat);
  }, [ready, busy, duration, status.currentTime, speed, status.playing, status.didJustFinish, repeat]);
  const queued = useRef<number | null>(null);
  const gestureSeek = (value: number) => {
    if (!ready) return;
    queued.current = value;
    if (!pending.current) void followSlider();
  };
  const followSlider = () =>
    run(async () => {
      while (queued.current !== null && alive.current) {
        const target = queued.current;
        queued.current = null;
        await jump(target);
      }
    });
  const controlStyle = {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  };
  const disabled = !ready || busy;
  return (
    <View
      accessibilityLabel="Audiobook player"
      style={{
        paddingHorizontal: title ? 16 : 18,
        paddingVertical: title ? 0 : 18,
        gap: 6,
        backgroundColor: title ? theme.canvas : theme.surface,
        borderRadius: 18,
      }}
    >
      {title ? (
        <LessonArtwork
          title={title}
          artist={artist || "KampusOne"}
          album={album || title}
          cover={cover}
          position={position}
          duration={duration}
          playing={status.playing}
          rate={speed}
          onTap={togglePlayback}
          onSeek={gestureSeek}
          onRate={(rate) => {
            if (ready) player.setPlaybackRate(rate);
          }}
          {...(onNext ? { onSwipeUp: onNext } : {})}
          {...(onPrevious ? { onSwipeDown: onPrevious } : {})}
        />
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 9, marginBottom: 4 }}>
          <Ionicons name="headset-outline" size={24} color={theme.deepBrand} />
          <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12 }}>
            {studio ? "Kira Studio" : "Audiobook"}
          </Text>
          {studio && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop audio"
              disabled={disabled}
              onPress={() => {
                if (onStop) return onStop();
                void run(async () => {
                  player.pause();
                  await player.seekTo(0);
                });
              }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginLeft: "auto",
                minHeight: 44,
                paddingHorizontal: 10,
                gap: 6,
                borderRadius: 16,
                backgroundColor: theme.surfaceTint,
                opacity: disabled ? 0.45 : 1,
              }}
            >
              <Ionicons name="stop" size={14} color={theme.deepBrand} />
              <Text style={{ color: theme.deepBrand, fontFamily: theme.font.semibold, fontSize: 12 }}>
                Stop
              </Text>
            </Pressable>
          )}
        </View>
      )}
      <PlaybackSlider
        value={position}
        duration={duration}
        // It stays usable while a jump is on its way: a control that goes dead under the thumb or the arrow keys loses them.
        disabled={!ready || duration <= 0}
        color={theme.deepBrand}
        trackColor={theme.border}
        valueText={`${time(position)} of ${time(duration)}`}
        onPreview={setPreview}
        onSeek={gestureSeek}
      />
      <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: -6, marginBottom: 10 }}>
        <Text
          style={{
            color: theme.textMuted,
            fontFamily: theme.font.medium,
            fontSize: 12,
            fontVariant: ["tabular-nums"],
          }}
        >
          {time(position)}
        </Text>
        <Text
          style={{
            color: theme.textMuted,
            fontFamily: theme.font.medium,
            fontSize: 12,
            fontVariant: ["tabular-nums"],
          }}
        >
          {time(duration)}
        </Text>
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          borderRadius: 36,
          backgroundColor: title ? theme.surface : undefined,
          paddingHorizontal: title ? 8 : 0,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={repeat ? "Turn repeat off" : "Repeat audio"}
          accessibilityState={{ selected: repeat, disabled }}
          disabled={disabled}
          onPress={() => {
            void run(() => {
              player.loop = !repeat;
              setRepeat(!repeat);
            });
          }}
          style={[
            controlStyle,
            { opacity: disabled ? 0.4 : 1, backgroundColor: repeat ? theme.surfaceTint : "transparent" },
          ]}
        >
          <Ionicons name="repeat" size={24} color={repeat ? theme.deepBrand : theme.textMuted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back 15 seconds"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => seek(position - 15)}
          style={[controlStyle, { opacity: disabled ? 0.4 : 1 }]}
        >
          <Ionicons name="play-back" size={21} color={theme.deepBrand} />
          <Text style={{ color: theme.deepBrand, fontFamily: theme.font.medium, fontSize: 9 }}>15</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={status.playing ? "Pause audio" : "Play audio"}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={togglePlayback}
          style={{
            width: 64,
            height: 64,
            borderRadius: 32,
            backgroundColor: theme.deepBrand,
            alignItems: "center",
            justifyContent: "center",
            opacity: disabled ? 0.5 : 1,
          }}
        >
          {status.isBuffering || (!status.isLoaded && !error) ? (
            <InlineLoading color={theme.warmWhite} size={24} />
          ) : (
            <Ionicons
              name={status.playing ? "pause" : "play"}
              size={30}
              color={theme.warmWhite}
              style={{ marginLeft: status.playing ? 0 : 3 }}
            />
          )}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Forward 15 seconds"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => seek(position + 15)}
          style={[controlStyle, { opacity: disabled ? 0.4 : 1 }]}
        >
          <Ionicons name="play-forward" size={21} color={theme.deepBrand} />
          <Text style={{ color: theme.deepBrand, fontFamily: theme.font.medium, fontSize: 9 }}>15</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Playback speed ${speed} times. Change speed`}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => {
            void run(() => {
              const next = speeds[(speeds.indexOf(speed) + 1) % speeds.length] ?? 1;
              player.setPlaybackRate(next);
              setSpeed(next);
            });
          }}
          style={[controlStyle, { opacity: disabled ? 0.4 : 1 }]}
        >
          <Text style={{ color: theme.deepBrand, fontFamily: theme.font.semibold, fontSize: 12 }}>
            {speed}×
          </Text>
        </Pressable>
      </View>
      {chapter ? (
        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 10 }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={studio ? "Previous part" : "Previous chapter"}
            accessibilityState={{ disabled: !onPrevious }}
            disabled={!onPrevious}
            onPress={onPrevious}
            style={[controlStyle, { opacity: onPrevious ? 1 : 0.35 }]}
          >
            <Ionicons name="play-skip-back" size={22} color={theme.deepBrand} />
          </Pressable>
          <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12 }}>{chapter}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={studio ? "Next part" : "Next chapter"}
            accessibilityState={{ disabled: !onNext }}
            disabled={!onNext}
            onPress={onNext}
            style={[controlStyle, { opacity: onNext ? 1 : 0.35 }]}
          >
            <Ionicons name="play-skip-forward" size={22} color={theme.deepBrand} />
          </Pressable>
        </View>
      ) : null}
      {backgroundError && (
        <Text accessibilityRole="alert" style={{ color: theme.textMuted }}>
          Lock screen controls aren’t available. You can keep listening here.
        </Text>
      )}
      {error ? (
        <View style={{ gap: 4, marginTop: 10 }}>
          <Text
            accessibilityRole="alert"
            style={{ color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12, lineHeight: 18 }}
          >
            {error}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry audio"
            onPress={onRetry}
            style={{ minHeight: 44, justifyContent: "center" }}
          >
            <Text style={{ color: theme.deepBrand, fontFamily: theme.font.semibold }}>Try again</Text>
          </Pressable>
        </View>
      ) : !status.isLoaded || status.isBuffering ? (
        <Text
          accessibilityLiveRegion="polite"
          style={{
            color: theme.textMuted,
            fontFamily: theme.font.body,
            fontSize: 12,
            textAlign: "center",
            marginTop: 8,
          }}
        >
          {status.isLoaded ? "Buffering audio…" : "Loading audio…"}
        </Text>
      ) : null}
    </View>
  );
}
