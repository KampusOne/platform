import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import type { dashboardLinks } from "./agent-shortcuts";
import { AcademicExamStatus } from "./academic-exam-status";
import { SlideIn } from "./slide-in";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";

type SummaryProps = {
  dashboards: ReturnType<typeof dashboardLinks>;
  cgpa: string;
  semesters: number | null;
  reduced: boolean;
  children: ReactNode;
};

export function ProfileSummary({ dashboards, cgpa, semesters, reduced, children }: SummaryProps) {
  const { isDark, theme, styles } = useThemeStyles(createStyles);
  const { width, fontScale } = useWindowDimensions();
  const [focused, setFocused] = useState("");
  const tint = isDark ? theme.peach : theme.accentText;
  const semesterLabel =
    semesters === null
      ? "Grades and semesters"
      : semesters === 0
        ? "Plan your first semester"
        : `${semesters} ${semesters === 1 ? "semester" : "semesters"}`;

  const rows = [
    {
      title: "Learning library", detail: "Purchases, bookmarks & Kira Studio",
      icon: "library-outline", href: "/saved-learning",
    },
    {
      title: "Academic record", detail: semesterLabel,
      icon: "school-outline", href: "/gpa",
    },
    ...dashboards,
  ] as const;

  return (
    <View style={styles.wrapper}>
      <LinearGradient
        pointerEvents="none"
        colors={isDark ? ["#3C271E", "#211A18"] : ["#FFE9D8", "#FFF3EA"]}
        style={styles.backdrop}
      />
      <SlideIn from={-16} reduced={reduced}>
        <AcademicExamStatus showTimetable compact={width / fontScale < 360} />
      </SlideIn>
      {rows.map(({ title, detail, icon, href }, index) => (
        <SlideIn key={title} from={16} delay={65 + index * 55} reduced={reduced}>
          <Pressable
            accessibilityRole="button"
            accessibilityHint={href === "/gpa" ? "Open the CGPA calculator" : "Open " + title}
            onBlur={() => setFocused("")}
            onFocus={() => setFocused(title)}
            onPress={() => router.push(href)}
            style={({ pressed }) => [styles.row, focused === title && styles.focus, pressed && styles.pressed]}
          >
            <LinearGradient
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              colors={isDark ? ["#402A20", "#251F1D"] : ["#FFFFFF", "#FFF4E9"]}
            />
            <View style={styles.icon}>
              <Ionicons name={icon} color={tint} size={22} />
            </View>
            <View style={styles.copy}>
              <Text style={styles.title}>{title}</Text>
              <Text style={styles.detail}>{detail}</Text>
            </View>
            {href === "/gpa" ? (
              <View style={styles.grade}>
                <Text style={styles.value} numberOfLines={1} adjustsFontSizeToFit>
                  {cgpa}
                </Text>
                <Text style={styles.unit}>CGPA</Text>
              </View>
            ) : (
              <Ionicons name="arrow-forward" color={tint} size={20} />
            )}
          </Pressable>
        </SlideIn>
      ))}
      {children}
    </View>
  );
}

const createStyles = (theme: Theme) => {
  const dark = theme.canvas === "#000000";
  return StyleSheet.create({
    wrapper: { marginTop: 18, paddingBottom: 12, marginBottom: 16 },
    backdrop: {
      position: "absolute",
      top: 39,
      left: 0,
      right: 0,
      bottom: 0,
      borderRadius: 32,
      overflow: "hidden",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: 76,
      gap: 12,
      marginHorizontal: 20,
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginTop: 10,
      borderWidth: 1,
      borderRadius: 22,
      overflow: "hidden",
      borderColor: dark ? "#FFFFFF24" : "#EBCFBA",
      backgroundColor: dark ? "#FFFFFF06" : "#FFFFFF",
    },
    pressed: { opacity: 0.76 },
    focus: { borderColor: "#F6BB92" },
    icon: {
      width: 40,
      height: 40,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.surfaceTint,
      borderRadius: 13,
    },
    copy: { flex: 1, gap: 4, minWidth: 0 },
    title: {
      color: theme.text,
      fontFamily: theme.font.semibold,
      fontSize: 15,
      lineHeight: 20,
      letterSpacing: -0.2,
    },
    detail: { color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12, lineHeight: 17 },
    grade: { alignItems: "center", maxWidth: "30%" },
    value: {
      color: theme.accentText,
      fontSize: 19,
      fontFamily: theme.font.bold,
      fontVariant: ["tabular-nums"],
    },
    unit: {
      color: theme.textMuted,
      fontSize: 10,
      letterSpacing: 0.6,
      fontFamily: theme.font.semibold,
      marginTop: 2,
    },
  });
};
