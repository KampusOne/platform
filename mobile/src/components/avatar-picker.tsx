import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { Image, Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { useAppearance } from "@/src/lib/appearance";
import { useReducedMotionPreference } from "./visual-system";
import { useAuth } from "@/src/auth/auth-context";
import { useToast } from "./toast";
import { campusPortraits, uploadCampusPortrait } from "@/src/lib/campus-portraits";
import { portraits } from "@/src/lib/student-portraits";
import { studentAvatarId } from "@/src/lib/student-avatars";
import { selectionAsync } from "@/src/lib/haptics";

export function ProfileCoverGradient() {
  const { isDark } = useAppearance();
  return (
    <LinearGradient
      pointerEvents="none"
      colors={isDark ? ["#602718", "#A9462D", "#E38955"] : ["#E77F53", "#F5B57E", "#FFE7C6"]}
      start={{ x: 0, y: 0.1 }}
      end={{ x: 1, y: 0.9 }}
      style={{ flex: 1, overflow: "hidden" }}
    >
      {[110, 166, 224, 286].map((size) => (
        <View
          key={size}
          style={{
            position: "absolute",
            width: size,
            height: size,
            right: 82 - size / 2,
            top: 16 - size / 2,
            borderWidth: 1,
            borderColor: "#FFFFFF59",
            borderRadius: size,
          }}
        />
      ))}
    </LinearGradient>
  );
}

const categories = ["gender", "tone", "personality"] as const;
const labels = { gender: "Gender", tone: "Skin tone", personality: "Personality" };
const filters = categories.map((key) => ({ key, values: [...new Set(portraits.map((item) => item[key]))] }));

export function AvatarPicker({
  visible,
  name,
  imageUrl,
  onClose,
  onSelect,
  onUpload,
  onPortrait,
  busy: externalBusy = false,
}: {
  visible: boolean;
  name: string;
  imageUrl?: string | null | undefined;
  onClose: () => void;
  onSelect: (id: number) => void;
  onUpload?: () => void;
  onPortrait?: (url: string) => void;
  busy?: boolean;
}) {
  const { theme } = useAppearance(),
    reduced = useReducedMotionPreference();
  const { width } = useWindowDimensions();
  const [filter, setFilter] = useState({ gender: "", tone: "", personality: "" });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selected, setSelected] = useState<string | number>(1);
  const [uploading,setUploading] = useState(false);
  const saving = useRef(false);
  const busy = externalBusy || uploading;
  const {reloadProfile} = useAuth();
  const toast = useToast();
  const choices = onPortrait ? [...portraits, ...campusPortraits] : portraits;
  async function confirmSelection() {
    if (busy || saving.current) return;
    if (typeof selected === "number") {
      if (portraits.some(item => item.id === selected)) onSelect(selected);
      return;
    }
    if (!onPortrait) return;
    saving.current = true;
    setUploading(true);
    try {
      const url = await uploadCampusPortrait(selected);
      onPortrait(url);
      onClose();
      await reloadProfile();
      toast("Photo updated", "success");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not upload this portrait.", "error");
    } finally {
      saving.current = false;
      setUploading(false);
    }
  }
  useEffect(() => {
    if (visible) {
      setFiltersOpen(false);
      setSelected(studentAvatarId(imageUrl, name));
      setFilter({ gender: "", tone: "", personality: "" });
    }
  }, [visible, name, imageUrl]);
  const shown = [...choices].reverse().filter((item) =>
    categories.every((key) => !filter[key] || item[key] === filter[key]),
  );
  const size = Math.floor((Math.min(width, 530) - 64) / 4);
  const text = { fontFamily: theme.font.semibold, color: theme.text, fontSize: 14 };
  const current = choices.find(item => item.id === selected) ?? portraits[0];
  if (!visible) return null;
  return (
    <Modal
      visible
      transparent
      animationType={reduced ? "none" : "slide"}
      onRequestClose={() => {
        if (!busy) onClose();
      }}
    >
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "#11090466" }}>
        <Pressable
          accessibilityLabel="Dismiss avatar picker"
          accessibilityRole="button"
          disabled={busy}
          style={{ flex: 1 }}
          onPress={onClose}
        />
        <SafeAreaView
          edges={["bottom"]}
          accessibilityViewIsModal
          style={{
            width: "100%",
            maxWidth: 530,
            alignSelf: "center",
            backgroundColor: theme.canvas,
            maxHeight: "86%",
            borderTopLeftRadius: 26,
            borderTopRightRadius: 26,
            padding: 16,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 12 }}>
            <Image
              accessible={false}
              source={current.source}
              style={{ width: 56, height: 56, borderRadius: 28 }}
            />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ ...text, fontFamily: theme.font.displayStrong, fontSize: 22 }}>
                Profile picture
              </Text>
              <Text accessibilityLiveRegion="polite" style={{ ...text, color: theme.textMuted }}>
                {current.name}
              </Text>
            </View>
            <Pressable accessibilityLabel="Filter avatars" accessibilityRole="button" accessibilityState={{expanded:filtersOpen}}
              onPress={() => setFiltersOpen(value => !value)}
              style={{width:42,height:42,justifyContent:"center",alignItems:"center",backgroundColor:filtersOpen ? theme.surfaceTint : theme.surfaceMuted,borderRadius:21}}>
              <Ionicons name="options-outline" size={20} color={theme.text} />
            </Pressable>
            <Pressable
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Close avatar picker"
              onPress={onClose}
              style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
            >
              <Ionicons name="close" size={25} color={theme.text} />
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ paddingBottom: 8 }}
          >
            {filtersOpen && filters.map(({ key, values }) => (
              <View key={key} style={{ gap: 4 }}>
                <Text style={{ ...text, fontSize: 12, color: theme.textMuted }}>{labels[key]}</Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                  {values.map((value) => {
                    const chosen = filter[key] === value;
                    return (
                      <Pressable
                        key={value}
                        disabled={busy}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: chosen }}
                        onPress={() => {
                          setFilter((prev) => ({ ...prev, [key]: chosen ? "" : value }));
                          if (key === "gender" && !chosen && current.gender !== value) {
                            const matching = choices.find(item => item.gender === value
                              && (!filter.tone || item.tone === filter.tone)
                              && (!filter.personality || item.personality === filter.personality));
                            setSelected(matching?.id ?? studentAvatarId(null, name, value));
                          }
                        }}
                        style={{
                          minHeight: 42,
                          justifyContent: "center",
                          paddingHorizontal: 9,
                          borderRadius: 12,
                          backgroundColor: chosen ? theme.surfaceTint : theme.surface,
                        }}
                      >
                        <Text
                          style={{ ...text, fontSize: 13, color: chosen ? theme.accentText : theme.text }}
                        >
                          {chosen ? "✓ " : ""}
                          {value}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ))}
            {shown.length < choices.length && (
              <Pressable accessibilityRole="button" onPress={() => setFilter({ gender: "", tone: "", personality: "" })}
                style={{ minHeight: 44, justifyContent: "center" }}>
                <Text style={{ ...text, color: theme.accentText }}>Clear filters · {shown.length} shown</Text>
              </Pressable>
            )}
            {shown.length === 0 && <Text style={text}>No matches. Try fewer filters.</Text>}
            <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              {shown.map((item) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: item.id === selected }}
                  accessibilityLabel={[item.name, item.personality, item.gender, item.tone].join(", ")}
                  disabled={busy}
                  onPress={() => {
                    setSelected(item.id);
                    void selectionAsync();
                  }}
                  style={{
                    padding: 2,
                    borderWidth: 2,
                    borderRadius: size / 2,
                    borderColor: item.id === selected ? theme.accentText : "transparent",
                  }}
                >
                  <Image
                    accessible={false}
                    source={item.source}
                    style={{ width: size - 8, height: size - 8, borderRadius: size / 2 }}
                  />
                  {item.id === selected && (
                    <Ionicons
                      name="checkmark-circle"
                      size={21}
                      color={theme.deepBrand}
                      style={{
                        position: "absolute",
                        bottom: 2,
                        right: 1,
                        backgroundColor: "#fff",
                        borderRadius: 12,
                      }}
                    />
                  )}
                </Pressable>
              ))}
            </View>
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void confirmSelection()}
            style={{
              minHeight: 49,
              marginTop: 8,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 16,
              backgroundColor: theme.deepBrand,
            }}
          >
            <Text style={{ ...text, color: "#fff" }}>{busy ? "Saving…" : "Use this avatar"}</Text>
          </Pressable>
          {onUpload && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={onUpload}
              style={{
                minHeight: 48,
                flexDirection: "row",
                gap: 8,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              <Ionicons name="camera-outline" size={20} color={theme.accentText} />
              <Text style={{ ...text, color: theme.accentText }}>Upload my own photo</Text>
            </Pressable>
          )}
        </SafeAreaView>
      </View>
    </Modal>
  );
}
