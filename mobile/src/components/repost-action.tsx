import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, usePathname } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { api } from "@/src/lib/api";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { safeCount, type SocialFeedPost } from "@/src/lib/feed-social";
import { analyticsScreenName, trackContentAction } from "@/src/lib/analytics";

export function RepostIcon({ color, size = 21 }: { color: string; size?: number }) {
  // 24 × 16 silhouette with opposed vertical arrows and two open corners.
  const u = size / 24,
    stroke = u * 2;
  return (
    <View style={{ width: size, height: size }}>
      {[0, 180].map((turn) => (
        <View key={turn} style={{ ...StyleSheet.absoluteFill, transform: [{ rotate: turn + "deg" }] }}>
          <View
            style={{
              position: "absolute",
              left: 3.5 * u,
              top: 5.3 * u,
              height: 14.7 * u,
              width: 9.4 * u,
              borderColor: color,
              borderBottomLeftRadius: 3.4 * u,
              borderLeftWidth: stroke,
              borderBottomWidth: stroke,
            }}
          />
          <View
            style={{
              position: "absolute",
              left: 1.35 * u,
              top: 5.3 * u,
              width: 6.3 * u,
              height: 6.3 * u,
              transform: [{ rotate: "45deg" }],
              borderLeftWidth: stroke,
              borderTopWidth: stroke,
              borderColor: color,
            }}
          />
        </View>
      ))}
    </View>
  );
}
export function RepostAction({
  post,
  onFeedback,
  onChanged,
}: {
  post: SocialFeedPost;
  onFeedback(message: string): void;
  onChanged?: ((post: SocialFeedPost) => void) | undefined;
}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const pathname = usePathname();
  const { bottom } = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState({
    reposted: Boolean(post.reposted),
    count: safeCount(post.repost_count),
  });
  const locked = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!locked.current) setValue({ reposted: Boolean(post.reposted), count: safeCount(post.repost_count) });
  }, [post.id, post.reposted, post.repost_count]);

  async function toggle() {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    const before = value;
    const next = !value.reposted;
    setOpen(false);
    setValue({ reposted: next, count: Math.max(0, value.count + (next ? 1 : -1)) });
    try {
      const result = await api<{ reposted: boolean; post?: SocialFeedPost }>(
        `/v1/student/feed/${post.id}/repost`,
        { method: next ? "PUT" : "DELETE" },
      );
      const updated = result.post ?? {
        ...post,
        reposted: false,
        repost_count: Math.max(0, value.count - 1),
        repost_by: null,
      };
      if (alive.current) {
        setValue({ reposted: result.reposted, count: safeCount(updated.repost_count) });
        setOpen(false);
        onChanged?.(updated);
        trackContentAction(next ? "repost_post" : "undo_repost", {
          screen: analyticsScreenName(pathname),
          component: "post_action",
        });
        onFeedback(
          next
            ? post.visibility === "PUBLIC"
              ? "Reposted to the shared feed."
              : "Reposted to this campus feed."
            : "Your repost was removed.",
        );
      }
    } catch (error) {
      if (alive.current) {
        setValue(before);
        onFeedback(
          error instanceof Error ? error.message : "Could not update your repost. Please try again.",
        );
      }
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${value.count} reposts. ${value.reposted ? "Reposted" : "Repost or quote post"}`}
        accessibilityState={{ selected: value.reposted, disabled: busy }}
        disabled={busy}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.action, pressed && styles.pressed]}
      >
        <RepostIcon color={value.reposted ? theme.brandPressed : theme.textMuted} />
        <Text style={[styles.count, value.reposted && styles.active]}>{value.count}</Text>
      </Pressable>
      <Modal
        visible={open}
        transparent
        animationType="none"
        onRequestClose={() => {
          if (!busy) setOpen(false);
        }}
      >
        <View style={styles.overlay}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close repost menu"
            disabled={busy}
            onPress={() => setOpen(false)}
            style={StyleSheet.absoluteFill}
          />
          <View accessibilityViewIsModal style={[styles.sheet, { paddingBottom: Math.max(16,bottom) }]}>
            <Text style={styles.heading} numberOfLines={1}>{post.source_name}</Text>
            <Text style={styles.cancel}>{post.visibility==="PUBLIC"?"Shared feed":"Your campus only"}</Text>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void toggle()}
              style={styles.option}
            >
              <RepostIcon color={theme.text} size={23} />
              <Text style={styles.label}>
                {busy ? "Updating…" : value.reposted ? "Undo repost" : "Repost"}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                trackContentAction("quote_post_started", {
                  screen: analyticsScreenName(pathname),
                  component: "post_action",
                });
                setOpen(false);
                router.push({ pathname: "/compose", params: { quote: post.id } });
              }}
              style={styles.option}
            >
              <Ionicons name="pencil-outline" size={22} color={theme.text} />
              <Text style={styles.label}>Quote</Text>
            </Pressable>
            <Pressable accessibilityRole="button" onPress={()=>setOpen(false)} style={[styles.option,{justifyContent:"center",borderTopWidth:StyleSheet.hairlineWidth,borderColor:theme.border}]}>
              <Text style={styles.label}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}
const createStyles = (theme: Theme) =>
  StyleSheet.create({
    action: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, minWidth: 44 },
    count: { color: theme.textMuted, fontSize: 11, fontFamily: theme.font.medium },
    active: { color: theme.brandPressed },
    overlay: {
      flex: 1,
      justifyContent: "flex-end",
      alignItems: "center",
      backgroundColor: "rgba(0,0,0,.4)",
      padding: 8,
    },
    sheet: { width: "100%", maxWidth: 520, borderRadius: 28, padding: 16, backgroundColor: theme.surface },
    heading: { color: theme.text, fontFamily: theme.font.semibold, fontSize: 16, marginBottom: 8 },
    option: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 16, paddingHorizontal: 8 },
    label: { color: theme.text, fontSize: 15, fontFamily: theme.font.medium },
    cancel: { color: theme.textMuted, fontSize: 14, fontFamily: theme.font.medium },
    pressed: { opacity: 0.7 },
  });
