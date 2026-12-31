import { BulkHeader, BulkMenu, type BulkSelectionState as Selected } from "./bulk-selection";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { selectionAsync } from "@/src/lib/haptics";
import {
  compliment,
  courseIssue,
  courseOrder,
  gradeRows,
  gradeTotal,
  termLabel,
  type Course,
  type CourseSort,
  type GradeTotal,
  type GradingScale,
  type Plan,
  type Semester,
} from "@/src/lib/grade-record";
import { standing } from "@/src/lib/degree-class";
import { courseCodeIdentity } from "@/src/lib/grade-import";
import { KeyboardModal, KeyboardScrollView } from "./keyboard-viewport";
import { useReducedMotionPreference } from "./product-ui";
import { SkeletonBlock } from "./skeleton";
import { ToolField } from "./toolkit";

type Icon = keyof typeof Ionicons.glyphMap;
export const useGradeStyles = () => useThemeStyles(makeStyles);

export function Action({
  label,
  onPress,
  icon,
  primary = false,
  disabled = false,
  danger = false,
}: {
  label: string;
  onPress: () => void;
  icon?: Icon;
  primary?: boolean;
  disabled?: boolean;
  danger?: boolean;
}) {
  const { styles, theme } = useGradeStyles();
  const color = primary ? "white" : danger ? theme.error : theme.accentText;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        styles.outline,
        primary && styles.primary,
        (pressed || disabled) && styles.dim,
      ]}
    >
      {icon && <Ionicons name={icon} size={18} color={color} />}
      <Text style={[styles.label, { color, flexShrink: 1, textAlign: "center" }]}>{label}</Text>
    </Pressable>
  );
}
export function IconButton({
  icon,
  label,
  onPress,
  disabled = false,
}: {
  icon: Icon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { styles, theme } = useGradeStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.icon, (pressed || disabled) && styles.dim]}
    >
      <Ionicons name={icon} size={22} color={theme.text} />
    </Pressable>
  );
}

export function Sheet({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const { styles } = useGradeStyles(),
    reduced = useReducedMotionPreference();
  return (
    <KeyboardModal visible transparent animationType={reduced ? "none" : "fade"} onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.shade}>
        <Pressable
          accessibilityLabel="Close"
          accessibilityRole="button"
          style={StyleSheet.absoluteFill}
          onPress={close}
        />
        <SafeAreaView edges={["bottom"]} style={styles.sheet}>
          <View
            style={{
              width: 38,
              height: 4,
              borderRadius: 3,
              alignSelf: "center",
              marginBottom: 6,
              backgroundColor: styles.table.borderColor,
            }}
          />
          <View style={styles.row}>
            <Text accessibilityRole="header" style={[styles.heading, styles.flex]}>
              {title}
            </Text>
            <IconButton icon="close" label="Close" onPress={close} />
          </View>
          <KeyboardScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
            {children}
          </KeyboardScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </KeyboardModal>
  );
}
export function GradePage({
  title,
  children,
  selection,
  count,
  onBack,
  busy = false,
  tab = false,
  resetKey,
}: {
  title: string;
  children: ReactNode;
  selection: Selected;
  count: number;
  onBack?: () => void;
  busy?: boolean;
  tab?: boolean;
  resetKey: string;
}) {
  const { styles } = useGradeStyles();
  const scroll = useRef<KeyboardScrollView>(null);
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [resetKey]);
  function back() {
    if (busy) return;
    if (onBack) onBack();
    else router.canGoBack() ? router.back() : router.replace("/(tabs)");
  }
  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android" || selection.active || (!onBack && !busy)) return;
      const listener = BackHandler.addEventListener("hardwareBackPress", () => {
        back();
        return true;
      });
      return () => listener.remove();
    }, [selection.active, onBack, busy]),
  );
  return (
    <SafeAreaView edges={tab ? ["top"] : ["top", "bottom"]} style={styles.screen}>
      <View style={styles.wrap}>
        <View style={styles.header}>
          {selection.active ? (
            <BulkHeader
              selection={selection}
              count={count}
              {...(selection.noun === "courses"
                ? { description: "Review your new GPA before saving these changes." }
                : {})}
            />
          ) : (
            <>
              <IconButton icon="arrow-back" label="Go back" onPress={back} disabled={busy} />
              <Text accessibilityRole="header" style={[styles.heading, styles.flex]}>
                {title}
              </Text>
              {count > 0 && <BulkMenu selection={selection} disabled={busy} />}
            </>
          )}
        </View>
        <KeyboardScrollView
          ref={scroll}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.content, tab && { paddingBottom: 115 }]}
        >
          {children}
        </KeyboardScrollView>
      </View>
    </SafeAreaView>
  );
}

export function Reveal({ children }: { children: ReactNode }) {
  const reduced = useReducedMotionPreference();
  const value = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) {
      value.setValue(1);
      return;
    }
    const animation = Animated.timing(value, {
      toValue: 1,
      duration: 250,
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [value, reduced]);
  return (
    <Animated.View
      style={{
        opacity: value,
        transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }],
      }}
    >
      {children}
    </Animated.View>
  );
}
export const formatGpa = (gpa: number | null) => (gpa == null ? "—" : gpa.toFixed(2));
export function Summary({
  title,
  total,
  scale,
  detail,
  main = false,
  trend = [],
  progress,
  preview,
  lastUnits,
  moves = [],
}: {
  title: string;
  total: GradeTotal;
  scale: GradingScale;
  detail: string;
  main?: boolean;
  trend?: (number | null)[];
  progress?: number;
  preview?: GradeTotal;
  /** The units of the latest semester, for what the next one can change. */
  lastUnits?: number;
  /** What weighs most in this average, in finished sentences. */
  moves?: string[];
}) {
  const { styles, theme, isDark } = useGradeStyles();
  const maximum = scale ? Math.max(0, ...Object.values(scale)) : 0;
  const ratio = maximum > 0 && total.gpa !== null ? Math.min(total.gpa / maximum, 1) : 0;
  const place = main ? standing(total, scale, lastUnits) : null, message = place?.name ?? compliment(total.gpa, maximum);
  const number = (
    <Reveal key={String(total.gpa)}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1.2}
        style={[styles.number, { fontSize: main ? 48 : 42 }]}
        accessibilityLiveRegion="polite"
      >
        {formatGpa(total.gpa)}
      </Text>
    </Reveal>
  );
  if (main)
    return (
      <LinearGradient
        colors={isDark ? ["#482719", "#2F1B13", theme.canvas] : ["#FBE2D2", "#FFF0E6", theme.canvas]}
        style={{ alignItems: "center", paddingTop: 20, paddingHorizontal: 12, borderRadius: 28, gap: 4 }}
      >
        <Text style={[styles.label, styles.active, { letterSpacing: 0.6 }]}>{title}</Text>
        <View
          style={{ width: 216, height: 166, alignItems: "center", justifyContent: "center", paddingTop: 38 }}
        >
          <View
            pointerEvents="none"
            accessible={false}
            style={{ position: "absolute", top: 10, width: 204, height: 204 }}
          >
            {Array.from({ length: 41 }, (_, i) => (
              <View
                key={i}
                style={[
                  StyleSheet.absoluteFill,
                  { alignItems: "center", transform: [{ rotate: -118 + i * 5.9 + "deg" }] },
                ]}
              >
                <View
                  style={{
                    width: 4,
                    height: i % 5 === 0 ? 19 : 12,
                    borderRadius: 4,
                    backgroundColor:
                      ratio > 0 && i <= Math.round(ratio * 40)
                        ? theme.accentText
                        : isDark
                          ? "#795342"
                          : "#E4C5B4",
                  }}
                />
              </View>
            ))}
          </View>
          {number}
          <Text style={styles.meta}>{maximum > 0 ? "out of " + maximum.toFixed(2) : "Weighted GPA"}</Text>
        </View>
        {!!message && <Text style={place ? [styles.heading, { textAlign: "center" }] : styles.note}>{message}</Text>}
        {!!place && <Text style={[styles.body, { textAlign: "center" }]}>{place.next}</Text>}
        <Text style={[styles.meta, { textAlign: "center" }]}>
          {detail}
          {place ? "\nClass limits that most schools use. Your handbook goes first." : ""}
        </Text>
        <View style={[styles.row, { alignSelf: "stretch", paddingTop: 14 }]}>
          {[
            ["Units", total.units],
            ["Points", Number(total.points.toFixed(2))],
          ].map(([label, n]) => (
            <View key={label} style={[styles.flex, { alignItems: "center" }]}>
              <Text style={styles.heading}>{n}</Text>
              <Text style={styles.meta}>{label}</Text>
            </View>
          ))}
          {trend.length >= 2 && (
            <View
              style={[styles.flex, { alignItems: "center", gap: 4 }]}
              accessibilityLabel="Recent semester averages"
            >
              <View style={[styles.row, { height: 24, gap: 3, alignItems: "flex-end" }]}>
                {trend.slice(-7).map((score, i, a) => (
                  <View
                    key={i}
                    style={{
                      width: 5,
                      borderRadius: 3,
                      height: Math.max(
                        2,
                        (24 * (score ?? 0)) / Math.max(maximum, ...a.map((n) => n ?? 0), 1),
                      ),
                      backgroundColor: theme.accentText,
                      opacity: i === a.length - 1 ? 1 : 0.4,
                    }}
                  />
                ))}
              </View>
              <Text style={styles.meta}>Trend</Text>
            </View>
          )}
        </View>
        {moves.length > 0 && (
          <View style={{ alignSelf: "stretch", gap: 6, paddingTop: 16 }}>
            <Text style={styles.label}>What moves it</Text>
            {moves.map((line) => (
              <Text key={line} style={styles.meta}>{line}</Text>
            ))}
          </View>
        )}
      </LinearGradient>
    );
  return (
    <View
      style={{
        borderRadius: 22,
        backgroundColor: theme.surface,
        borderWidth: 1,
        borderColor: theme.border,
        overflow: "hidden",
      }}
    >
      <LinearGradient
        start={{ x: 0, y: 1 }}
        end={{ x: 1, y: 0 }}
        colors={isDark ? [theme.surface, "#492C20"] : [theme.surface, "#FFE2CF"]}
        style={{ padding: 18, gap: 8 }}
      >
        <View style={styles.row}>
          <View style={styles.flex}>
            <Text style={[styles.label, styles.active]}>{title}</Text>
            <View style={styles.row}>
              <View style={{ flexShrink: 1 }}>{number}</View>
              {maximum > 0 && <Text style={styles.meta}>/ {maximum.toFixed(2)}</Text>}
            </View>
          </View>
          <View style={styles.stats}>
            {preview && <Text style={styles.label}>CGPA {formatGpa(preview.gpa)}</Text>}
            <Text style={styles.label}>{Number(total.units.toFixed(2))} units</Text>
            <Text style={styles.meta}>{Number(total.points.toFixed(2))} points</Text>
          </View>
        </View>
        <Text style={styles.meta}>{detail}</Text>
        {progress !== undefined && (
          <View style={{ flexDirection: "row", gap: 3 }}>
            {Array.from({ length: 20 }, (_, i) => (
              <View
                key={i}
                style={[
                  styles.flex,
                  {
                    height: 6,
                    borderRadius: 2,
                    backgroundColor: i < Math.round(progress * 20) ? theme.accentText : theme.border,
                  },
                ]}
              />
            ))}
          </View>
        )}
      </LinearGradient>
    </View>
  );
}

export function GradeSkeleton({ planner = false }: { planner?: boolean }) {
  const { styles } = useGradeStyles();
  return (
    <View
      accessibilityLabel={planner ? "Opening grade planner" : "Opening academic record"}
      accessibilityState={{ busy: true }}
      style={{ gap: 14 }}
    >
      {planner && <SkeletonBlock width="60%" height={35} />}
      <SkeletonBlock height={planner ? 142 : 282} radius={24} />
      {!planner && <SkeletonBlock height={45} radius={12} />}
      <View style={styles.row}>
        {[0, 1].map((i) => (
          <View key={i} style={styles.flex}>
            <SkeletonBlock height={45} radius={12} />
          </View>
        ))}
      </View>
      {[0, 1, 2].map((i) => (
        <View key={i} style={styles.row}>
          <View style={[styles.flex, { gap: 6 }]}>
            <SkeletonBlock width="60%" />
            <SkeletonBlock width="40%" height={9} />
          </View>
          <SkeletonBlock width={48} height={34} />
        </View>
      ))}
    </View>
  );
}

export function SemesterSheet({
  initial,
  close,
  onApply,
  submit,
  locked = false,
  allowCombined = false,
}: {
  initial: Semester;
  close: () => void;
  onApply: (term: Semester) => void;
  submit: string;
  locked?: boolean;
  allowCombined?: boolean;
}) {
  const { styles, theme } = useGradeStyles();
  const [term, setTerm] = useState(initial);
  const year = Number(term.sessionLabel.slice(0, 4));
  const yearBy = (step: number) => setTerm({ ...term, sessionLabel: year + step + "/" + (year + step + 1) });
  return (
    <Sheet title="Choose semester" close={close}>
      <View
        style={{ alignItems: "center", borderRadius: 18, backgroundColor: theme.surfaceTint, padding: 12 }}
      >
        <Text style={styles.meta}>Academic session</Text>
        <View style={[styles.row, { alignSelf: "stretch", justifyContent: "space-between" }]}>
          <IconButton
            icon="chevron-back"
            label="Previous session"
            disabled={locked || year <= 2000}
            onPress={() => yearBy(-1)}
          />
          <Reveal key={year}>
            <Text style={styles.heading}>{term.sessionLabel}</Text>
          </Reveal>
          <IconButton
            icon="chevron-forward"
            label="Next session"
            disabled={
              locked ||
              year >= Math.max(new Date().getFullYear() + 1, Number(initial.sessionLabel.slice(0, 4)))
            }
            onPress={() => yearBy(1)}
          />
        </View>
      </View>
      <Text style={[styles.label,{fontSize:18}]}>Level</Text>
      <View style={[styles.grades, { gap: 6 }]}>
        {Array.from(new Set(["100", "200", "300", "400", "500", "600", "700", initial.levelCode])).map(
          (level) => (
            <Pressable
              key={level}
              accessibilityRole="radio"
              accessibilityState={{ checked: term.levelCode === level }}
              onPress={() => setTerm({ ...term, levelCode: level })}
              style={[
                styles.grade,
                {
                  minWidth: 43,
                  backgroundColor: term.levelCode === level ? theme.surfaceTint : theme.surface,
                  borderColor: term.levelCode === level ? theme.accentText : theme.border,
                  borderWidth: 1,
                },
              ]}
            >
              <Text style={[styles.label, level === term.levelCode && styles.active]}>{level}</Text>
            </Pressable>
          ),
        )}
      </View>
      <View
        style={[
          styles.row,
          { padding: 4, backgroundColor: theme.surfaceMuted, borderRadius: 16, marginVertical: 6 },
        ]}
      >
        {(allowCombined ? [1, 2, 0] : [1, 2]).map((semester) => (
          <Pressable
            key={semester}
            accessibilityRole="radio"
            accessibilityState={{ checked: term.semester === semester, disabled: locked }}
            disabled={locked}
            onPress={() => setTerm({ ...term, semester })}
            style={[
              styles.flex,
              styles.action,
              {
                backgroundColor: term.semester === semester ? theme.surface : "transparent",
                borderRadius: 13,
                paddingHorizontal: 6, gap: 5,
              },
            ]}
          >
            {allowCombined && <Ionicons name={semester === 0 ? "layers-outline" : semester === 1 ? "calendar-outline" : "calendar-number-outline"}
              size={17} color={term.semester === semester ? theme.accentText : theme.textMuted}/>}
            <Text
              style={[
                styles.label,
                term.semester === semester && styles.active,
                { flexShrink: 1, textAlign: "center" },
              ]}
            >
              {allowCombined ? semester === 0 ? "Both" : semester === 1 ? "First" : "Second" : semester === 1 ? "First semester" : "Second semester"}
            </Text>
          </Pressable>
        ))}
      </View>
      {allowCombined && term.semester === 0 && <Text style={styles.meta}>For one result sheet covering both semesters. The combined GPA uses each course’s credit units.</Text>}
      <Action icon="arrow-forward" label={submit} primary onPress={() => onApply(term)} />
    </Sheet>
  );
}

export function PlanChoice({
  plan,
  scale,
  onPress,
}: {
  plan: Plan;
  scale: GradingScale;
  onPress: () => void;
}) {
  const { styles, theme } = useGradeStyles();
  const { rows } = gradeRows(plan.courses, scale);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.listRow, pressed && styles.dim]}
    >
      <View style={styles.flex}>
        <Text style={styles.label}>{termLabel(plan)}</Text>
        <Text style={styles.meta}>
          {plan.levelCode} level · {rows.length} of {plan.courses.length} graded
        </Text>
      </View>
      <Text style={styles.label}>{formatGpa(gradeTotal(rows).gpa)}</Text>
      <Ionicons name="chevron-forward" color={theme.textMuted} size={17} />
    </Pressable>
  );
}

export function CourseList({
  onGrade,
  courses,
  selection,
  onEdit,
  sort,
  setSort,
  disabled = false,
  scale,
  complete = false,
}: {
  courses: Course[];
  selection: Selected;
  onGrade?: (index: number, grade: string | null) => void;
  onEdit: (index: number) => void;
  sort: CourseSort;
  setSort: (value: CourseSort) => void;
  disabled?: boolean;
  scale: GradingScale;
  complete?: boolean;
}) {
  const { styles, theme } = useGradeStyles();
  const [activeGrade, setActiveGrade] = useState<number | null>(null);
  useEffect(() => {
    setActiveGrade(null);
  }, [selection.active, courses.length, sort]);
  function column(field: "code" | "name", label: string) {
    const active = sort.startsWith(field);
    const asc = active && sort.endsWith("Asc");
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={"Sort by " + label.toLowerCase() + (asc ? " descending" : " ascending")}
        onPress={() =>
          setSort(field === "code" ? (asc ? "codeDesc" : "codeAsc") : asc ? "nameDesc" : "nameAsc")
        }
        style={styles.column}
      >
        <Text style={[styles.label, active && styles.active]}>{label}</Text>
        <Ionicons
          name={active ? (asc ? "arrow-up" : "arrow-down") : "swap-vertical"}
          color={active ? theme.accentText : theme.textMuted}
          size={14}
        />
      </Pressable>
    );
  }
  if (!courses.length) return <Text style={styles.meta}>Add your first course to see a GPA.</Text>;
  return (
    <View style={styles.table}>
      <View style={styles.tableHead}>
        <View style={[styles.flex, styles.row]}>
          {column("code", "Code")}
          {column("name", "Name")}
        </View>
        <Text style={[styles.meta, styles.cell]}>Units</Text>
        <Text style={[styles.meta, styles.cell]}>Grade</Text>
      </View>
      {courseOrder(courses, sort).map(({ course, index }) => {
        const checked = selection.checked.has(String(index));
        const issue = courseIssue(course, scale, complete);
        return (
          <View key={index}>
            <View style={[styles.listRow, checked && styles.checked]}>
              <Pressable
                accessibilityRole={selection.active ? "checkbox" : "button"}
                accessibilityState={selection.active ? { checked, disabled } : { disabled }}
                accessibilityHint={selection.active ? "Toggle selection" : "Tap to edit or hold to select"}
                disabled={disabled}
                delayLongPress={360}
                onLongPress={() => selection.start(String(index))}
                onPress={() => (selection.active ? selection.toggle(String(index)) : onEdit(index))}
                style={({ pressed }) => [styles.flex, styles.row, { minHeight: 44 }, pressed && styles.dim]}
              >
                {selection.active && (
                  <Ionicons
                    name={checked ? "checkbox" : "square-outline"}
                    size={20}
                    color={theme.accentText}
                  />
                )}
                <View style={styles.flex}>
                  <Text numberOfLines={1} style={[styles.label, !!issue && styles.error]}>
                    {course.course_code || "Missing code"}
                  </Text>
                  {issue ? (
                    <Text style={styles.error}>{issue}</Text>
                  ) : (
                    course.title.toUpperCase() !== course.course_code.toUpperCase() && (
                      <Text numberOfLines={1} style={styles.meta}>
                        {course.title}
                      </Text>
                    )
                  )}
                </View>
                <Text style={[styles.body, styles.cell]}>{course.units || "—"}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={disabled}
                accessibilityLabel={course.course_code + " grade " + (course.grade || "ungraded")}
                onPress={() => {
                  if (selection.active) selection.toggle(String(index));
                  else if (onGrade && scale) setActiveGrade(index === activeGrade ? null : index);
                  else onEdit(index);
                }}
                style={[styles.grade, { width: 45, flexGrow: 0, backgroundColor: theme.surfaceTint }]}
              >
                <Text style={[styles.label, styles.active]}>{course.grade || "—"}</Text>
              </Pressable>
            </View>
            {onGrade && scale && !selection.active && activeGrade === index && (
              <Reveal>
                <View style={[styles.grades, { paddingHorizontal: 12, paddingBottom: 12 }]}>
                  {["", ...Object.keys(scale)].map((letter) => (
                    <Pressable
                      key={letter}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: letter === (course.grade ?? "") }}
                      disabled={disabled}
                      onPress={() => {
                        void selectionAsync();
                        onGrade(index, letter || null);
                        setActiveGrade(null);
                      }}
                      style={[styles.grade, letter === (course.grade ?? "") && styles.primary]}
                    >
                      <Text style={[styles.label, letter === (course.grade ?? "") && { color: "white" }]}>
                        {letter || "—"}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </Reveal>
            )}
          </View>
        );
      })}
    </View>
  );
}

export function CourseEditor({
  courses,
  index,
  scale,
  complete = false,
  onSave,
  close,
  hasNext = false,
}: {
  courses: Course[];
  index: number;
  scale: GradingScale;
  complete?: boolean;
  onSave: (course: Course, next: boolean) => void;
  close: () => void;
  hasNext?: boolean;
}) {
  const { styles, theme } = useGradeStyles();
  const existing = courses[index];
  const [draft, setDraft] = useState<Course>(
    existing ?? { course_code: "", title: "", units: null, grade: null },
  );
  const [point, setPoint] = useState(existing?.gradePoint == null ? "" : String(existing.gradePoint));
  const [error, setError] = useState("");
  function change(fields: Partial<Course>) {
    setDraft({ ...draft, ...fields });
    setError("");
  }
  function save(next: boolean) {
    const row = {
      ...draft,
      course_code: draft.course_code.trim().toUpperCase(),
      title: draft.title.trim(),
      units: draft.units ? Number(draft.units) : null,
      grade: draft.grade?.trim().toUpperCase() || null,
      gradePoint: scale
        ? (scale[draft.grade ?? ""] ?? null)
        : point.trim() && draft.grade
          ? Number(point)
          : null,
    };
    const issue = courseIssue(row, scale, complete);
    if (issue) {
      setError(issue);
      return;
    }
    if (
      courses.some(
        (c, i) => i !== index && courseCodeIdentity(c.course_code) === courseCodeIdentity(row.course_code),
      )
    ) {
      setError("That course is already in this semester.");
      return;
    }
    onSave(row, next);
  }
  return (
    <Sheet title={existing ? "Edit course" : "Add course"} close={close}>
      <View style={styles.row}>
        <View style={styles.flex}>
          <ToolField
            label="Course code"
            value={draft.course_code}
            maxLength={24}
            autoCapitalize="characters"
            onChangeText={(course_code) => change({ course_code })}
            placeholder="CPE 211"
          />
        </View>
        <View style={{ width: 92 }}>
          <ToolField
            label="Units"
            value={draft.units == null ? "" : String(draft.units)}
            keyboardType="decimal-pad"
            onChangeText={(units) => change({ units })}
            placeholder="3"
          />
        </View>
      </View>
      <ToolField
        label="Course name"
        value={draft.title}
        maxLength={complete ? 180 : 160}
        onChangeText={(title) => change({ title })}
        placeholder="Digital systems"
      />
      {scale ? (
        <>
          <Text style={styles.meta}>Grade</Text>
          <View style={styles.grades}>
            {[...(complete ? [] : [""]), ...Object.keys(scale)].map((grade) => {
              const selected = grade === (draft.grade ?? "");
              return (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityLabel={grade || "Ungraded"}
                  accessibilityState={{ checked: selected }}
                  key={grade}
                  onPress={() => {
                    void selectionAsync();
                    change({ grade: grade || null });
                  }}
                  style={[styles.grade, selected && styles.primary]}
                >
                  <Text style={[styles.label, { color: selected ? "white" : theme.text }]}>
                    {grade || "—"}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : (
        <>
          <Text style={styles.meta}>Use your school’s scale to enter grade points.</Text>
          <View style={styles.row}>
            <View style={styles.flex}>
              <ToolField
                label="Grade"
                maxLength={3}
                autoCapitalize="characters"
                value={draft.grade ?? ""}
                onChangeText={(grade) => {
                  setPoint("");
                  change({ grade });
                }}
              />
            </View>
            <View style={styles.flex}>
              <ToolField
                label="Grade point"
                keyboardType="decimal-pad"
                value={point}
                onChangeText={(value) => {
                  setError("");
                  setPoint(value);
                }}
              />
            </View>
          </View>
        </>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <View style={styles.row}>
        {hasNext && <Action label={existing ? "Save & next" : "Add another"} onPress={() => save(true)} />}
        <Action label={existing ? "Done" : "Add course"} onPress={() => save(false)} primary />
      </View>
    </Sheet>
  );
}

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: theme.canvas },
    wrap: { width: "100%", maxWidth: 570, alignSelf: "center", flex: 1 },
    header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, minHeight: 56, gap: 6 },
    content: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 48, gap: 14 },
    heading: { fontFamily: theme.font.displayStrong, fontSize: 21, color: theme.text },
    label: { fontFamily: theme.font.semibold, fontSize: 14, color: theme.text },
    body: { fontFamily: theme.font.body, fontSize: 14, lineHeight: 20, color: theme.text },
    meta: { fontFamily: theme.font.body, fontSize: 12, lineHeight: 18, color: theme.textMuted },
    error: { fontFamily: theme.font.medium, fontSize: 13, lineHeight: 19, color: theme.error },
    row: { flexDirection: "row", alignItems: "center", gap: 8 },
    flex: { flex: 1, minWidth: 0 },
    dim: { opacity: 0.48 },
    action: {
      minHeight: 45,
      flexDirection: "row",
      gap: 6,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 6,
      paddingVertical: 5,
    },
    outline: {
      flexGrow: 1,
      flexBasis: "auto",
      flexShrink: 1,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    primary: { backgroundColor: theme.deepBrand, borderColor: theme.deepBrand },
    icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
    shade: { flex: 1, backgroundColor: "rgba(26,16,12,.42)", justifyContent: "flex-end", paddingTop: 45 },
    sheet: {
      alignSelf: "center",
      width: "100%",
      maxWidth: 540,
      maxHeight: "100%",
      backgroundColor: theme.canvas,
      borderTopLeftRadius: 25,
      borderTopRightRadius: 25,
      paddingHorizontal: 18,
      paddingTop: 10,
    },
    sheetBody: { gap: 10, paddingTop: 8, paddingBottom: 20 },
    gpaPill: {
      minWidth: 55,
      borderRadius: 10,
      padding: 8,
      backgroundColor: theme.surfaceTint,
    },
    gpaValue: {
      color: theme.accentText,
      fontVariant: ["tabular-nums"],
      fontFamily: theme.font.bold,
      textAlign: "center",
      fontSize: 14,
    },
    number: {
      fontFamily: theme.font.displayStrong,
      fontSize: 46,
      color: theme.text,
      fontVariant: ["tabular-nums"],
    },
    unit: { fontFamily: theme.font.medium, fontSize: 14, color: theme.textMuted },
    note: {
      fontFamily: theme.font.calligraphy,
      color: theme.accentText,
      fontSize: 17,
      lineHeight: 21,
    },
    stats: { alignItems: "flex-end", gap: 3 },
    table: {
      borderWidth: 1,
      borderRadius: 16,
      overflow: "hidden",
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    tableHead: {
      backgroundColor: theme.surfaceMuted,
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 12,
    },
    column: { minHeight: 44, flexDirection: "row", gap: 3, alignItems: "center" },
    listRow: {
      minHeight: 53,
      paddingVertical: 8,
      paddingHorizontal: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
    },
    checked: { backgroundColor: theme.surfaceTint },
    active: { color: theme.accentText },
    cell: { width: 45, textAlign: "center" },
    grades: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
    grade: {
      minWidth: 38,
      flexGrow: 1,
      maxWidth: 56,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 11,
      backgroundColor: theme.surfaceMuted,
    },
  });
