import { Ionicons } from "@expo/vector-icons";
import { useAudioPlayer } from "expo-audio";
import { useEffect, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";

export const palettes = {
  paper: ["#FFFFFF", "#FFFFFF"],
  apricot: ["#FFF4E8", "#FFC09A"],
  mint: ["#F0FFF9", "#B0DFD2"],
  sky: ["#F5FAFF", "#B8D7F3"],
} as const;
export type Palette = keyof typeof palettes;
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

export function StoryStylePicker({ palette, track, disabled, onPalette, onTrack }: {
  palette: Palette; track: Soundtrack | null; disabled: boolean;
  onPalette(value: Palette): void; onTrack(value: Soundtrack | null): void;
}) {
  const { theme } = useAppearance();
  return <View style={{ gap: 14, alignItems: "center", alignSelf: "stretch" }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
      {(Object.keys(palettes) as Palette[]).map(key => (
        <Pressable key={key} disabled={disabled} accessibilityRole="button" accessibilityLabel={key + " background"}
          accessibilityState={{ selected: key === palette }} onPress={() => onPalette(key)} hitSlop={6}
          style={{ width: 34, height: 34, borderRadius: 17, justifyContent: "center", alignItems: "center",
            borderColor: key === palette ? theme.accentText : theme.border, borderWidth: key === palette ? 2 : 1, backgroundColor: palettes[key][1] }}>
          {key === palette && <Ionicons name="checkmark" color="#35251D" size={17} />}
        </Pressable>
      ))}
    </View>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap", justifyContent: "center" }}>
      {([null, "dawn", "walk", "drift"] as const).map(key => (
        <Pressable key={key ?? "none"} disabled={disabled} accessibilityRole="button" accessibilityState={{ selected: key === track }}
          onPress={() => onTrack(key === track ? null : key)}
          style={{ paddingHorizontal: 9, minHeight: 40, borderRadius: 14, gap: 5, alignItems: "center", flexDirection: "row",
            backgroundColor: key === track ? theme.surfaceTint : theme.surfaceMuted }}>
          <Ionicons name={key ? key === track ? "pause" : "musical-note-outline" : "volume-mute-outline"} size={14} color={theme.accentText} />
          <Text style={{ fontSize: 12, fontFamily: theme.font.medium, color: theme.text }}>{key ? tracks[key].label : "Off"}</Text>
        </Pressable>
      ))}
    </View>
    {track && <StoryMusic track={track} paused={disabled} />}
  </View>;
}
