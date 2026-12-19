import { useEffect, useRef, useSyncExternalStore } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { discardPost, getPostOutbox, retryPost, subscribePostOutbox } from "@/src/lib/feed-outbox";

export function FeedOutbox({ owner, onSent }: { owner: string | undefined; onSent: () => void }) {
  const { styles, theme } = useThemeStyles(createStyles);
  const rows = useSyncExternalStore(subscribePostOutbox, getPostOutbox, getPostOutbox);
  const delivered = useRef(new Set<string>());
  useEffect(() => {
    const done = new Set(
      rows
        .filter(
          (row) => row.state === "published" && row.owner === owner && row.revision === getDeviceCacheRevision(),
        )
        .map((row) => row.id),
    );
    const refresh = Array.from(done).some((id) => !delivered.current.has(id));
    delivered.current = done;
    if (refresh) onSent();
  }, [rows, owner, onSent]);
  const items = rows.filter((row) => row.owner === owner && row.revision === getDeviceCacheRevision());
  if (!items.length) return null;
  return (
    <ScrollView style={{ maxHeight: 165, flexGrow: 0 }} contentContainerStyle={styles.list}>
      {items.map((item) => {
        const failed = item.state === "failed",
          done = item.state === "published";
        const eta = item.eta
          ? item.eta < 60
            ? ` · ~${item.eta}s left`
            : ` · ~${Math.ceil(item.eta / 60)} min left`
          : "";
        return (
          <View style={styles.panel} key={item.id}>
            <View style={styles.line}>
              <Ionicons
                size={18}
                color={theme.accentText}
                name={failed ? "cloud-offline-outline" : done ? "checkmark-circle" : "arrow-up-circle-outline"}
              />
              <Text style={styles.caption} numberOfLines={1}>
                {item.caption}
              </Text>
              {failed ? (
                <>
                  <Pressable accessibilityRole="button" hitSlop={7} onPress={() => retryPost(item.id)}>
                    <Text style={styles.action}>Retry</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Discard failed post"
                    hitSlop={7}
                    onPress={() => discardPost(item.id)}
                  >
                    <Ionicons name="close" color={theme.textMuted} size={19} />
                  </Pressable>
                </>
              ) : (
                <Text style={styles.action}>
                  {done ? "Posted" : item.percent === 100 ? "Publishing…" : `${item.percent}%${eta}`}
                </Text>
              )}
            </View>
            {failed ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {item.error}
              </Text>
            ) : (
              !done && (
                <View
                  accessibilityRole="progressbar"
                  accessibilityValue={{ now: item.percent, min: 0, max: 100 }}
                  style={styles.track}
                >
                  <View style={[styles.fill, { width: `${item.percent}%` }]} />
                </View>
              )
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}
const createStyles = (theme: Theme) =>
  StyleSheet.create({
    list: { paddingHorizontal: 16, paddingTop: 8, gap: 6 },
    panel: {
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 16,
      backgroundColor: theme.surfaceTint,
      gap: 8,
    },
    line: { flexDirection: "row", gap: 12, alignItems: "center" },
    caption: { flex: 1, fontFamily: theme.font.medium, fontSize: 13, color: theme.text },
    action: { fontFamily: theme.font.bold, fontSize: 12, color: theme.accentText },
    error: { fontFamily: theme.font.medium, color: theme.error, fontSize: 12, lineHeight: 17 },
    track: { height: 3, borderRadius: 2, overflow: "hidden", backgroundColor: theme.border },
    fill: { height: 3, backgroundColor: theme.brand },
  });
