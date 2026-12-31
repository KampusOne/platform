import { useEffect, useMemo, useRef, useState } from "react";
import { Animated,Easing, NativeModules, Platform, Pressable, Text, View } from "react-native";
import { lessonParts, lessonPosition, speechQueue, type LessonPosition } from "@/src/lib/kira-audio";
import { lessonBookmark, prepareSpeech } from "@/src/lib/kira-playback";
import { onDeviceCacheReset } from "@/src/lib/device-cache";
import { browserSpeaks } from "@/src/lib/browser-speech";
import { AudiobookPlayer } from "./audiobook-player";
import { BrowserVoice } from "./browser-voice";
import { KButton, useInk, Wave } from "./kira-design";

import {useReducedMotionPreference} from "./visual-system";
function PreparingSound({color}:{color:string}){
 const progress=useRef(new Animated.Value(0)).current;
 const reduced=useReducedMotionPreference();
 useEffect(()=>{
   if(reduced)return;
   const animation=Animated.loop(Animated.timing(progress,{toValue:1,duration:820,useNativeDriver:true,easing:Easing.linear}));
   animation.start();return ()=>animation.stop();
 },[progress,reduced]);
 return reduced?<Text style={{color}}>Preparing audio…</Text>:<Animated.View accessibilityRole="progressbar" style={{width:21,height:21,borderRadius:12,borderColor:color,borderWidth:2.5,borderRightColor:"transparent",transform:[{rotate:progress.interpolate({inputRange:[0,1],outputRange:["0deg","360deg"]})}]}}/>;
}
type Props = {
  compact?:boolean;
  text: string;
  available: boolean;
  podcast?: boolean;
  chapters?: string[] | undefined;
  lessonId?: string;
  onClose?:()=>void;
};
type Selection = LessonPosition & { refresh?: boolean };

export function Narration({ compact,text, available, podcast = false, chapters, lessonId, onClose }: Props) {
  const { t, ink, muted, pale, line, clay } = useInk();
  const local = Platform.OS==="android" && !!NativeModules?.KiraStudy?.narrate;
  const [remote, setRemote] = useState(available && !local);
  // On the web the browser's own voice takes over, without a server and without a daily limit.
  const [own, setOwn] = useState(!available && browserSpeaks());
  const [selection, select] = useState<Selection>();
  const [clip, loaded] = useState<{ selection: Selection; uri: string }>();
  const [error, fail] = useState(""),
    [paused, pause] = useState(false);
  const [playing, setPlaying] = useState(false),
    [complete, finish] = useState(false);
  const [closed, close] = useState(false);
  const position = useRef<LessonPosition | null>(null);
  const lastSaved = useRef<number>(0);
  const parts = useMemo(() => lessonParts(text, podcast, chapters), [text, podcast, chapters]);
  const book = useMemo(() => lessonBookmark(lessonId), [lessonId]);
  const queue = useMemo(
    () => speechQueue((i, signal, refresh) => prepareSpeech(parts[i]!.segment, remote, signal, refresh)),
    [parts, remote],
  );

  useEffect(() => {
    let alive = true;
    position.current = null;
    select(undefined);
    void book.read().then((saved) => {
      if (!alive) return;
      const start = lessonPosition(saved, parts.length);
      position.current = start;
      select(start);
    });
    return () => {
      alive = false;
      if (position.current) book.save(position.current);
    };
  }, [book, parts]);
  useEffect(() => {
    const reset = onDeviceCacheReset(() => {
      position.current = null;
      queue.clear();
      close(true);
    });
    return () => {
      reset();
      queue.clear();
    };
  }, [queue]);
  useEffect(() => {
    let active = true;
    loaded(undefined);
    fail("");
    setPlaying(false);
    finish(false);
    if (!selection || paused || closed || own) {
      queue.clear();
      return;
    }
    if (!parts[selection.part]) {
      fail("There is no text to read.");
      return;
    }
    void queue.select(selection.part, selection.refresh).then(
      (uri) => {
        if (active) loaded({ selection, uri });
      },
      (e) => {
        if (!active) return;
        if (remote && Platform.OS==="android") setRemote(false);
        else if (browserSpeaks()) setOwn(true);
        else fail(e instanceof Error ? e.message : "Could not prepare this part.");
      },
    );
    // Selection changes intentionally retain the warm slot. The queue discards
    // anything else, including pending work on a jump to another chapter.
    return () => {
      active = false;
    };
  }, [queue, selection, paused, closed, own, parts,remote]);

  if (closed) return null;
  const index = selection?.part ?? 0;
  const part = parts[index];
  const current = part?.chapter ?? 0;
  const count = (parts.at(-1)?.chapter ?? 0) + 1;
  const first = parts.findIndex((p) => p.chapter === current);
  const next = parts.findIndex((p) => p.chapter > current);
  const partLabel = part
    ? "Part " + (index - first + 1) + " of " + ((next < 0 ? parts.length : next) - first)
    : "audio";
  const ready = !paused && selection && clip?.selection === selection;
  const go = (part: number, seconds = 0, refresh = false) => {
    if (!parts[part]) return;
    const start = { part, seconds, speed: position.current?.speed ?? 1, refresh };
    book.save(start);
    lastSaved.current = seconds;
    position.current = start;
    select(start);
    pause(false);
  };
  const stop = () => {
    if (position.current) book.save(position.current);
    queue.clear();
    pause(true);
  };
  const progress = (seconds: number, _duration: number, speed: number, active: boolean, ended: boolean) => {
    if (position.current?.part !== index) return;
    if (ended && index < parts.length - 1) return;
    if (ended) {
      if (!complete) {
        position.current = { part: 0, seconds: 0, speed };
        book.save(position.current);
        finish(true);
        setPlaying(false);
      }
      return;
    }
    if (complete) return;
    const changedSpeed = position.current.speed !== speed;
    position.current = { part: index, seconds, speed };
    if (changedSpeed || active !== playing || Math.abs(seconds - lastSaved.current) >= 10 || !active) {
      lastSaved.current = seconds;
      book.save(position.current);
    }
    if (active !== playing) setPlaying(active);
    if (active && index + 1 < parts.length) queue.warm(index + 1);
  };

  if(compact && !own && !ready && !paused && !error && !complete && !closed && parts.length)
    return <View accessibilityLabel="Preparing audio" style={{alignSelf:"flex-start",padding:9}}><PreparingSound color={clay}/></View>;
  return (
    <View style={{ gap: 10 }}>
      <View
        style={{
          backgroundColor: pale,
          borderRadius: 18,
          paddingHorizontal: 16,
          paddingVertical: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 14,
        }}
      >
        <View style={{ backgroundColor: "#8c341f", paddingHorizontal: 10, borderRadius: 12 }}>
          <Wave small playing={playing} />
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontFamily: t.font.semibold, color: ink, fontSize: 15 }}>
            {count > 1
              ? "Chapter " + (current + 1) + " of " + count
              : podcast
                ? "Podcast"
                : remote && !own
                  ? "Audio lesson"
                  : "Device voice"}
          </Text>
          <Text
            accessibilityLiveRegion="polite"
            style={{ fontFamily: t.font.body, color: muted, fontSize: 13 }}
          >
            {own
              ? "Reading aloud"
              : complete
              ? "Lesson complete"
              : paused
                ? "Paused"
                : error
                  ? "Audio unavailable"
                  : ready
                    ? podcast
                      ? part?.segment.voice === "marius"
                        ? "Speaker B"
                        : "Speaker A"
                      : remote
                        ? "Studio voice"
                        : "Device voice"
                    : selection
                      ? "Preparing " + partLabel.toLowerCase() + "…"
                      : "Opening lesson…"}
          </Text>
        </View>
      </View>
      {count > 1 && !own && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {Array.from(
            { length: count },
            (_, i) =>
              parts.some((p) => p.chapter === i) && (
                <Pressable
                  key={i}
                  accessibilityRole="button"
                  accessibilityLabel={"Play chapter " + (i + 1)}
                  accessibilityState={{ selected: i === current }}
                  disabled={!selection}
                  onPress={() => go(parts.findIndex((p) => p.chapter === i))}
                  style={{
                    borderRadius: 15,
                    borderWidth: 1,
                    borderColor: i === current ? clay : line,
                    backgroundColor: i === current ? pale : undefined,
                    minHeight: 44,
                    minWidth: 44,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: i === current ? clay : ink, fontFamily: t.font.semibold }}>
                    {i + 1}
                  </Text>
                </Pressable>
              ),
          )}
        </View>
      )}
      {local && available && !remote && (ready || !!error || paused) && (
        <View style={{ gap: 4 }}>
          <Text style={{ color: muted, fontFamily:t.font.body, fontSize:12 }}>
            Studio voice sends the text to Kira’s online voice service.
          </Text>
          <KButton secondary label="Use Studio voice" onPress={()=>{
            go(index,position.current?.seconds);
            setRemote(true);
          }}/>
        </View>
      )}
      {!!onClose&&<Pressable accessibilityRole="button" onPress={()=>{stop();onClose();}} style={{paddingVertical:12,alignSelf:"center"}}>
        <Text style={{fontFamily:t.font.semibold,color:clay}}>Close player</Text>
      </Pressable>}
      {own ? (
        selection && (
          <BrowserVoice
            parts={parts}
            from={index}
            onPart={(part) => {
              position.current = { part, seconds: 0, speed: position.current?.speed ?? 1 };
              book.save(position.current);
            }}
          />
        )
      ) : complete ? (
        <KButton label="Play again" icon="play" onPress={() => go(0)} />
      ) : ready ? (
        <AudiobookPlayer
          key={index}
          studio
          title={podcast ? "Study podcast" : "Audio lesson"}
          artist="Kira Studio"
          url={clip.uri}
          autoPlay
          initialSeconds={selection.seconds}
          initialSpeed={selection.speed}
          onPlayback={progress}
          onStop={stop}
          chapter={parts.length > 1 ? partLabel : undefined}
          continueOnEnd={index + 1 < parts.length}
          onPrevious={index > 0 ? () => go(index - 1) : undefined}
          onNext={index + 1 < parts.length ? () => go(index + 1) : undefined}
          onRetry={() => go(index, position.current?.seconds, true)}
        />
      ) : error ? (
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: muted, fontFamily: t.font.body }}>
            {error}
          </Text>
          {local && !remote && !!NativeModules.KiraStudy.installVoice &&
            <KButton secondary label="Install an offline voice" onPress={()=>{
              void NativeModules.KiraStudy.installVoice().catch(()=>fail("Open Android text-to-speech settings to add an English voice."));
            }}/>}
          <KButton label="Retry audio" secondary onPress={() => go(index, position.current?.seconds, true)} />
          {remote && Platform.OS === "android" && (
            <KButton
              label="Use device voice instead"
              secondary
              onPress={() => {
                go(index);
                setRemote(false);
              }}
            />
          )}
        </View>
      ) : (
        <KButton
          label={paused ? "Resume" : "Stop preparing audio"}
          secondary
          onPress={() => (paused ? go(index, position.current?.seconds) : stop())}
        />
      )}

    </View>
  );
}
