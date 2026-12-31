import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { compactCount } from "@/src/lib/feed-time";
import { safeCount, type SocialFeedPost } from "@/src/lib/feed-social";

export function PostMetrics({ post, detail = false }: { post: SocialFeedPost; detail?: boolean }) {
  const { theme, styles } = useThemeStyles(createStyles);
  const [open, setOpen] = useState(false);
  const available = typeof post.view_count === "number" && Number.isFinite(post.view_count);
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={available ? `${post.view_count} views. Open post activity` : "Open post activity. View count unavailable"} onPress={() => setOpen(true)} style={styles.action}>
      <Ionicons name="stats-chart-outline" size={18} color={theme.textMuted} />
      <Text style={styles.count}>{available ? compactCount(post.view_count) : "—"}{detail ? " Views" : ""}</Text>
    </Pressable>
    <Modal visible={open} transparent animationType="none" onRequestClose={() => setOpen(false)}>
      <View style={styles.overlay}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close post activity" onPress={() => setOpen(false)} style={StyleSheet.absoluteFill} />
        <View accessibilityViewIsModal style={styles.sheet}>
          <View style={styles.header}><Text accessibilityRole="header" style={styles.title}>Post activity</Text><Pressable accessibilityRole="button" accessibilityLabel="Close post activity" onPress={() => setOpen(false)} style={styles.close}><Ionicons name="close" size={23} color={theme.text} /></Pressable></View>
          <View style={styles.figures}>
            {([
              ["Views","eye-outline",available ? post.view_count : null],
              ["Likes","heart-outline",post.like_count],
              ["Replies","chatbubble-outline",post.comment_count],
              ["Reposts","repeat-outline",post.repost_count],
            ] as const).map(([label,icon,value])=>(
              <View key={label} style={styles.figure}>
                <View style={styles.row}>
                  <Ionicons name={icon} size={17} color={theme.accentText}/>
                  <Text style={styles.label}>{label}</Text>
                </View>
                <Text numberOfLines={1} adjustsFontSizeToFit style={styles.value}>
                  {typeof value==="number"?safeCount(value).toLocaleString("en-NG"):"—"}
                </Text>
              </View>
            ))}
          </View>
          <Text style={styles.note}>Each signed-in account counts as one view, even if it opens the post more than once.</Text>
        </View>
      </View>
    </Modal>
  </>;
}
const createStyles = (theme: Theme) => StyleSheet.create({
  action: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 4 }, count: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 11 },
  overlay: { flex: 1, backgroundColor: "rgba(0,0,0,.38)", justifyContent: "flex-end", alignItems: "center" }, sheet: { backgroundColor: theme.canvas, width: "100%", maxWidth: 600, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 22, paddingBottom: 36 }, header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }, title: { fontFamily: theme.font.semibold, color: theme.text, fontSize: 19 }, close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  figures: {flexDirection:"row",flexWrap:"wrap",gap:10},
  figure: {flexGrow:1,flexBasis:"44%",backgroundColor:theme.surfaceMuted,padding:14,borderRadius:16,gap:8},
  row: {flexDirection:"row",alignItems:"center",gap:7},
  label: {fontFamily:theme.font.medium,color:theme.textMuted,fontSize:13},
  value: {fontFamily:theme.font.displayStrong,color:theme.text,fontSize:23,fontVariant:["tabular-nums"]},
  note: { marginTop: 18, fontFamily: theme.font.body, color: theme.textMuted, fontSize: 12, lineHeight: 18 },
});
