import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAppearance } from "@/src/lib/appearance";
import { api } from "@/src/lib/api";
import { BrandSwitch } from "@/src/components/brand-switch";

type Memory = { id: string; fact: string; created_at: string };

/** Everything Kira keeps about a student, in plain words, with a way to remove each line. */
export function KiraMemory() {
  const { theme } = useAppearance();
  const [earlier, setEarlier] = useState<boolean>();
  const [facts, setFacts] = useState<Memory[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [clearing, setClearing] = useState(false);
  const alive = useRef(true);
  const text = { color: theme.text, fontFamily: theme.font.body, fontSize: 15, lineHeight: 23 };
  const small = { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 13, lineHeight: 19 };

  const load = useCallback(async () => {
    setError("");
    try {
      const [setting, saved] = await Promise.all([
        api<{ enabled: boolean }>("/v1/ai/memory", { cache: "no-store" }),
        api<{ memories: Memory[] }>("/v1/ai/memories", { cache: "no-store" }),
      ]);
      if (!alive.current) return;
      setEarlier(setting.enabled === true);
      setFacts(Array.isArray(saved?.memories) ? saved.memories : []);
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : "Kira's memory could not load.");
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    void load();
    return () => { alive.current = false; };
  }, [load]);

  async function change(id: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(id); setError("");
    try { await work(); }
    catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "That could not be saved. Try again."); }
    finally { if (alive.current) setBusy(""); }
  }
  const useEarlier = (enabled: boolean) => change("earlier", async () => {
    const result = await api<{ enabled: boolean }>("/v1/ai/memory", { method: "POST", body: JSON.stringify({ enabled }) });
    if (alive.current) setEarlier(result.enabled === true);
  });
  const forget = (id: string) => change(id, async () => {
    await api("/v1/ai/memories/" + encodeURIComponent(id), { method: "DELETE" });
    if (alive.current) setFacts((rows) => rows?.filter((row) => row.id !== id));
  });
  const forgetAll = () => change("all", async () => {
    await api("/v1/ai/memory", { method: "POST", body: JSON.stringify({ enabled: earlier === true, clear: true }) });
    if (alive.current) { setFacts([]); setClearing(false); }
  });
  const textButton = (label: string, onPress: () => void, color = theme.accentText) => (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: Boolean(busy) }} disabled={Boolean(busy)} onPress={onPress} style={{ minHeight: 44, justifyContent: "center", paddingRight: 18, opacity: busy ? 0.5 : 1 }}>
      <Text style={{ color, fontFamily: theme.font.semibold, fontSize: 14 }}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 14, paddingBottom: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ ...text, fontFamily: theme.font.semibold }}>Use my earlier chats</Text>
          <Text style={small}>Kira can look back at your own past questions when they help with a new one.</Text>
        </View>
        <BrandSwitch label="Use my earlier chats" value={earlier === true} disabled={earlier === undefined || Boolean(busy)} onValueChange={(value: boolean) => void useEarlier(value)} />
      </View>
      <View style={{ height: 1, backgroundColor: theme.border }} />
      <Text accessibilityRole="header" style={{ ...text, fontFamily: theme.font.semibold }}>What Kira remembers</Text>
      {facts?.map((item) => (
        <View key={item.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, borderBottomWidth: 1, borderColor: theme.border, paddingBottom: 4 }}>
          <Text style={{ ...text, flex: 1 }}>{item.fact}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={"Forget: " + item.fact} disabled={Boolean(busy)} onPress={() => void forget(item.id)} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: busy ? 0.5 : 1 }}>
            <Ionicons name="trash-outline" size={18} color={theme.textMuted} />
          </Pressable>
        </View>
      ))}
      {facts && !facts.length ? <Text style={small}>Nothing yet. Tell Kira something worth keeping, for example: Remember that I study Electrical Engineering and I prefer short answers.</Text> : null}
      {!facts && !error ? <Text style={small}>Opening…</Text> : null}
      {facts?.length ? clearing
        ? <View><Text style={small}>Forget all of it? This cannot be undone.</Text><View style={{ flexDirection: "row" }}>{textButton("Forget everything", () => void forgetAll(), theme.error)}{textButton("Keep it", () => setClearing(false))}</View></View>
        : textButton("Forget everything", () => setClearing(true)) : null}
      {error ? <View><Text accessibilityRole="alert" style={{ ...small, color: theme.error }}>{error}</Text>{!facts ? textButton("Try again", () => void load()) : null}</View> : null}
    </View>
  );
}
