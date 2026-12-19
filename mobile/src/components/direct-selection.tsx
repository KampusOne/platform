import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import { BackHandler, Keyboard, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import * as Haptics from "@/src/lib/haptics";
import { api } from "@/src/lib/api";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { secureSnapshots } from "@/src/lib/secure-snapshots.native-adapter";
import { updateUnreadCount } from "@/src/lib/unread-counts";

type SetSelection = Dispatch<SetStateAction<Set<string>>>;

export function selectDirectItem(setSelected: SetSelection, id: string, hold = false) {
  Keyboard.dismiss();
  if (hold) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  else void Haptics.selectionAsync();
  setSelected(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
}

export function DirectSelectionBar({ selected, setSelected, items, threadId, onDeleted, onActions, inverse = false }: {
  selected: Set<string>;
  setSelected: SetSelection;
  items: { id: string }[];
  threadId?: string;
  onDeleted: (ids: Set<string>) => void;
  onActions?: (() => void) | undefined;
  inverse?: boolean;
}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const [menu, setMenu] = useState<"actions" | "confirm" | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const revision = getDeviceCacheRevision();
  const color = inverse ? "#fff" : theme.text;
  const all = items.length > 0 && items.every(item => selected.has(item.id));
  const noun = (threadId ? "message" : "conversation") + (selected.size === 1 ? "" : "s");
  const cancel = useCallback(() => setSelected(new Set()), [setSelected]);

  useFocusEffect(useCallback(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => { cancel(); return true; });
    return () => back.remove();
  }, [cancel]));

  async function remove() {
    if (busy || revision !== getDeviceCacheRevision()) return;
    setBusy(true);
    setError("");
    try {
      const ids = Array.from(selected);
      for (let start = 0; start < ids.length; start += 500) {
        if (revision !== getDeviceCacheRevision()) return;
        const batch = ids.slice(start, start + 500);
        const response = await api<{ hidden: number; unreadCount: number }>("/v1/messages/hide", {
          method: "POST", body: JSON.stringify(threadId ? { threadId, messageIds: batch } : { threadIds: batch }),
        });
        if (revision !== getDeviceCacheRevision()) return;
        if (response.hidden !== batch.length) throw new Error("Could not confirm deletion. Try again.");
        updateUnreadCount("messages", response.unreadCount, revision);
        await Promise.all((threadId ? [threadId] : batch).map(id =>
          secureSnapshots.remove("snapshot./v1/messages/threads/" + id).catch(() => undefined)));
        if (revision !== getDeviceCacheRevision()) return;
        onDeleted(new Set(batch));
        setSelected(current => {
          const next = new Set(current);
          batch.forEach(id => next.delete(id));
          return next;
        });
      }
      setMenu(null);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return <View style={styles.header}>
    <Pressable accessibilityRole="button" accessibilityLabel="Cancel selection" style={styles.icon} onPress={cancel}>
      <Ionicons name="close" size={24} color={color} />
    </Pressable>
    <Text accessibilityLiveRegion="polite" numberOfLines={1} style={[styles.count, { color }]}>{selected.size} selected</Text>
    <Pressable accessibilityRole="button" style={styles.selectAll} onPress={() => setSelected(new Set(all ? [] : items.map(item => item.id)))}>
      <Text style={[styles.action, { color }]}>{all ? "Deselect all" : "Select all"}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="More options" style={styles.icon} onPress={() => { setError(""); setMenu("actions"); }}>
      <Ionicons name="ellipsis-vertical" color={color} size={21} />
    </Pressable>
    <Modal visible={Boolean(menu)} transparent animationType="none" onRequestClose={() => { if (!busy) setMenu(null); }}>
      <View style={styles.backdrop}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close options" style={StyleSheet.absoluteFill} disabled={busy} onPress={() => setMenu(null)} />
        <View style={styles.sheet}>
          <Text accessibilityRole="header" style={styles.title}>
            {menu === "confirm" ? `Delete ${selected.size} ${noun} for me?` : `${selected.size} ${noun} selected`}
          </Text>
          {menu === "actions" && onActions ? (
            <Pressable accessibilityRole="button" style={styles.row} onPress={() => { setMenu(null); cancel(); onActions(); }}>
              <Ionicons name="chatbubble-outline" size={20} color={theme.text} />
              <Text style={styles.action}>Message actions</Text>
            </Pressable>
          ) : null}
          {menu === "confirm" ? <Text style={styles.help}>
            {threadId ? "Only your copy will disappear. The other person keeps theirs." :
              "Only your chat history will disappear. New messages will bring the conversation back. Saved drafts stay on your device."}
          </Text> : null}
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <Pressable accessibilityRole="button" disabled={busy} style={styles.row} onPress={() => menu === "confirm" ? void remove() : setMenu("confirm")}>
            <Ionicons name="trash-outline" size={21} color={theme.error} />
            <Text style={[styles.action, { color: theme.error }]}>{busy ? "Deleting…" : "Delete for me"}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={busy} style={styles.row} onPress={() => setMenu(null)}>
            <Text style={styles.action}>Cancel</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  </View>;
}

const createStyles = (theme: Theme) => StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", minHeight: 54 },
  count: { flex: 1, fontFamily: theme.font.bold, fontSize: 16 },
  selectAll: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  icon: { width: 44, height: 44, justifyContent: "center", alignItems: "center" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,.52)", alignItems: "center", justifyContent: "center", padding: 24 },
  sheet: { width: "100%", maxWidth: 384, padding: 20, backgroundColor: theme.surface, borderRadius: 22 },
  row: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12 },
  title: { fontFamily: theme.font.displayStrong, fontSize: 20, marginBottom: 8, color: theme.text },
  action: { fontFamily: theme.font.semibold, fontSize: 15, color: theme.text },
  help: { fontFamily: theme.font.body, fontSize: 14, lineHeight: 21, color: theme.textMuted, marginBottom: 8 },
  error: { fontFamily: theme.font.body, fontSize: 14, color: theme.error },
});
