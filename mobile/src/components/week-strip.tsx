import { Ionicons } from "@expo/vector-icons";
import { PanResponder, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { dateAt, shiftDate, weekOf } from "@/src/lib/timetable-dates";
import { LinearGradient } from "expo-linear-gradient";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";

export const timetablePalette = {
  light: {
    paper: "#FFF0E5",
    page: "#FFFFFF",
    past: "#787573",
    current: "#FFF0E5",
    calendar: ["#FFFAF6", "#FFF0E5"] as const,
  },
  dark: {
    paper: "#301C15",
    page: "#000000",
    past: "#999594",
    current: "#351F17",
    calendar: ["#100C0A", "#301C15"] as const,
  },
};

const months = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
export const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function WeekStrip({
  value,
  today,
  onChange,
  onBack,
}: {
  value: string;
  today: string;
  onChange: (key: string) => void;
  onBack: () => void;
}) {
  const { styles: s, theme, isDark } = useThemeStyles(createStyles);
  const colors = isDark ? timetablePalette.dark : timetablePalette.light;
  const { width, fontScale } = useWindowDimensions();
  const dayWidth = Math.min(44, Math.floor((width - 24) / 7) - 6);
  const compact = width / fontScale < 406;
  const date = dateAt(value);
  const month = date.getUTCMonth();
  const week = weekOf(value);
  const swipe = (byMonth: boolean) =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderRelease: (_, g) => {
        if (Math.abs(g.dx) < 32) return;
        const step = g.dx < 0 ? 1 : -1;
        onChange(byMonth ? shiftDate(value, 0, step) : shiftDate(value, 7 * step));
      },
    }).panHandlers;
  return (
    <View style={[s.paper, { backgroundColor: colors.paper }]}>
      <LinearGradient pointerEvents="none" colors={colors.calendar} style={StyleSheet.absoluteFill} />
      <View style={s.top}>
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Go back" style={s.back}>
          <Ionicons name="chevron-back" color={theme.accentText} size={24} />
        </Pressable>
        {value !== today && (
          <Pressable onPress={() => onChange(today)} accessibilityRole="button" style={s.reset}>
            <Text style={s.resetLabel}>Today</Text>
          </Pressable>
        )}
      </View>
      <View style={s.months} {...swipe(true)}>
        {[-1, 0, 1].map((step) => {
          const title = months[(month + step + 12) % 12]!;
          return (
            <Pressable
              key={step}
              accessibilityRole="button"
              accessibilityLabel={
                step
                  ? (step < 0 ? "Previous month, " : "Next month, ") + title
                  : title + " " + date.getUTCFullYear() + ", return to today"
              }
              onPress={() => onChange(step ? shiftDate(value, 0, step) : today)}
              style={[s.month, step === 0 && s.center]}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={step === 0 ? [s.monthTitle, { fontSize: Math.min(30, width * 0.078) }] : s.otherMonth}
              >
                {step && compact ? title.slice(0, 3) : title}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View style={s.week} {...swipe(false)}>
        {week.map((key, i) => {
          const current = key === value;
          const day = dateAt(key);
          const name = days[i]!;
          return (
            <Pressable
              key={key}
              accessibilityRole="button"
              aria-selected={current}
              accessibilityLabel={[
                name,
                day.getUTCDate(),
                months[day.getUTCMonth()],
                day.getUTCFullYear(),
                key === today ? "today" : "",
              ]
                .join(" ")
                .trim()}
              style={s.target}
              onPress={() => onChange(key)}
            >
              <View collapsable={false} style={[s.day, { width: dayWidth }, current && s.selected]}>
                <Text style={[s.weekday, current && s.white]}>{name.slice(0, 2)}</Text>
                <Text style={[s.number, current && s.white]}>{day.getUTCDate()}</Text>
                {key === today && !current && <View style={s.dot} />}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
const createStyles = (theme: Theme) =>
  StyleSheet.create({
    paper: { overflow: "hidden", borderBottomRightRadius: 40, paddingBottom: 20 },
    top: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 10,
    },
    back: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    reset: { paddingHorizontal: 14, minHeight: 44, justifyContent: "center" },
    resetLabel: { fontFamily: theme.font.semibold, color: theme.accentText, fontSize: 14 },
    months: { flexDirection: "row", alignItems: "center", overflow: "hidden", marginVertical: 5 },
    month: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      minHeight: 50,
      paddingHorizontal: 8,
    },
    center: { flex: 1.65, paddingHorizontal: 1 },
    otherMonth: { color: theme.textMuted, fontFamily: theme.font.display, fontSize: 18 },
    monthTitle: {
      color: theme.accentText,
      fontFamily: theme.font.displayStrong,
      fontSize: 30,
      letterSpacing: -0.9,
    },
    week: { flexDirection: "row", paddingHorizontal: 12 },
    target: { flex: 1, alignItems: "center", justifyContent: "center" },
    day: {
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      gap: 10,
      minHeight: 73,
      paddingVertical: 10,
    },
    selected: { borderRadius: 18, backgroundColor: theme.deepBrand },
    weekday: { fontSize: 12, fontFamily: theme.font.medium, color: theme.textMuted },
    number: { fontSize: 16, fontFamily: theme.font.bold, color: theme.text },
    white: { color: "#FFF" },
    dot: {
      position: "absolute",
      bottom: 3,
      width: 4,
      height: 4,
      borderRadius: 2,
      backgroundColor: theme.brand,
    },
  });
