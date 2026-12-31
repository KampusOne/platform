import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { compactCourse, courseName, type AgendaItem } from "@/src/lib/home-day";
import { SlideIn } from "./slide-in";

function classIcon(item: AgendaItem): keyof typeof Ionicons.glyphMap {
  const name = courseName(item) + " " + item.title;
  if (/laboratory|practical|chemistry|\b(ELA|CHM|CHE)\s*\d/i.test(name)) return "flask-outline";
  if (/electrical|physics|\b(PHY|EEE)\s*\d/i.test(name)) return "flash-outline";
  if (/computer|programming|\b(CSC|ECP|CPE)\s*\d/i.test(name)) return "code-slash-outline";
  if (/mechanics|engineering|\b(CVE|MEE|GET)\s*\d/i.test(name)) return "construct-outline";
  if (/math|\b(MTH|EMA)\s*\d/i.test(name)) return "calculator-outline";
  return "book-outline";
}

const openTimetable = () => router.push({pathname:"/timetable",params:{view:"classes"}});

export function HomeTimetable({
  items,
  inProgress,
  rowHeight,
  reduced,
}: {
  items: AgendaItem[];
  inProgress: boolean;
  rowHeight: number;
  reduced: boolean;
}) {
  const { styles, theme, isDark } = useThemeStyles(createStyles);
  const small = rowHeight < 73;
  const iconSize = small ? Math.min(30, rowHeight - 34) : 36;
  const gap = small ? 4 : 7;
  return (
    <View>
      <View style={styles.heading}>
        <Pressable accessibilityRole="button" onPress={openTimetable} style={styles.titleButton}>
          <Text style={styles.title}>Your timetable</Text>
        </Pressable>
        <Text style={styles.meta}>{items.length} remaining</Text>
      </View>
      {items.map((item, i) => {
        const current = i === 0 && inProgress;
        const label = courseName(item);
        const venue = item.venue?.trim();
        return (
          <SlideIn key={item.id} from={i % 2 === 0 ? -28 : 28} delay={Math.min(i, 5) * 45} reduced={reduced}>
            <Pressable
              accessibilityRole="button"
              onPress={openTimetable}
              accessibilityLabel={
                label +
                ", " +
                item.starts_at +
                " to " +
                item.ends_at +
                (current ? ", in progress" : "") +
                (venue ? ", " + venue : "") +
                ". Open timetable"
              }
              style={({ pressed }) => [
                { minHeight: rowHeight, paddingBottom: gap },
                pressed && styles.pressed,
              ]}
            >
              {i < items.length - 1 && <View style={styles.rail} />}
              <View style={[styles.timeLine, { marginBottom: small ? 3 : 5 }]}>
                <View style={[styles.dot, current && { backgroundColor: theme.brand }]} />
                <Text style={styles.time}>
                  {item.starts_at} – {item.ends_at}
                </Text>
                {current && <Text style={styles.live}>In progress</Text>}
              </View>
              <View
                style={[
                  styles.tile,
                  { minHeight: rowHeight - gap - (small ? 20 : 22) },
                  current && styles.liveTile,
                ]}
              >
                <View
                  style={[
                    styles.icon,
                    {
                      width: iconSize,
                      height: iconSize,
                      backgroundColor: current ? theme.deepBrand : isDark ? "#3F302B" : "#FFF",
                    },
                  ]}
                >
                  <Ionicons
                    name={classIcon(item)}
                    color={current ? "#FFF" : theme.accentText}
                    size={small ? 17 : 20}
                  />
                </View>
                <View style={styles.details}>
                  <Text
                    numberOfLines={rowHeight >= 78 ? 2 : 1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.87}
                    style={[styles.label, { fontSize: small ? 14 : 15.5 }]}
                  >
                    {rowHeight < 78 ? compactCourse(label) : label}
                  </Text>
                  {!!venue && rowHeight >= 83 && label.length < 25 && (
                    <Text numberOfLines={1} style={styles.venue}>
                      {venue}
                    </Text>
                  )}
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
              </View>
            </Pressable>
          </SlideIn>
        );
      })}
    </View>
  );
}
const createStyles = (theme: Theme) =>
  StyleSheet.create({
    heading: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: 47,
      flexWrap: "wrap",
    },
    titleButton: { minHeight: 44, justifyContent: "center" },
    title: { color: theme.text, fontFamily: theme.font.displayStrong, fontSize: 21.5, letterSpacing: -0.5 },
    more: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
    meta: { fontSize: 12.5, fontFamily: theme.font.semibold, color: theme.accentText },
    timeLine: { flexDirection: "row", gap: 9, alignItems: "center", minHeight: 17 },
    time: {
      color: theme.textMuted,
      fontSize: 12,
      fontFamily: theme.font.medium,
      fontVariant: ["tabular-nums"],
      lineHeight: 17,
    },
    live: { fontSize: 12, color: theme.accentText, fontFamily: theme.font.semibold, lineHeight: 17 },
    rail: { position: "absolute", top: 10, bottom: -7, left: 5, width: 1, backgroundColor: theme.border },
    dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: theme.textFaint, marginLeft: 2 },
    tile: {
      marginLeft: 14,
      paddingLeft: 7,
      paddingRight: 12,
      paddingVertical: 5,
      gap: 11,
      borderRadius: 15,
      backgroundColor: theme.surfaceMuted,
      flexDirection: "row",
      alignItems: "center",
    },
    liveTile: { backgroundColor: theme.surfaceTint },
    icon: { borderRadius: 10, alignItems: "center", justifyContent: "center" },
    details: { flex: 1, gap: 1 },
    label: { color: theme.text, fontFamily: theme.font.semibold, letterSpacing: -0.15 },
    venue: { color: theme.textMuted, fontSize: 12, fontFamily: theme.font.body },
    pressed: { opacity: 0.72 },
  });
