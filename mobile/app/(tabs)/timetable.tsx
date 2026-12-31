import {markTimetableChanged} from "@/src/lib/alarm-refresh";
import {useAuth} from "@/src/auth/auth-context";
import {cacheScopeForUser} from "@/src/lib/request-policy";
import { useActiveScreen } from "@/src/lib/use-active-screen";
import { KeyboardScrollView as ScrollView } from "@/src/components/keyboard-viewport";
import {HolidayNotice,useBreaks} from "@/src/components/class-breaks";
import {breakAt} from "@/src/lib/class-breaks";
import ExamTimetable from "../exam-timetable";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import { WeekStrip, days, timetablePalette } from "@/src/components/week-strip";
import { SlideIn } from "@/src/components/slide-in";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { campusNow } from "@/src/lib/home-day";
import { classPhase, dateAt, occursOn } from "@/src/lib/timetable-dates";
import { BulkHeader, SelectionCheckbox, useBulkSelection } from "@/src/components/bulk-selection";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  type TextInputProps,
  useWindowDimensions,
  View,
} from "react-native";

import { ApiError, api, peekApiCache } from "@/src/lib/api";
import { refreshScreenRead } from "@/src/lib/screen-read";

import { syncAlarms, type Alarm } from "@/src/lib/alarms";
type Entry = {
  id: string;
  title: string;
  course_code: string | null;
  venue: string | null;
  lecturer: string | null;
  day_of_week: number;
  occurs_on?: string | null;
  starts_at: string;
  ends_at: string;
  reminder_minutes: number;
  reminder_enabled: boolean;
};

export default function TimetableScreen() {
  const {user}=useAuth();
  return <Timetable key={user ? cacheScopeForUser(user) : "signed-out"}/>;
}
function Timetable() {
  const {user}=useAuth();
  const activeScreen = useActiveScreen();
  const { theme, styles, isDark } = useThemeStyles(createStyles);
  const colors = isDark ? timetablePalette.dark : timetablePalette.light;

  const reduced = useReducedMotionPreference();
  const insets = useSafeAreaInsets();
  const [options, setOptions] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const { view } = useLocalSearchParams<{ view?: string }>();
  const [examActive, setExamActive] = useState<boolean | null>(()=>{
    const warm = peekApiCache<{period?:{active?:boolean}}>("/v1/exams", {allowStale:true});
    return warm ? !!warm.period?.active : null;
  });
  const [showClasses, setShowClasses] = useState(view === "classes");
  const [entries, setEntries] = useState<Entry[]>([]);

  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [code, setCode] = useState("");
  const [venue, setVenue] = useState("");
  const [lecturer, setLecturer] = useState("");
  const [startsAt, setStartsAt] = useState("09:00");
  const [endsAt, setEndsAt] = useState("10:00");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => new Date());

  const campus = campusNow(now);
  const selectedDate = picked ?? campus.date;
  const breaks=useBreaks(),holiday=breakAt(breaks,selectedDate);
  const day = dateAt(selectedDate).getUTCDay();
  const selectedDay = days[day]!;

  useEffect(() => {
    if (!activeScreen) return;
    setNow(new Date());
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(
        () => {
          setNow(new Date());
          schedule();
        },
        60020 - (Date.now() % 60000),
      );
    };
    schedule();
    return () => clearTimeout(timer);
  }, [activeScreen]);

  useFocusEffect(useCallback(() => {
    if (view === "classes") { setShowClasses(true); setPicked(null); }
  }, [view]));
  useFocusEffect(useCallback(() => {
    if (showClasses || view === "classes") return;
    const controller = new AbortController();
    void api<{period:{active:boolean}}>("/v1/exams", {timeoutMs:5000, signal:controller.signal})
      .then(exam => { if (!controller.signal.aborted) setExamActive(!!exam?.period?.active); })
      .catch(error => {
        if (!controller.signal.aborted)
          setExamActive(previous => error instanceof ApiError && [401,403,404].includes(error.status) ? false : previous ?? false);
      });
    return () => controller.abort();
  }, [showClasses,view,campus.date]));
  const load = useCallback(async () => {
    try {
      setError("");
      await refreshScreenRead<{ entries: Entry[] }>("/v1/student/timetable", (response) => {
        setEntries(
          (Array.isArray(response?.entries) ? response.entries : []).filter(
            (entry) =>
              Boolean(entry) &&
              typeof entry.id === "string" &&
              typeof entry.title === "string" &&
              typeof entry.starts_at === "string" &&
              typeof entry.ends_at === "string",
          ),
        );
        setLoading(false);
      }, () => setEntries([]));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Your timetable could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load, campus.date]),
  );

  const selection = useBulkSelection(
    entries.map((entry) => entry.id),
    async (ids) => {
      await api("/v1/student/timetable/bulk-delete", { method: "POST", body: JSON.stringify({ ids }) });
      if(user)await markTimetableChanged(cacheScopeForUser(user));
      await load();
      try {
        const response = await api<{ alarms: Alarm[] }>("/v1/learning/alarms", {cache: "no-store"});
        await syncAlarms(response.alarms);
      } catch {
        setError("Classes removed. Open Alarms to refresh reminders.");
      }
    },
    "classes",
  );
  const visible = useMemo(
    () =>
      entries
        .filter((entry) => selection.active || occursOn(entry, selectedDate))
        .sort((first, second) => first.starts_at.localeCompare(second.starts_at)),
    [selectedDate, entries, selection.active],
  );
  const { height } = useWindowDimensions();
  const compact = height - insets.top - insets.bottom < 330 + 105 * visible.length;
  const canSave = title.trim().length > 0 && !saving;

  async function add() {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      await api("/v1/student/timetable", {
        method: "POST",
        body: JSON.stringify({
          title,
          courseCode: code || undefined,
          venue: venue || undefined,
          lecturer: lecturer || undefined,
          dayOfWeek: day,
          startsAt,
          endsAt,
          reminderMinutes: 15,
          reminderEnabled: true,
        }),
      });
      if(user)await markTimetableChanged(cacheScopeForUser(user));
      setTitle("");
      setCode("");
      setVenue("");
      setLecturer("");
      setEditing(false);
      await load();
      try {
        await syncAlarms((await api<{ alarms: Alarm[] }>("/v1/learning/alarms")).alarms, true);
      } catch {
        /* Saving a class must not be undone by a device permission failure. */
      }
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "The activity could not be added.");
    } finally {
      setSaving(false);
    }
  }

  function toggleEditor() {
    setError("");
    setEditing((value) => !value);
  }

  function retry() {
    setLoading(true);
    void load();
  }

  function back() {
    if (selection.active) selection.cancel();
    else if (editing) toggleEditor();
    else if (router.canGoBack()) router.back();
    else router.replace("/");
  }
  function selectDate(key: string) {
    if (!selection.active && !saving) setPicked(key === campus.date ? null : key);
  }
  const actions = [
    {
      label: "Import timetable",
      icon: "cloud-upload-outline",
      run: () => router.push("/timetable-import"),
    },
    { label: "Academic calendar", icon: "calendar-outline", run: () => router.push("/academic-calendar") },
    { label: "Manage alarms", icon: "alarm-outline", run: () => router.push("/alarms") },
    { label: "Select classes", icon: "checkbox-outline", run: selection.open },
  ] as const;
  if (view !== "classes" && !showClasses && examActive === null)
    return <SafeAreaView style={{flex:1,backgroundColor:theme.canvas}}><ScreenSkeleton variant="timetable"/></SafeAreaView>;
  if (view !== "classes" && examActive && !showClasses)
    return <ExamTimetable onViewClasses={() => setShowClasses(true)} />;
  return (
    <SafeAreaView style={[styles.page, { backgroundColor: colors.calendar[0] }]} edges={["top"]}>
      {activeScreen&&<HolidayNotice ranges={breaks} date={campus.date} reduced={reduced}/>}
      {activeScreen && <StatusBar style={isDark ? "light" : "dark"} />}
      <View style={[styles.frame, { backgroundColor: colors.page }]}>
        {selection.active ? (
          <View style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
            <BulkHeader selection={selection} count={entries.length}
              description="Selected activities and their class reminders will be removed." />
          </View>
        ) : <View style={{opacity:holiday?0.64:1}}><WeekStrip value={selectedDate} today={campus.date} onBack={back} onChange={selectDate} /></View>}
        {holiday&&<Text style={{paddingVertical:9,textAlign:"center",fontFamily:theme.font.semibold,color:theme.textMuted}}>{holiday.title} · Classes paused</Text>}
        <View style={styles.agendaFrame}>
          <View style={[styles.inverseCorner, { backgroundColor: colors.paper }]} pointerEvents="none" />
          <ScrollView
            key={selectedDate}
            style={[styles.agenda, { backgroundColor: colors.page,opacity:holiday&&!editing&&!selection.active?0.58:1 }]}
            contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 18) + 20 }]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.dayHeading}>
              <Text style={styles.heading}>
                {selection.active
                  ? "All classes"
                  : selectedDate === campus.date
                    ? "Today"
                    : selectedDay + ", " + dateAt(selectedDate).getUTCDate()}
              </Text>
              {!selection.active && (
                <>
                  <Pressable
                    accessibilityLabel={editing ? "Close activity form" : "Add activity"}
                    accessibilityRole="button"
                    onPress={toggleEditor}
                    disabled={saving}
                    style={styles.action}
                  >
                    <Ionicons name={editing ? "close" : "add"} color={theme.accentText} size={24} />
                  </Pressable>
                  {!editing && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Timetable options"
                      onPress={() => setOptions(true)}
                      style={styles.action}
                    >
                      <Ionicons name="ellipsis-horizontal" size={21} color={theme.accentText} />
                    </Pressable>
                  )}
                </>
              )}
            </View>
            {editing && !selection.active ? (
              <View style={styles.editor}>
                <View style={styles.editorHeading}>
                  <View style={styles.editorIcon}>
                    <Ionicons name="calendar-outline" size={20} color={theme.deepBrand} />
                  </View>
                  <View style={styles.editorCopy}>
                    <Text style={styles.editorTitle}>New activity every {selectedDay}</Text>
                    <Text style={styles.editorHint}>15-minute reminder</Text>
                  </View>
                </View>
                <Field
                  autoCapitalize="words"
                  label="Course or activity title"
                  onChangeText={setTitle}
                  placeholder="Data Structures or study group"
                  value={title}
                />
                <View style={styles.double}>
                  <View style={styles.half}>
                    <Field
                      autoCapitalize="characters"
                      label="Course code (optional)"
                      onChangeText={setCode}
                      placeholder="CSC 211"
                      value={code}
                    />
                  </View>
                  <View style={styles.half}>
                    <Field
                      autoCapitalize="words"
                      label="Venue"
                      onChangeText={setVenue}
                      placeholder="LT 3"
                      value={venue}
                    />
                  </View>
                </View>
                <Field
                  autoCapitalize="words"
                  label="Lecturer (optional)"
                  onChangeText={setLecturer}
                  placeholder="Dr Ehiaguina"
                  value={lecturer}
                />
                <View style={styles.double}>
                  <View style={styles.half}>
                    <Field
                      keyboardType="numbers-and-punctuation"
                      label="Starts"
                      onChangeText={setStartsAt}
                      placeholder="09:00"
                      value={startsAt}
                    />
                  </View>
                  <View style={styles.half}>
                    <Field
                      keyboardType="numbers-and-punctuation"
                      label="Ends"
                      onChangeText={setEndsAt}
                      placeholder="10:00"
                      value={endsAt}
                    />
                  </View>
                </View>
                {error ? (
                  <Text accessibilityRole="alert" style={styles.formError}>
                    {error}
                  </Text>
                ) : null}
                <Pressable
                  accessibilityLabel={saving ? "Saving activity" : "Save activity"}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !canSave, busy: saving }}
                  disabled={!canSave}
                  onPress={() => void add()}
                  style={({ pressed }) => [
                    styles.save,
                    !canSave && styles.disabled,
                    pressed && canSave && styles.pressed,
                  ]}
                >
                  {saving ? (
                    <Text style={styles.saveText}>Saving…</Text>
                  ) : (
                    <Text style={[styles.saveText, !canSave && styles.disabledText]}>Save activity</Text>
                  )}
                </Pressable>
              </View>
            ) : null}

            {!editing && error ? <ErrorNotice message={error} onRetry={retry} /> : null}
            {loading ? (
              <View
                accessibilityRole="progressbar"
                accessibilityLabel="Loading timetable"
                style={styles.loading}
              >
                <ScreenSkeleton variant="timetable" compact />
              </View>
            ) : null}
            {!loading && !error && visible.length === 0 && !editing && (
              <View style={styles.noClass}>
                <Ionicons name="calendar-clear-outline" color={theme.brand} size={33} />
                <Text style={styles.noClassTitle}>No classes for {selectedDay}</Text>
                {!entries.length && <Pressable
                  accessibilityRole="button"
                  onPress={() => router.push("/timetable-import")}
                  style={styles.import}
                >
                  <Text style={styles.importText}>Import timetable</Text>
                </Pressable>}
              </View>
            )}
            {!loading &&
              visible.map((entry, index) => {
                const phase = selection.active||holiday ? "upcoming" : classPhase(entry, selectedDate, campus);
                const live = phase === "live";
                const past = phase === "past";
                const ink = past ? colors.past : theme.text;
                const detail = past ? colors.past : theme.textMuted;
                const code = entry.course_code?.trim();
                const title = entry.title.trim() || code || "Activity";
                const extra = code && !title.toLowerCase().includes(code.toLowerCase()) ? code : "";
                const info = [
                  selection.active ? entry.occurs_on || days[entry.day_of_week] : null,
                  extra,
                  entry.venue?.trim(),
                  entry.lecturer?.trim(),
                ]
                  .filter(Boolean)
                  .join(" · ");
                const time = entry.starts_at.slice(0, 5) + " – " + entry.ends_at.slice(0, 5);
                return (
                  <SlideIn key={entry.id} from={-14} delay={Math.min(index, 5) * 45} reduced={reduced}>
                    <View style={[styles.line, compact && styles.compactLine]}>
                      {selection.active ? (
                        <SelectionCheckbox selection={selection} id={entry.id} />
                      ) : (
                        <View style={styles.gutter}>
                          {live ? (
                            <View style={styles.liveLine} />
                          ) : (
                            <View
                              style={[
                                styles.node,
                                compact && { marginTop: 14 },
                                { borderColor: past ? ink : theme.brand },
                              ]}
                            />
                          )}
                        </View>
                      )}
                      <Pressable
                        onPress={() =>
                          selection.active
                            ? selection.toggle(entry.id)
                            : router.push({ pathname: "/timetable-edit", params: { id: entry.id } })
                        }
                        disabled={selection.busy || saving}
                        delayLongPress={360}
                        onLongPress={() => selection.start(entry.id)}
                        accessibilityHint={selection.active ? "Toggle selection" : "Tap to edit. Hold to select."}
                        accessibilityRole={selection.active ? "checkbox" : "button"}
                        accessibilityState={selection.active ? {checked: selection.checked.has(entry.id)} : {}}
                        accessibilityLabel={[
                          title,
                          info,
                          time,
                          live ? "In progress" : past ? "Completed" : "",
                          selection.active ? "Select" : "Edit",
                        ]
                          .filter(Boolean)
                          .join(", ")}
                        style={({ pressed }) => [
                          styles.row,
                          compact && !live && styles.compactRow,
                          live && [styles.liveRow, { backgroundColor: colors.current }],
                          selection.checked.has(entry.id) && {backgroundColor: colors.current, borderRadius: 14},
                          pressed && styles.pressed,
                        ]}
                      >
                        {live && <Text style={styles.liveCaption}>In progress</Text>}
                        <View style={styles.titleLine}>
                          <Text style={[styles.classTitle, { color: ink }]}>
                            {title}
                          </Text>
                          <Text style={[styles.time, { color: past ? ink : theme.accentText }]}>{time}</Text>
                        </View>
                        <View style={compact && !live ? styles.detailLine : undefined}>
                          {info ? <Text style={[styles.info, { color: detail }]}>{info}</Text> : null}
                          <View style={styles.reminder}>
                            <Ionicons
                              name={
                                entry.reminder_enabled ? "notifications-outline" : "notifications-off-outline"
                              }
                              size={13}
                              color={detail}
                            />
                            <Text style={[styles.reminderLabel, { color: detail }]}>
                              {entry.reminder_enabled
                                ? entry.reminder_minutes
                                  ? entry.reminder_minutes + " min before"
                                  : "At start"
                                : "Reminder off"}
                            </Text>
                          </View>
                        </View>
                      </Pressable>
                    </View>
                  </SlideIn>
                );
              })}
          </ScrollView>
        </View>
      </View>
      <Modal
        transparent
        visible={options}
        animationType={reduced ? "none" : "fade"}
        onRequestClose={() => setOptions(false)}
      >
        <View style={styles.sheetFrame}>
          <Pressable
            accessibilityLabel="Dismiss options"
            accessibilityRole="button"
            onPress={() => setOptions(false)}
            style={StyleSheet.absoluteFill}
          />
          <View
            accessibilityViewIsModal
            style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}
          >
            {actions.map(({ label, icon, run }) => (
              <Pressable
                key={label}
                accessibilityRole="button"
                onPress={() => {
                  setOptions(false);
                  run();
                }}
                style={styles.option}
              >
                <Ionicons name={icon} size={21} color={theme.text} />
                <Text style={styles.optionText}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function Field({ label, ...props }: TextInputProps & { label: string }) {
  const { theme, styles } = useThemeStyles(createStyles);

  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        onBlur={() => setFocused(false)}
        onFocus={() => setFocused(true)}
        placeholderTextColor={theme.textMuted}
        style={[styles.field, focused && styles.fieldFocused]}
        {...props}
      />
    </View>
  );
}

function ErrorNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
  const { theme, styles } = useThemeStyles(createStyles);

  return (
    <View accessibilityRole="alert" style={styles.errorNotice}>
      <Ionicons name="cloud-offline-outline" size={22} color={theme.deepBrand} />
      <View style={styles.errorCopy}>
        <Text style={styles.errorTitle}>Timetable unavailable</Text>
        <Text style={styles.errorText}>{message}</Text>
      </View>
      <Pressable
        accessibilityLabel="Retry timetable"
        accessibilityRole="button"
        onPress={onRetry}
        style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
      >
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    page: { flex: 1 },
    frame: { flex: 1, width: "100%", maxWidth: 640, alignSelf: "center" },
    agendaFrame: { flex: 1 },
    inverseCorner: {
      position: "absolute",
      width: 54,
      height: 54,
      left: 0,
      top: 0,
    },
    agenda: { flex: 1, borderTopLeftRadius: 44 },
    content: { paddingHorizontal: 21, paddingTop: 17 },
    dayHeading: { flexDirection: "row", alignItems: "center", marginBottom: 12, paddingLeft: 26 },
    heading: {
      fontSize: 23,
      fontFamily: theme.font.displayStrong,
      letterSpacing: -0.45,
      color: theme.text,
      flex: 1,
    },
    action: { width: 44, height: 44, justifyContent: "center", alignItems: "center" },
    loading: { paddingVertical: 8 },
    noClass: { alignItems: "center", gap: 14, paddingVertical: 53 },
    noClassTitle: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 16 },
    import: {
      backgroundColor: theme.deepBrand,
      paddingVertical: 14,
      paddingHorizontal: 22,
      borderRadius: 16,
    },
    importText: { color: "#FFF", fontFamily: theme.font.semibold, fontSize: 14 },
    line: { flexDirection: "row", alignItems: "stretch", marginBottom: 15 },
    compactLine: { marginBottom: 9 },
    compactRow: { paddingVertical: 8, minHeight: 58 },
    detailLine: { flexDirection: "row", alignItems: "center", columnGap: 13, flexWrap: "wrap" },
    gutter: { width: 27, alignItems: "flex-start" },
    node: { marginTop: 18, marginLeft: 3, width: 10, height: 10, borderRadius: 5, borderWidth: 2.5 },
    liveLine: {
      flex: 1,
      width: 8,
      borderRadius: 5,
      marginLeft: 4,
      backgroundColor: theme.brand,
      marginVertical: 2,
    },
    row: { flex: 1, paddingVertical: 12, minHeight: 64 },
    liveRow: {
      borderRadius: 21,
      borderTopRightRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 16,
    },
    liveCaption: { color: theme.accentText, fontSize: 12, fontFamily: theme.font.bold, marginBottom: 6 },
    titleLine: {
      flexDirection: "row",
      alignItems: "baseline",
      gap: 8,
      flexWrap: "wrap",
      justifyContent: "space-between",
    },
    classTitle: {
      fontSize: 17,
      fontFamily: theme.font.bold,
      letterSpacing: -0.4,
      flexGrow: 1,
      flexShrink: 1,
      minWidth: 100,
      lineHeight: 22,
    },
    time: { fontSize: 12, fontFamily: theme.font.semibold, fontVariant: ["tabular-nums"] },
    info: { fontSize: 14, lineHeight: 20, fontFamily: theme.font.body, marginTop: 4 },
    reminder: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 6 },
    reminderLabel: { fontSize: 12, fontFamily: theme.font.medium },
    sheetFrame: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.42)" },
    sheet: {
      backgroundColor: theme.surfaceRaised,
      borderTopLeftRadius: 26,
      borderTopRightRadius: 26,
      paddingTop: 14,
      paddingHorizontal: 24,
    },
    option: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 54 },
    optionText: { fontFamily: theme.font.medium, fontSize: 16, color: theme.text },
    pressed: { opacity: 0.75 },
    editor: {
      backgroundColor: theme.surfaceRaised,
      borderColor: theme.border,
      borderRadius: 20,
      borderWidth: 1,
      marginBottom: 24,
      padding: 18,
    },
    editorHeading: {
      alignItems: "center",
      flexDirection: "row",
      gap: 11,
      marginBottom: 18,
    },
    editorIcon: {
      alignItems: "center",
      backgroundColor: theme.surfaceTint,
      borderRadius: 12,
      height: 42,
      justifyContent: "center",
      width: 42,
    },
    editorCopy: { flex: 1 },
    editorTitle: {
      color: theme.text,
      fontFamily: theme.font.display,
      fontSize: 19,
      lineHeight: 24,
    },
    editorHint: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 12.5,
      lineHeight: 18,
      marginTop: 2,
    },
    fieldWrap: { marginBottom: 14 },
    label: {
      color: theme.textMuted,
      fontFamily: theme.font.medium,
      fontSize: 13,
      marginBottom: 7,
    },
    field: {
      backgroundColor: theme.canvas,
      borderColor: "rgba(41,35,31,0.18)",
      borderRadius: 15,
      borderWidth: 1.5,
      color: theme.text,
      fontFamily: theme.font.body,
      fontSize: 15,
      minHeight: 52,
      paddingHorizontal: 15,
    },
    fieldFocused: {
      borderColor: theme.brand,
      shadowColor: theme.brand,
      shadowOffset: { height: 0, width: 0 },
      shadowOpacity: 0.14,
      shadowRadius: 4,
    },
    double: { flexDirection: "row", gap: 10 },
    half: { flex: 1 },
    formError: {
      color: theme.deepBrand,
      fontFamily: theme.font.medium,
      fontSize: 13,
      lineHeight: 19,
      marginBottom: 10,
    },
    save: {
      alignItems: "center",
      backgroundColor: theme.deepBrand,
      borderRadius: 16,
      height: 52,
      justifyContent: "center",
      marginTop: 2,
    },
    saveText: {
      color: "#FFFFFF",
      fontFamily: theme.font.semibold,
      fontSize: 15.5,
    },
    disabled: { backgroundColor: "rgba(41,35,31,0.08)" },
    disabledText: { color: theme.textMuted },
    errorNotice: {
      alignItems: "center",
      backgroundColor: "rgba(168,70,46,0.07)",
      borderColor: "rgba(168,70,46,0.24)",
      borderRadius: 16,
      borderWidth: 1,
      flexDirection: "row",
      gap: 10,
      marginBottom: 20,
      padding: 14,
    },
    errorCopy: { flex: 1 },
    errorTitle: {
      color: theme.deepBrand,
      fontFamily: theme.font.semibold,
      fontSize: 14,
    },
    errorText: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 12.5,
      lineHeight: 18,
      marginTop: 2,
    },
    retry: {
      alignItems: "center",
      borderColor: "rgba(168,70,46,0.32)",
      borderRadius: 11,
      borderWidth: 1,
      height: 44,
      justifyContent: "center",
      paddingHorizontal: 12,
    },
    retryText: {
      color: theme.deepBrand,
      fontFamily: theme.font.semibold,
      fontSize: 13,
    },
  });
