import { Ionicons } from "@expo/vector-icons";
import { useAudioPlayer } from "expo-audio";
import { useEffect, useState } from "react";
import { AppState, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";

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

export function StoryMusic({ track, paused }: { track: Soundtrack; paused: boolean }) {
  const player = useAudioPlayer(tracks[track]?.source ?? null);
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  useEffect(() => {
    const listener = AppState.addEventListener("change", state => setForeground(state === "active"));
    return () => listener.remove();
  }, []);
  useEffect(() => {
    player.loop = true;
    player.volume = 0.68;
    if (paused || !foreground) player.pause();
    else player.play();
  }, [player, paused, foreground]);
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
        {pill("Off",!track,()=>onTrack(null))}
        {(Object.keys(tracks) as Soundtrack[]).map(key=>pill(tracks[key].label,key===track,()=>onTrack(track===key?null:key)))}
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
    {track && <StoryMusic key={track} track={track} paused={disabled}/>}
  </View>;
}
