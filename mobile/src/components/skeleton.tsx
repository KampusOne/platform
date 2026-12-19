import { type ReactNode } from "react";
import { StyleSheet, View, type ColorValue, type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import { useThemeStyles } from "@/src/lib/appearance";

/** Static skeletons are intentional: no animation work while fetching/decoding on slower phones. */
export function SkeletonBlock({ width = "100%", height = 14, radius = 6, style }: {
  width?: DimensionValue; height?: DimensionValue; radius?: number; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useThemeStyles(() => ({}));
  return <View accessible={false} style={[{ backgroundColor: theme.surfaceMuted, width, height, borderRadius: radius }, style]} />;
}
function LoadingRegion({ children, label, style }: { children: ReactNode; label: string; style?: StyleProp<ViewStyle> }) {
  return <View accessibilityLabel={label} accessibilityState={{ busy: true }} style={style}>{children}</View>;
}
export function FeedSkeleton({ count = 3 }: { count?: number }) {
  return <LoadingRegion label="Loading posts" style={styles.feed}>
    {Array.from({ length: count }, (_, i) => <View key={i} style={styles.post}>
      <SkeletonBlock width={38} height={38} radius={19} />
      <View style={styles.copy}><SkeletonBlock width="56%" /><SkeletonBlock /><SkeletonBlock width="84%" />
        {i === 0 ? <SkeletonBlock height={155} radius={12} /> : null}
        <View style={styles.actions}>{[0, 1, 2, 3, 4].map((n) => <SkeletonBlock key={n} width={26} height={10} />)}</View>
      </View>
    </View>)}
  </LoadingRegion>;
}
export function ProfileSkeleton() {
  const { theme } = useThemeStyles(() => ({}));
  return <LoadingRegion label="Loading profile" style={styles.profile}>
    <SkeletonBlock height={108} radius={0} />
    <View style={[styles.identity, {backgroundColor: theme.surface}]}>
      <SkeletonBlock width={88} height={88} radius={44} style={{marginTop:-44,borderWidth:4,borderColor:theme.surface}} />
      <SkeletonBlock width="55%" height={24} />
      <SkeletonBlock width="34%" height={12} />
      <View style={styles.actions}><SkeletonBlock width="28%" /><SkeletonBlock width={24} height={20} /></View>
      <SkeletonBlock width="84%" height={12} />
      <View style={styles.actions}>{[0,1,2].map(n=><SkeletonBlock key={n} width="24%" />)}</View>
      <SkeletonBlock height={84} radius={18} />
      <View style={styles.actions}>{[0,1,2,3].map(n=><SkeletonBlock key={n} width="19%" height={16} />)}</View>
      <FeedSkeleton count={1} />
    </View>
  </LoadingRegion>;
}
export function ListSkeleton({ count = 3 }: { count?: number }) {
  return <LoadingRegion label="Loading content" style={styles.list}>{Array.from({ length: count }, (_, i) =>
    <View key={i} style={styles.row}><SkeletonBlock width={44} height={44} radius={10} /><View style={styles.copy}><SkeletonBlock width="65%" /><SkeletonBlock width="90%" /></View></View>)}</LoadingRegion>;
}
export function ScreenSkeleton({ variant, compact }: { variant?: string; compact?: boolean } = {}) {
  const { theme } = useThemeStyles(() => ({}));
  if (variant === "profile") return <ProfileSkeleton />;
  if (variant === "feed") return <FeedSkeleton count={compact ? 2 : 3} />;
  if (variant === "list") return <ListSkeleton count={compact ? 3 : 6} />;
  if (variant === "dashboard") return <LoadingRegion label="Loading activity" style={styles.list}>
    <SkeletonBlock height={110} radius={20} />
    <View style={styles.actions}>{Array.from({length:7},(_,i)=><SkeletonBlock key={i} width="11%" height={44} radius={14}/>)}</View>
    <ListSkeleton count={2} />
  </LoadingRegion>;
  if (variant === "learning") return <LoadingRegion label="Loading guidelines" style={styles.list}>
    {[0,1,2].map(n => <View key={n} style={{gap:10}}>
      <SkeletonBlock width="44%" height={20} /><SkeletonBlock /><SkeletonBlock /><SkeletonBlock width="68%" />
    </View>)}
  </LoadingRegion>;
  if (compact) return <ListSkeleton count={2} />;
  return <LoadingRegion label="Loading page" style={[styles.screen, { backgroundColor: theme.canvas }]}>
    <SkeletonBlock width="48%" height={28} /><SkeletonBlock width="72%" />
    <SkeletonBlock height={152} radius={14} /><ListSkeleton count={4} />
  </LoadingRegion>;
}
/** Compact, non-circular progress for actions. Existing content and button labels stay visible. */
export function InlineLoading({ color, size, style }: { color?: ColorValue; size?: number | "small" | "large"; style?: StyleProp<ViewStyle> }) {
  const { theme } = useThemeStyles(() => ({}));
  return <View accessibilityLabel="Working" accessibilityState={{ busy: true }} style={[styles.inline, { width: size === "large" ? 48 : typeof size === "number" ? Math.max(size, 20) : 28, backgroundColor: color ?? theme.brand }, style]} />;
}
const styles = StyleSheet.create({
  screen: { width: "100%", maxWidth: 540, alignSelf: "center", padding: 24, paddingTop: 24, gap: 18, flex: 1 },
  feed: { width: "100%" }, post: { flexDirection: "row", gap: 9, paddingVertical: 16 }, copy: { flex: 1, gap: 10 },
  actions: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 10 },
  list: { width: "100%", gap: 18, paddingVertical: 14 }, row: { flexDirection: "row", gap: 12, alignItems: "center" },
  profile: { width: "100%", maxWidth: 540, alignSelf: "center" }, identity: { paddingHorizontal: 20, marginTop: -20, borderTopLeftRadius: 28, borderTopRightRadius: 28, gap: 12 },
  inline: { height: 4, borderRadius: 2, alignSelf: "center", marginVertical: 6, opacity: 0.65 },
});
