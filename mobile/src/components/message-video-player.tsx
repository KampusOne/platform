import { useEvent, useEventListener } from "expo";
import { Ionicons } from "@expo/vector-icons";
import { VideoView, useVideoPlayer } from "expo-video";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { boundedTime, lessonPosition, type PendingSeek } from "@/src/lib/learning-playback";
import { createNativeMediaLifetime } from "@/src/lib/native-media-lifetime";
import { useActiveScreen } from "@/src/lib/use-active-screen";
import { FAST_VIDEO_BUFFER_OPTIONS } from "@/src/lib/video-source";
import { LessonGestures } from "./lesson-gestures";
import { SocialVideoControls, socialSpeeds } from "./social-video-controls";

type Props = {uri: string; autoPlay?: boolean; onError(): void};
export function MessageVideoPlayer({uri, autoPlay = false, onError}: Props) {
  const active = useActiveScreen();
  const [wantsPlay, setWantsPlay] = useState(autoPlay);
  const [speed, setSpeed] = useState(1);
  const [scrub, setScrub] = useState<number | null>(null);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [clean, setClean] = useState(false);
  const seeking = useRef<PendingSeek | null>(null);
  // Only the scoped attachment cache may persist this URI.
  const player = useVideoPlayer(uri, native => {
    native.loop = true;
    native.timeUpdateEventInterval = .2;
    if (Platform.OS !== "web") native.bufferOptions = FAST_VIDEO_BUFFER_OPTIONS;
  });
  const lifetime = useMemo(() => createNativeMediaLifetime(), [player]);
  useLayoutEffect(() => {
    lifetime.activate();
    return () => lifetime.dispose();
  }, [lifetime]);
  const {isPlaying} = useEvent(player, "playingChange", {isPlaying:player.playing});
  const {muted} = useEvent(player, "mutedChange", {muted:player.muted});
  const {status} = useEvent(player, "statusChange", {status:player.status});
  useEventListener(player, "sourceLoad", event => {
    if (Number.isFinite(event.duration)) setDuration(Math.max(0,event.duration));
  });
  useEventListener(player, "timeUpdate", event => {
    lifetime.run(() => {
      if (Number.isFinite(player.duration) && player.duration > 0) {
        const value = lessonPosition(event.currentTime, player.duration, seeking.current, Date.now());
        seeking.current = value.pending;
        setDuration(player.duration);
        setPosition(value.position);
      }
    });
  });
  useEffect(() => {
    if (status === "error") onError();
  }, [status, onError]);
  useEffect(() => {
    lifetime.run(() => {
      if (status === "readyToPlay" && Number.isFinite(player.duration)) setDuration(Math.max(0,player.duration));
      if (!active || !wantsPlay) player.pause();
      else if (status === "readyToPlay" && !player.playing) player.play();
    });
  }, [player, lifetime, active, wantsPlay, status]);

  const seek = (seconds: number) => lifetime.run(() => {
    if (player.status !== "readyToPlay" || !duration) return;
    const target = boundedTime(seconds,duration);
    seeking.current = { target, at: Date.now() };
    setPosition(target);
    player.currentTime = target;
  });
  const toggle = () => {
    if (!isPlaying && wantsPlay) lifetime.run(() => player.play());
    else setWantsPlay(!isPlaying);
  };
  return (
    <View style={{...StyleSheet.absoluteFill,backgroundColor:"#080808",alignItems:"center",justifyContent:"center"}}>
      <VideoView player={player} nativeControls={false} surfaceType="textureView" contentFit="contain" playsInline
        accessibilityLabel="Message video" style={{...StyleSheet.absoluteFill,width:"100%",height:"100%"}} />
      <LessonGestures position={position} duration={duration} rate={speed} playing={isPlaying}
        sample={() => lifetime.run(() => ({position:player.currentTime, duration:player.duration})) ?? {position,duration}}
        onSeek={seek} onRate={rate => lifetime.run(() => {player.preservesPitch = true; player.playbackRate = rate;})}
        onTap={() => setClean(value => !value)} />
      {!isPlaying && status === "readyToPlay" &&
        <Pressable accessibilityLabel="Resume video" accessibilityRole="button" onPress={toggle}
          style={{width:56,height:56,borderRadius:28,backgroundColor:"#10101095",alignItems:"center",justifyContent:"center"}}>
          <Ionicons name="play" size={30} color="white" />
        </Pressable>}
      {(!clean || !isPlaying) && <SocialVideoControls elapsed={scrub ?? position} duration={duration} speed={speed}
        playing={isPlaying} muted={muted} ready={status === "readyToPlay"}
        onPlay={toggle} onSeek={seek} onPreview={setScrub}
        onSpeed={() => lifetime.run(() => {
          const next = socialSpeeds.find(rate => rate > speed) ?? 1;
          player.preservesPitch = true; player.playbackRate = next;
          setSpeed(next);
        })}
        onMute={() => lifetime.run(() => { player.muted = !player.muted; })} />}
    </View>
  );
}
