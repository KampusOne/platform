import { useCallback, useState } from "react";
import { useFocusEffect, router } from "expo-router";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/src/auth/auth-context";
import { api } from "@/src/lib/api";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { currentExamPeriod, examCountdown, formatExamDate, type ExamPeriod } from "@/src/lib/exam-period";

export function AcademicExamStatus({
  showTimetable = false,
  compact = false,
}: { showTimetable?: boolean; compact?: boolean } = {}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const { user } = useAuth();
  const scope = `${user?.id ?? ""}:${user?.universityId ?? ""}`;
  const [snapshot, setSnapshot] = useState<{ scope: string; periods: ExamPeriod[] } | null>(null);
  const [now, setNow] = useState(Date.now);
  useFocusEffect(
    useCallback(() => {
      if (!user?.id) return;
      let live = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Minute precision keeps this small card from re-rendering the profile.
      const tick = () => {
        if (timer) clearTimeout(timer);
        if (AppState.currentState !== "active") return;
        const time = Date.now();
        setNow(time);
        timer = setTimeout(tick, 60_000 - (time % 60_000) + 10);
      };
      tick();
      const app = AppState.addEventListener("change", tick);
      void api<{ examPeriods: ExamPeriod[] }>("/v1/calendar/exam-periods")
        .then((data) => {
          if (live) setSnapshot({ scope, periods: Array.isArray(data.examPeriods) ? data.examPeriods : [] });
        })
        .catch(() => undefined);
      return () => {
        live = false;
        if (timer) clearTimeout(timer);
        app.remove();
      };
    }, [scope, user?.id]),
  );
  const period = currentExamPeriod(snapshot?.scope === scope ? snapshot.periods : [], now);
  if (!period) {
    if (!showTimetable) return null;
    return (
      <Pressable
        accessibilityRole="button"
        onPress={() => router.push("/exam-timetable")}
        style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      >
        <View style={styles.icon}>
          <Ionicons name="calendar-outline" size={22} color={theme.deepBrand} />
        </View>
        <View style={styles.copy}>
          <Text style={styles.title}>Exam timetable</Text>
          <Text style={styles.dates}>Papers, dates and reminders</Text>
        </View>
        <Ionicons name="arrow-forward" size={20} color="#432317" />
      </Pressable>
    );
  }
  const countdown = examCountdown(period, now);
  const ongoing = countdown.phase === "ongoing";
  const unit = countdown.daysRemaining === 1 ? "day" : "days";
  const date = `${formatExamDate(period.startsOn)} – ${formatExamDate(period.endsOn)}`;
  const displayDate =
    period.startsOn === period.endsOn
      ? formatExamDate(period.endsOn)
      : period.startsOn.slice(0, 7) === period.endsOn.slice(0, 7)
        ? `${Number(period.startsOn.slice(-2))}–${formatExamDate(period.endsOn)}`
        : date;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${ongoing ? "Exams in progress" : "Exam countdown"}, ${countdown.daysRemaining} ${unit} ${ongoing ? "left" : "to go"}. ${date}. View countdown.`}
      onPress={() => router.push("/exam-countdown")}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      {!compact && (
        <View style={styles.icon}>
          <Ionicons name="calendar-outline" size={22} color={theme.deepBrand} />
        </View>
      )}
      <View style={styles.copy}>
        <Text style={styles.title}>{ongoing ? "Exams in progress" : "Exam countdown"}</Text>
        <Text style={styles.dates}>{displayDate}</Text>
      </View>
      <View style={styles.count}>
        <View style={styles.ring}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.number,!ongoing&&countdown.daysRemaining<=25&&{color:"#a31924"}]}>
            {countdown.daysRemaining}
          </Text>
        </View>
        <Text style={styles.unit}>
          {unit}
          {"\n"}
          {ongoing ? "left" : "to go"}
        </Text>
      </View>
    </Pressable>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    card: {
      marginHorizontal: 20,
      minHeight: 84,
      paddingHorizontal: 14,
      paddingVertical: 14,
      borderRadius: 23,
      backgroundColor: theme.canvas === "#000000" ? "#F6BB92" : "#FFE3D0",
      flexDirection: "row",
      gap: 11,
      alignItems: "center",
    },
    icon: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 13,
      backgroundColor: "#FFDBBD",
    },
    copy: { flex: 1, minWidth: 0, gap: 4 },
    title: {
      fontSize: 16,
      lineHeight: 21,
      fontFamily: theme.font.bold,
      color: "#371B10",
      letterSpacing: -0.4,
    },
    dates: { fontFamily: theme.font.medium, color: "#68402C", fontSize: 11, lineHeight: 16 },
    count: { flexDirection: "row", alignItems: "center", gap: 7 },
    ring: {
      width: 46,
      height: 46,
      borderRadius: 23,
      borderWidth: 3,
      borderColor: "#D68D63",
      borderTopColor: "#723318",
      borderRightColor: "#723318",
      justifyContent: "center",
      alignItems: "center",
    },
    number: {
      fontFamily: theme.font.bold,
      color: "#381C0E",
      fontSize: 18,
      fontVariant: ["tabular-nums"],
    },
    unit: { fontFamily: theme.font.semibold, color: "#522A18", fontSize: 11, lineHeight: 14 },
    pressed: { transform: [{ scale: 0.985 }] },
  });
