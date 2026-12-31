import { streakColor } from "@/src/lib/streak-theme";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, type Href } from "expo-router";
import { useEffect, useRef } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { dashboardLinks } from "./agent-shortcuts";
import { CampusDrawer } from "./campus-drawer";
import { useReducedMotionPreference } from "./visual-system";
import { useAppearance } from "@/src/lib/appearance";
import { greetingsFor } from "@/src/lib/home-day";
import * as Haptics from "@/src/lib/haptics";
import { useMessageCount, useNotificationCount } from "@/src/lib/notification-state";
import { recordRecentTool } from "@/src/lib/recent-tools";
import { theme } from "@/src/theme";

type Icon = keyof typeof Ionicons.glyphMap;
const tools = [
  ["materials", "Materials", "documents-outline", "/tutorials"],
  ["community", "Community", "people-outline", "/communities"],
  ["store", "Marketplace", "storefront-outline", "/store"],
  ["gpa", "CGPA", "stats-chart-outline", "/gpa"],
  ["calculator", "Calculator", "calculator-outline", "/calculator"],
  ["contribute", "Contribute", "wallet-outline", "/contribute"],
  ["events", "Events", "calendar-outline", "/events"],
  ["tutors", "Study", "book-outline", {pathname: "/ai", params: {mode:"summary"}}],
  ["padi", "Padi", "bed-outline", "/padi"],
] as const;

function Greeting({
  hour,
  name,
  animate,
  color,
}: {
  hour: number;
  name: string;
  animate: boolean;
  color: string;
}) {
  const greetings = greetingsFor(hour, name);
  const count = greetings.length;
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    phase.setValue(0);
    if (!animate) return;
    const cycle = Animated.loop(
      Animated.timing(phase, {
        toValue: count,
        duration: 3100 * count,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    cycle.start();
    return () => cycle.stop();
  }, [animate, count, phase]);

  // The first label also fades in at the end, keeping the native loop seamless.
  return (
    <View accessible accessibilityLabel={greetings[0]} style={styles.greetingSlot}>
      {greetings.map((message, i) => {
        const opacity = phase.interpolate(
          i === 0
            ? { inputRange: [0, 0.88, 1, count - 0.12, count], outputRange: [1, 1, 0, 0, 1] }
            : {
                inputRange: [i - 0.12, i, i + 0.88, i + 1],
                outputRange: [0, 1, 1, 0],
                extrapolate: "clamp",
              },
        );
        return (
          <Animated.Text
            key={i}
            accessible={false}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.76}
            style={[styles.greeting, i > 0 && StyleSheet.absoluteFill, { opacity, color }]}
          >
            {message}
          </Animated.Text>
        );
      })}
    </View>
  );
}

function Flame({ animate, color }: { animate: boolean; color: string }) {
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!animate) return;
    const step = (toValue: number, duration: number) =>
      Animated.timing(scale, {
        toValue,
        duration,
        easing: Easing.inOut(Easing.sin),
        useNativeDriver: true,
        isInteraction: false,
      });
    const motion = Animated.loop(Animated.sequence([step(1.09, 480), step(1, 720)]), { iterations: 3 });
    motion.start();
    return () => {
      motion.stop();
      scale.setValue(1);
    };
  }, [animate, scale]);
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Ionicons name="flame" color={color} size={27} />
      <Ionicons name="flame" color="#FFFFFFA6" size={16} style={styles.innerFlame} />
    </Animated.View>
  );
}

function HeaderAction({
  title,
  count = 0,
  icon,
  href,
  color,
}: {
  title: string;
  count?: number;
  icon: Icon;
  href: Href;
  color: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${title}${count > 0 ? ", " + count + " unread" : ""}`}
      onPress={() => {
        void Haptics.selectionAsync();
        router.push(href);
      }}
      style={({ pressed }) => [styles.inbox, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={25} color={color} />
      {count > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeLabel}>{count > 99 ? "99+" : count}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function HomeHeader({
  maxWidth=1060,
  dashboards,
  courseRep,
  name,
  hour,
  streak,
  active,
  compact,
}: {
  dashboards: ReturnType<typeof dashboardLinks>;
  courseRep: boolean;
  name: string;
  hour: number;
  streak: number | null;
  active: boolean;
  compact: boolean;
  maxWidth?:number;
}) {
  const { isDark } = useAppearance();
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const narrow = width < 356;
  const rows = width / fontScale < 415
    ? [tools.slice(0,3),tools.slice(3,6),tools.slice(6)]
    : [tools.slice(0,5), [...tools.slice(5), ["planner","Planner","clipboard-outline","/course-planner"] as const]];
  const reduced = useReducedMotionPreference();
  const messages = useMessageCount();
  const notifications = useNotificationCount();
  const fg = isDark ? "#FFFFFF" : "#161311";
  return (
    <View style={[styles.hero, {paddingHorizontal:narrow?12:17+Math.max(0,(width-maxWidth)/2)}, { paddingTop: insets.top + 3, paddingBottom: compact ? 10 : 15 }]}>
      <LinearGradient
        style={StyleSheet.absoluteFill}
        start={{ x: 0, y: 0.08 }}
        end={{ x: 1, y: 0.95 }}
        colors={isDark ? ["#8B301C", "#B64828", "#F49269"] : ["#FFE6D2", "#FFF4EB", "#FAD5C4"]}
      />
      <LinearGradient
        style={StyleSheet.absoluteFill}
        start={{ x: 0.8, y: 0 }}
        end={{ x: 0.47, y: 0.63 }}
        colors={isDark ? ["#772710", "#B34329A0", "#FF9E7100"] : ["#EE9672", "#FFC4A6A8", "#FFE5D500"]}
      />
      <LinearGradient
        style={StyleSheet.absoluteFill}
        start={{ x: 0.12, y: 0.35 }}
        end={{ x: 0.25, y: 1 }}
        colors={isDark ? ["#FF986400", "#EF865E"] : ["#FFF4ED00", "#FFEBE2A0"]}
      />
      <View style={styles.row}>
        <CampusDrawer color={fg} reduced={reduced} courseRep={courseRep} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={streak == null ? "Your streak" : streak + " day streak"}
          onPress={() => router.push("/streak")}
          style={({ pressed }) => [styles.streak, pressed && styles.pressed]}
        >
          <Flame color={streakColor(streak,fg)} animate={active && !reduced && Boolean(streak)} />
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.count, { color: fg }]}>
            {streak ?? "–"}
          </Text>
        </Pressable>
        <View style={styles.spacer} />
        {dashboards.map(({ role, title, icon, href }) => (
          <HeaderAction key={role} title={title} icon={icon} href={href} color={fg} />
        ))}
        <HeaderAction
          title="messages"
          count={messages}
          icon="paper-plane-outline"
          href="/messages"
          color={fg}
        />
        <HeaderAction
          title="notifications"
          count={notifications}
          icon="notifications-outline"
          href="/notifications"
          color={fg}
        />
      </View>
      <Greeting hour={hour} name={name} color={fg} animate={active && !reduced} />
      <View
        style={[
          styles.panel,
          narrow && { paddingHorizontal: 2 },
          {
            borderColor: isDark ? "#403228" : "#FFFFFF",
            backgroundColor: isDark ? "#202020" : "rgba(255,255,255,.80)",
            paddingVertical: compact ? 3 : 7,
          },
        ]}
      >
        {rows.map((row, i) => (
          <View key={i} style={styles.toolRow}>
            {row.map(([id, label, icon, href]) => (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityLabel={label}
                onPress={() => {
                  void Haptics.selectionAsync();
                  recordRecentTool(id);
                  router.push(href);
                }}
                style={({ pressed }) => [
                  styles.tool,
                  { minHeight: compact || rows.length === 3 ? 48 : 60 },
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons name={icon} color={isDark ? "#F4C6A4" : "#9D4328"} size={compact ? 22 : 25} />
                <Text
                  style={[styles.toolLabel, narrow && { fontSize: 11 }, { color: fg }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.82}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  hero: {
    paddingHorizontal: 17,
    paddingBottom: 16,
    borderBottomLeftRadius: 37,
    borderBottomRightRadius: 37,
    overflow: "hidden",
  },
  row: { flexDirection: "row", alignItems: "center", marginHorizontal: -5 },
  streak: {
    minWidth: 48,
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    marginLeft: 4,
    gap: 2,
  },
  innerFlame: { position: "absolute", bottom: 1, left: 5.5 },
  count: { maxWidth: 48, fontSize: 18, fontFamily: theme.font.bold },
  spacer: { flex: 1 },
  inbox: { width: 46, flexShrink: 1, height: 48, justifyContent: "center", alignItems: "center" },
  badge: {
    position: "absolute",
    top: 3,
    right: 0,
    borderRadius: 12,
    minWidth: 18,
    minHeight: 18,
    paddingHorizontal: 4,
    backgroundColor: "#952D18",
    borderWidth: 1,
    borderColor: "#FFE6D5",
    justifyContent: "center",
    alignItems: "center",
  },
  badgeLabel: { fontFamily: theme.font.bold, color: "#FFF", fontSize: 10 },
  greetingSlot: { marginLeft: 6, marginTop: 1, marginBottom: 10 },
  greeting: {
    fontFamily: theme.font.display,
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.55,
  },
  panel: { borderRadius: 26, paddingHorizontal: 7, borderWidth: StyleSheet.hairlineWidth, gap: 2 },
  toolRow: { flexDirection: "row" },
  tool: {
    flex: 1,

    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingHorizontal: 1,
  },
  toolLabel: {
    color: "#FFF",
    fontFamily: theme.font.medium,
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
  },
  pressed: { opacity: 0.64 },
});
