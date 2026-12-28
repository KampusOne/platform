import { Ionicons } from "@expo/vector-icons";
import { useAudioPlayer } from "expo-audio";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAppearance } from "@/src/lib/appearance";
import { api } from "@/src/lib/api";
import { KeyboardModal as Modal, KeyboardScrollView } from "./keyboard-viewport";
import { SkeletonBlock } from "./skeleton";

import { LinearGradient } from "expo-linear-gradient";
import { faces, inks, palettes, type Palette, type Presentation } from "@/src/lib/story-appearance";
import { theme } from "@/src/theme";
export const textFaces = {
  classic: theme.font.medium, bold: theme.font.displayStrong, script: theme.font.calligraphy,
  serif: Platform.OS === "ios" ? "Georgia" : "serif", mono: Platform.OS === "ios" ? "Menlo" : "monospace",
};
const tracks = {
  dawn: { label: "First light", source: require("@/assets/story/dawn.mp3") },
  walk: { label: "Campus walk", source: require("@/assets/story/walk.mp3") },
  drift: { label: "After class", source: require("@/assets/story/drift.mp3") },
};
export type Soundtrack = keyof typeof tracks;
/** A licensed song that staff added for stories. The link works for two hours. */
export type StorySong = { id: string; title: string; artist: string; url: string; startMs?: number; durationMs?: number; mood?: string };

export function StoryMusic({ track, song, paused }: { track?: Soundtrack | null | undefined; song?: StorySong | null | undefined; paused: boolean }) {
  return song ? <SongPlayer key={song.id + ":" + (song.startMs ?? 0)} song={song} paused={paused} /> : track ? <TrackPlayer key={track} track={track} paused={paused} /> : null;
}
function useForeground() {
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => setForeground(state === "active"));
    return () => listener.remove();
  }, []);
  return foreground;
}
function SongPlayer({ song, paused }: { song: StorySong; paused: boolean }) {
  const player = useAudioPlayer({ uri: song.url });
  const foreground = useForeground();
  const placed = useRef(false);
  useEffect(() => {
    player.loop = true;
    player.volume = 0.8;
    if (paused || !foreground) { player.pause(); return; }
    const begin = async () => {
      if (!placed.current && song.startMs) await player.seekTo(song.startMs / 1000).catch(() => undefined);
      placed.current = true;
      player.play();
    };
    void begin();
  }, [player, paused, foreground, song.startMs]);
  return null;
}
function TrackPlayer({ track, paused }: { track: Soundtrack; paused: boolean }) {
  const player = useAudioPlayer(tracks[track]?.source ?? null);
  const foreground = useForeground();
  useEffect(() => {
    player.loop = true;
    player.volume = 0.68;
    if (paused || !foreground) player.pause();
    else player.play();
  }, [player, paused, foreground]);
  return null;
}

const clock = (ms: number) => Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");
/** Search, listen and choose. The song plays while the sheet is open. */
function SongSheet({ chosen, close, choose }: { chosen: StorySong | null; close: () => void; choose: (song: StorySong | null) => void }) {
  const { theme: t } = useAppearance();
  const [songs, setSongs] = useState<StorySong[]>();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [trying, setTrying] = useState<StorySong | null>(chosen);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setError("");
      void api<{ songs: StorySong[] }>("/v1/stories/songs?q=" + encodeURIComponent(query.trim()), { cache: "no-store" })
        .then((result) => { if (active) setSongs(Array.isArray(result?.songs) ? result.songs : []); })
        .catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : "Songs could not load."); });
    }, query ? 300 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [query, attempt]);
  const start = trying?.startMs ?? 0, last = Math.max(0, (trying?.durationMs ?? 0) - 10_000);
  const move = (by: number) => { if (trying) setTrying({ ...trying, startMs: Math.max(0, Math.min(last, start + by)) }); };
  const small = { fontFamily: t.font.body, fontSize: 13, lineHeight: 19, color: t.textMuted };
  const action = (label: string, press: () => void, solid: boolean) => (
    <Pressable accessibilityRole="button" onPress={press} style={{ minHeight: 46, paddingHorizontal: 18, borderRadius: 14, justifyContent: "center", alignItems: "center", backgroundColor: solid ? t.deepBrand : t.surfaceMuted }}>
      <Text style={{ fontFamily: t.font.semibold, fontSize: 15, color: solid ? "white" : t.text }}>{label}</Text>
    </Pressable>
  );
  return (
    <Modal visible transparent animationType="slide" onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.4)" }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close songs" onPress={close} style={{ flex: 1 }} />
        <SafeAreaView edges={["bottom"]} style={{ backgroundColor: t.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: "78%", width: "100%", maxWidth: 620, alignSelf: "center", padding: 18, gap: 12 }}>
          <Text accessibilityRole="header" style={{ fontFamily: t.font.displayStrong, fontSize: 21, color: t.text }}>Choose a song</Text>
          <TextInput accessibilityLabel="Search songs" value={query} onChangeText={setQuery} maxLength={60} placeholder="Song, artist or mood" placeholderTextColor={t.textMuted}
            style={{ minHeight: 46, borderRadius: 13, borderWidth: 1, borderColor: t.border, paddingHorizontal: 14, fontFamily: t.font.body, fontSize: 16, color: t.text }} />
          <KeyboardScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }}>
            {!songs && !error ? <View accessibilityLabel="Opening songs" accessibilityState={{ busy: true }} style={{ gap: 12, paddingVertical: 6 }}>{[0, 1, 2].map((n) => <SkeletonBlock key={n} width="100%" height={46} radius={14} />)}</View> : null}
            {error ? <View style={{ gap: 10, paddingVertical: 12 }}><Text accessibilityRole="alert" style={small}>{error}</Text>{action("Try again", () => setAttempt((n) => n + 1), false)}</View> : null}
            {songs && !songs.length && !error ? <Text style={{ ...small, paddingVertical: 18 }}>{query.trim() ? "No song matches. Try another word." : "No songs have been added yet. The three campus tracks still work."}</Text> : null}
            {songs?.map((song) => {
              const on = trying?.id === song.id;
              return (
                <Pressable key={song.id} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${on ? "Stop" : "Play"} ${song.title} by ${song.artist}`} onPress={() => setTrying(on ? null : song)}
                  style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 58, paddingHorizontal: 10, borderRadius: 14, backgroundColor: on ? t.surfaceMuted : "transparent" }}>
                  <Ionicons name={on ? "pause-circle" : "play-circle-outline"} size={30} color={on ? t.accentText : t.textMuted} />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ fontFamily: t.font.semibold, fontSize: 15, color: t.text }}>{song.title}</Text>
                    <Text numberOfLines={1} style={small}>{song.artist}</Text>
                  </View>
                  {song.durationMs ? <Text style={{ ...small, fontVariant: ["tabular-nums"] }}>{clock(song.durationMs)}</Text> : null}
                </Pressable>
              );
            })}
          </KeyboardScrollView>
          {trying && last > 0 ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Text style={{ ...small, flex: 1, color: t.text }}>Starts at {clock(start)}</Text>
              {([["Start 5 seconds earlier", "remove", -5000], ["Start 5 seconds later", "add", 5000]] as const).map(([label, icon, by]) => (
                <Pressable key={label} accessibilityRole="button" accessibilityLabel={label} onPress={() => move(by)} style={{ width: 44, height: 44, borderRadius: 13, alignItems: "center", justifyContent: "center", backgroundColor: t.surfaceMuted }}>
                  <Ionicons name={icon} size={20} color={t.text} />
                </Pressable>
              ))}
            </View>
          ) : null}
          <View style={{ flexDirection: "row", gap: 10, justifyContent: "flex-end" }}>
            {chosen ? action("Remove song", () => { choose(null); close(); }, false) : null}
            {action(trying ? "Use this song" : "Close", () => { if (trying) choose(trying); close(); }, true)}
          </View>
          <StoryMusic song={trying} paused={false} />
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const panels = [
  ["background","Background","color-palette-outline"],["type","Text","text-outline"],
  ["ink","Colour","color-fill-outline"],["track","Music","musical-notes-outline"],
] as const;
type Panel = typeof panels[number][0];
export function StoryStylePicker({ value, track, song, disabled, onChange, onTrack, onSong }: {
  value: Presentation;
  track: Soundtrack | null;
  song: StorySong | null;
  disabled: boolean;
  onSong: (song: StorySong | null) => void;
  onTrack: (key: Soundtrack | null) => void;
  onChange: (value: Presentation) => void;
}) {
  const { theme:t } = useAppearance();
  const [panel,setPanel] = useState<Panel>("background");
  const [browsing,browse] = useState(false);
  const update = (changes: Partial<Presentation>) => onChange({...value,...changes});
  const pill = (label:string, selected:boolean, select:()=>void, font:string=t.font.semibold) => (
    <Pressable key={label} accessibilityRole="button" accessibilityState={{selected}} onPress={select}
      style={{paddingHorizontal:13,borderRadius:14,justifyContent:"center",height:40,backgroundColor:selected?t.deepBrand:t.surfaceMuted}}>
      <Text style={{fontFamily:font,fontSize:font===textFaces.script?21:13,color:selected?"white":t.text}}>{label}</Text>
    </Pressable>
  );
  const swatch = (key:string, colors:readonly [string,string,...string[]], selected:boolean, select:()=>void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={key+" "+panel} accessibilityState={{selected}} key={key}
      onPress={select} style={{borderRadius:23,borderWidth:2,borderColor:selected?t.accentText:"transparent",padding:3}}>
      <LinearGradient colors={colors} start={{x:0,y:0}} end={{x:1,y:1}} style={{width:34,height:34,borderRadius:18,
        borderColor:"#0002",borderWidth:1,alignItems:"center",justifyContent:"center"}}>
        {selected && <Ionicons name="checkmark-circle" size={19} color="#251810" style={{backgroundColor:"#fff",borderRadius:12}}/>}
      </LinearGradient>
    </Pressable>
  );
  return <View style={{gap:4, paddingTop:7}}>
    <ScrollView key={panel} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{flexGrow:1,minHeight:48,paddingHorizontal:10,alignItems:"center",gap:6}}>
      {panel==="background" && (Object.keys(palettes) as Palette[]).map(background=>
        swatch(background,palettes[background],background===value.background,()=>update({background})))}
      {panel==="type" && <>
        {pill(({small:"Small",medium:"Medium",large:"Large"})[value.size],false,
          ()=>update({size:value.size==="small"?"medium":value.size==="medium"?"large":"small"}))}
        {(Object.keys(faces) as (keyof typeof faces)[]).map(face=>
          pill(faces[face],face===value.face,()=>update({face}),textFaces[face]))}
      </>}
      {panel==="ink" && <>
        {pill("Highlight",value.plate,()=>update({plate:!value.plate}))}
        {pill("Auto",value.ink==="auto",()=>update({ink:"auto"}))}
        {(Object.keys(inks) as (keyof typeof inks)[]).map(key=>{
          const ink=inks[key];
          return ink && swatch(key,[ink,ink],key===value.ink,()=>update({ink:key}));
        })}
      </>}
      {panel==="track" && <>
        {pill(song?song.title:"Songs",Boolean(song),()=>browse(true))}
        {pill("Off",!track&&!song,()=>{onTrack(null);onSong(null);})}
        {(Object.keys(tracks) as Soundtrack[]).map(key=>pill(tracks[key].label,key===track,()=>{onSong(null);onTrack(track===key?null:key);}))}
      </>}
    </ScrollView>
    <View style={{flexDirection:"row",alignItems:"center",paddingHorizontal:6}}>
      {panels.map(([id,label,icon])=>(
        <Pressable key={id} accessibilityRole="tab" accessibilityState={{selected:panel===id}}
          onPress={()=>setPanel(id)} style={{flex:1,alignItems:"center",minHeight:45,paddingTop:5,gap:3}}>
          <Ionicons name={icon} color={panel===id?t.accentText:t.textMuted} size={19}/>
          <Text numberOfLines={1} adjustsFontSizeToFit style={{fontFamily:t.font.semibold,fontSize:11,color:panel===id?t.accentText:t.textMuted}}>{label}</Text>
        </Pressable>
      ))}
    </View>
    <StoryMusic track={track} song={song} paused={disabled||browsing}/>
    {browsing && <SongSheet chosen={song} close={()=>browse(false)} choose={next=>{onTrack(null);onSong(next);}}/>}
  </View>;
}
