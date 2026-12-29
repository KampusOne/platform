import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useAuth } from "@/src/auth/auth-context";
import { BrandSwitch } from "@/src/components/brand-switch";
import { SettingRow } from "@/src/components/settings-layout";
import { useToast } from "@/src/components/toast";
import { api } from "@/src/lib/api";
import { readCache, writeCache } from "@/src/lib/device-cache";
import { chooseYear, yearSeason, type YearAnswer } from "@/src/lib/year";
import { theme } from "@/src/theme";

/** On Today from the middle of December until the end of January. Closing it hides it for this year. */
export function YearEntry() {
  const { user } = useAuth(), year = yearSeason(), key = year && user ? "year-entry." + year + "." + user.id : "", [hidden, setHidden] = useState(true);
  useEffect(() => { let live = true; if (key) void readCache<boolean>(key).then((closed) => { if (live) setHidden(closed === true); }, () => { if (live) setHidden(false); }); return () => { live = false; }; }, [key]);
  if (!key || hidden) return null;
  return <View style={styles.card}><Pressable accessibilityRole="button" accessibilityLabel={`Open your ${year} on Campus One`} onPress={() => router.push("/your-year")} style={({ pressed }) => [styles.open, pressed && { opacity: .8 }]}>
      <Text style={styles.figure}>{year}</Text><View style={{ flex: 1, minWidth: 0 }}><Text style={styles.title}>Your year on Campus One</Text><Text style={styles.words}>See what you did, and share it.</Text></View></Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="Hide this" hitSlop={8} onPress={() => { setHidden(true); void writeCache(key, true).catch(() => undefined); }} style={styles.close}><Ionicons name="close" size={19} color="#B7CBBF" /></Pressable></View>;
}
/** Off means that nothing is counted, and what was counted is deleted at once. */
export function YearSetting() {
  const { user } = useAuth(), toast = useToast(), [on, setOn] = useState<boolean | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { let live = true; void api<YearAnswer>("/v1/account/year?only=choice").then((answer) => { if (live) setOn(!answer.off); }, () => undefined); return () => { live = false; }; }, [user?.id]);
  async function change(value: boolean) { setBusy(true); setOn(value); try { await chooseYear(!value); } catch { setOn(!value); toast("Could not save this preference", "error"); } finally { setBusy(false); } }
  return <SettingRow title="Summary of your year" detail="Made from your own activity. Only you see it. When it is off, nothing is counted for it." trailing={<BrandSwitch label="Summary of your year" value={on ?? true} disabled={busy || on === null} onValueChange={(value: boolean) => void change(value)} />} />;
}
const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", borderRadius: 18, backgroundColor: "#143A2F", marginTop: 16, marginBottom: 18 }, open: { flex: 1, flexDirection: "row", alignItems: "center", gap: 14, minHeight: 84, paddingLeft: 18, paddingVertical: 14 },
  figure: { fontFamily: theme.font.displayStrong, fontSize: 31, letterSpacing: -1, color: "#F2C14E" }, title: { fontFamily: theme.font.bold, fontSize: 16, lineHeight: 21, color: "#F8FBF5" }, words: { fontFamily: theme.font.body, fontSize: 13.5, lineHeight: 19, color: "#B7CBBF", marginTop: 2 }, close: { width: 46, alignSelf: "stretch", alignItems: "center", justifyContent: "center" },
});
