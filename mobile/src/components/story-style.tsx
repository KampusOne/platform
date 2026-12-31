import { Ionicons } from "@expo/vector-icons";
import { useAudioPlayer } from "expo-audio";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppState, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";

import { LinearGradient } from "expo-linear-gradient";
import { faces, inks, palettes, type Palette, type Presentation } from "@/src/lib/story-appearance";
import { api, ApiError } from "@/src/lib/api";
import type { StoryTrack } from "@/src/lib/story-session";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SkeletonBlock } from "./skeleton";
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
export type Soundtrack = keyof typeof tracks | StoryTrack;
const trackId = (track: Soundtrack | null) => typeof track === "string" ? track : track?.id;
export const trackTitle = (track: Soundtrack) => typeof track === "string" ? tracks[track]?.label : track.title;

export function StoryMusic({ track, paused }: { track: Soundtrack; paused: boolean }) {
  const source = useMemo(() => typeof track === "string" ? tracks[track]?.source ?? null : { uri: track.url }, [track]);
  const player = useAudioPlayer(source);
  const start = typeof track === "string" ? 0 : track.startMs ?? 0;
  const placed = useRef(false);
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  useEffect(() => {
    const listener = AppState.addEventListener("change", state => setForeground(state === "active"));
    return () => listener.remove();
  }, []);
  useEffect(() => {
    player.loop = true;
    player.volume = 0.68;
    if (paused || !foreground) { player.pause(); return; }
    let active = true;
    const begin = async () => {
      if (!placed.current && start) await player.seekTo(start / 1000);
      if (active) { placed.current = true; player.play(); }
    };
    void begin().catch(() => { if (active) player.play(); });
    return () => { active = false; };
  }, [player, paused, foreground, start]);
  return null;
}

const panels = [
  ["background","Background","color-palette-outline"],["type","Text","text-outline"],
  ["ink","Colour","color-fill-outline"],["track","Music","musical-notes-outline"],
] as const;
type Panel = typeof panels[number][0];
export function StoryStylePicker({ value, track, disabled, onChange, onTrack }: {
  value: Presentation;
  track: Soundtrack | null;
  disabled: boolean;
  onTrack: (key: Soundtrack | null) => void;
  onChange: (value: Presentation) => void;
}) {
  const { theme:t } = useAppearance();
  const [panel,setPanel] = useState<Panel>("background");
  const [musicOpen, showMusic] = useState(false);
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
      {panel==="track" && track && <>
        {pill(trackTitle(track), true, () => showMusic(true))}
        {pill("Remove sound", false, () => { onTrack(null); setPanel("background"); })}
      </>}
    </ScrollView>
    <View style={{flexDirection:"row",alignItems:"center",paddingHorizontal:6}}>
      {panels.map(([id,label,icon])=>(
        <Pressable key={id} accessibilityRole="tab" accessibilityState={{selected:panel===id}}
          disabled={disabled} onPress={()=>id === "track" ? showMusic(true) : setPanel(id)} style={{flex:1,alignItems:"center",minHeight:45,paddingTop:5,gap:3}}>
          <Ionicons name={icon} color={panel===id?t.accentText:t.textMuted} size={19}/>
          <Text numberOfLines={1} adjustsFontSizeToFit style={{fontFamily:t.font.semibold,fontSize:11,color:panel===id?t.accentText:t.textMuted}}>{label}</Text>
        </Pressable>
      ))}
    </View>
    {musicOpen && <MusicSheet selected={track} close={() => showMusic(false)}
      choose={item => { onTrack(item); showMusic(false); setPanel(item ? "track" : "background"); }} />}
    {track && <StoryMusic key={typeof track==="string"?track:track.id+":"+track.startMs} track={track} paused={disabled || musicOpen}/>}
  </View>;
}

function MusicSheet({selected, close, choose}: {
  selected: Soundtrack | null;
  close: () => void;
  choose: (track: Soundtrack | null) => void;
}) {
  const { theme: t } = useAppearance();
  const { bottom } = useSafeAreaInsets();
  const [query, search] = useState("");
  const [songs, list] = useState<StoryTrack[]>([]);
  const [preview, listen] = useState<Soundtrack | null>(null);
  const [status, change] = useState<"loading" | "ready" | "error">("loading");
  const [retry, refresh] = useState(0);
  const term = query.trim().toLowerCase();
  useEffect(() => {
    const abort = new AbortController();
    change("loading");
    list([]);
    const read = async () => {
      const opts = {signal:abort.signal, cache:"no-store" as const, timeoutMs:8000};
      const query = "?q="+encodeURIComponent(term);
      try {
        const data = await api<{songs:StoryTrack[]}>("/v1/stories/songs"+query,opts);
        return data.songs;
      } catch (error) {
        // Older Workers mounted their song catalogue on /music. The id in a
        // post must match whichever catalogue actually supplied the song.
        if (!(error instanceof ApiError) || ![400,404,405].includes(error.status) || abort.signal.aborted) throw error;
        const data = await api<{tracks:StoryTrack[]}>("/v1/stories/music"+query,opts);
        return data.tracks.map(track=>({...track,legacy:true}));
      }
    };
    const timer = setTimeout(() => {
      void read().then(rows => {
        if (abort.signal.aborted) return;
        list(rows);
        change("ready");
      }).catch(() => { if (!abort.signal.aborted) change("error"); });
    }, term ? 240 : 0);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [term, retry]);
  const playing = typeof preview === "object" ? preview : null;
  const offset = playing?.startMs ?? 0;
  const latest = playing?.legacy ? 0 : Math.max(0,Math.min(900_000,(playing?.durationMs ?? 0)-12_000));
  const bundled = (Object.keys(tracks) as (keyof typeof tracks)[]).filter(key =>
    (tracks[key].label + " KampusOne").toLowerCase().includes(term));
  const data: Soundtrack[] = [...songs, ...bundled];
  return (
    <Modal transparent visible animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{flex:1, justifyContent:"flex-end"}}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close music" onPress={close}
          style={{position:"absolute", inset:0, backgroundColor:"#140C0870"}} />
        <View accessibilityViewIsModal style={{height:"76%", backgroundColor:t.surface, borderTopLeftRadius:30,
          borderTopRightRadius:30, paddingHorizontal:20, paddingBottom:Math.max(12,bottom)}}>
          <View style={{width:36,height:4,marginVertical:12,alignSelf:"center",backgroundColor:t.textMuted,opacity:.4,borderRadius:4}} />
          <View style={{flexDirection:"row",alignItems:"center",gap:14,marginBottom:14}}>
            <Text style={{flex:1,fontFamily:t.font.displayStrong,fontSize:24,color:t.text}}>Story music</Text>
            {selected && <Pressable accessibilityRole="button" onPress={()=>choose(null)} hitSlop={10}>
              <Text style={{fontFamily:t.font.semibold,color:t.accentText}}>Remove</Text>
            </Pressable>}
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close} hitSlop={10}>
              <Ionicons name="close" size={24} color={t.text}/>
            </Pressable>
          </View>
          <View style={{flexDirection:"row",alignItems:"center",gap:10,backgroundColor:t.surfaceMuted,borderRadius:16,paddingHorizontal:14}}>
            <Ionicons name="search-outline" size={20} color={t.textMuted}/>
            <TextInput maxLength={80} value={query} placeholder="Search songs or artists" placeholderTextColor={t.textMuted}
              accessibilityLabel="Search music" onChangeText={value=>{listen(null);search(value);}}
              style={{flex:1,minHeight:48,fontSize:15,fontFamily:t.font.body,color:t.text}}/>
          </View>
          <FlatList data={data} keyboardShouldPersistTaps="handled" keyExtractor={item=>trackId(item)!}
            contentContainerStyle={{paddingVertical:12}} renderItem={({item}) => {
              const current = trackId(item) === trackId(preview);
              const used = trackId(item) === trackId(selected);
              return <View style={{flexDirection:"row",alignItems:"center",gap:12,minHeight:70}}>
                <Pressable accessibilityRole="button" accessibilityLabel={(current?"Stop preview ":"Preview ") + trackTitle(item)}
                  onPress={()=>listen(current ? null : item)}
                  style={{height:46,width:46,borderRadius:14,backgroundColor:t.surfaceMuted,alignItems:"center",justifyContent:"center"}}>
                  <Ionicons name={current ? "pause" : "play"} size={20} color={t.accentText}/>
                </Pressable>
                <View style={{flex:1,gap:4}}>
                  <Text style={{fontSize:15,fontFamily:t.font.semibold,color:t.text}} numberOfLines={1}>{trackTitle(item)}</Text>
                  <Text style={{fontSize:13,fontFamily:t.font.body,color:t.textMuted}} numberOfLines={1}>
                    {typeof item === "string" ? "KampusOne" : item.artist}
                  </Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityState={{selected:used}} onPress={()=>choose(current && preview ? preview : item)}
                  style={{justifyContent:"center",minHeight:38,borderRadius:19,paddingHorizontal:14,backgroundColor:used?t.surfaceMuted:t.deepBrand}}>
                  <Text style={{fontFamily:t.font.semibold,fontSize:13,color:used?t.accentText:"white"}}>{used?"Selected":"Use sound"}</Text>
                </Pressable>
              </View>;
            }}
            ListFooterComponent={status === "loading" ? <View style={{gap:16,paddingVertical:18}}><SkeletonBlock width="85%" height={18}/><SkeletonBlock width="58%" height={16}/></View>
              : status === "error" ? <Pressable accessibilityRole="button" onPress={()=>refresh(n=>n+1)} style={{paddingVertical:16}}>
                <Text style={{fontFamily:t.font.medium,color:t.accentText}}>Couldn’t load campus songs. Tap to retry.</Text></Pressable>
              : !data.length ? <Text style={{fontFamily:t.font.body,color:t.textMuted,paddingTop:18}}>No matches. Try another song or artist.</Text> : null} />
          {playing && latest>0 && <View style={{flexDirection:"row",gap:12,alignItems:"center",paddingVertical:8}}>
            <Text style={{flex:1,fontFamily:t.font.semibold,color:t.text}}>
              Start at {Math.floor(offset / 60000)}:{String(Math.floor(offset / 1000) % 60).padStart(2,"0")}
            </Text>
            {[-5000,5000].map(by => <Pressable key={by} accessibilityRole="button"
              accessibilityLabel={by<0?"Start five seconds earlier":"Start five seconds later"}
              disabled={by<0 ? offset===0 : offset===latest}
              onPress={()=>listen({...playing,startMs:Math.max(0,Math.min(latest,offset+by))})}
              style={{minWidth:44,minHeight:44,alignItems:"center",justifyContent:"center",borderRadius:13,backgroundColor:t.surfaceMuted}}>
              <Text style={{color:t.accentText,fontFamily:t.font.semibold}}>{by<0?"−5s":"+5s"}</Text>
            </Pressable>)}
          </View>}
          {preview && <StoryMusic key={trackId(preview)+":"+offset} track={preview} paused={false}/>}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
