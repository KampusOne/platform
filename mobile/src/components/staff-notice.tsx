import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { api } from "@/src/lib/api";

const place = "k1.staff-notice.read.v1";
/** Tells notices apart without keeping their text. */
const mark = (text: string) => String([...text].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) >>> 0, 7));

/** One line that staff publish to everyone, for example about a planned pause. It stays closed once closed. */
export function StaffNotice() {
  const { user } = useAuth();
  const { theme } = useAppearance();
  const [notice, setNotice] = useState("");
  const checked = useRef(0);
  const signedIn = Boolean(user?.id);
  useEffect(() => {
    if (!signedIn) { setNotice(""); return; }
    let active = true;
    const check = async () => {
      if (Date.now() - checked.current < 10 * 60_000) return;
      checked.current = Date.now();
      try {
        const [settings, read] = await Promise.all([api<{ notice?: string }>("/v1/config/public"), AsyncStorage.getItem(place)]);
        const text = typeof settings?.notice === "string" ? settings.notice.trim() : "";
        if (active) setNotice(text && mark(text) !== read ? text : "");
      } catch { checked.current = 0; }
    };
    const first = setTimeout(() => void check(), 2500);
    const app = AppState.addEventListener("change", (state) => { if (state === "active") void check(); });
    return () => { active = false; clearTimeout(first); app.remove(); };
  }, [signedIn]);
  if (!notice) return null;
  const close = () => { void AsyncStorage.setItem(place, mark(notice)).catch(() => undefined); setNotice(""); };
  return (
    <SafeAreaView edges={["top"]} pointerEvents="box-none" style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 998 }}>
      <View style={{ width: "100%", maxWidth: 540, alignSelf: "center", padding: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 14, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface, ...theme.shadow }}>
          <Ionicons name="megaphone-outline" size={20} color={theme.accentText} />
          <Text accessibilityLiveRegion="polite" style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 20 }}>{notice}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close notice" onPress={close} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="close" size={20} color={theme.textMuted} />
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}
