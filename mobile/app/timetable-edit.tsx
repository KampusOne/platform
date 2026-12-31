import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { useAuth } from "@/src/auth/auth-context";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { ToolPage, ToolButton } from "@/src/components/toolkit";
import { useToast } from "@/src/components/toast";
import { days, timetablePalette } from "@/src/components/week-strip";
import { markTimetableChanged } from "@/src/lib/alarm-refresh";
import { syncAlarms, type Alarm } from "@/src/lib/alarms";
import { api } from "@/src/lib/api";
import { type Theme, useThemeStyles } from "@/src/lib/appearance";
import { selectionAsync } from "@/src/lib/haptics";
import { cacheScopeForUser } from "@/src/lib/request-policy";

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
  reminder_enabled: boolean;
};
function clockInput(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 4);
  return digits.length > 2 ? digits.slice(0, 2) + ":" + digits.slice(2) : digits;
}

export default function EditTimetable() {
  const { user } = useAuth();
  const { id } = useLocalSearchParams<{ id: string }>();
  const toast = useToast();
  const { styles: s, theme, isDark } = useThemeStyles(makeStyles);
  const [entry, setEntry] = useState<Entry | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let here = true;
    setEntry(null);
    setError("");
    void api<{ entries: Entry[] }>("/v1/student/timetable", { cache: "no-store" })
      .then((r) => {
        if (!here) return;
        const found = r.entries.find((e) => e.id === id);
        if (!found) setError("This activity is no longer in your timetable.");
        else
          setEntry({ ...found, starts_at: found.starts_at.slice(0, 5), ends_at: found.ends_at.slice(0, 5) });
      })
      .catch((e) => {
        if (here) setError(e instanceof Error ? e.message : "Could not open this activity.");
      });
    return () => {
      here = false;
    };
  }, [id, retry]);

  function update(changes: Partial<Entry>) {
    setError("");
    setEntry((current) => (current ? { ...current, ...changes } : null));
  }
  async function save() {
    if (!entry || busy) return;
    if (!entry.title.trim()) return setError("Enter an activity title.");
    const valid = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!valid.test(entry.starts_at) || !valid.test(entry.ends_at))
      return setError("Use four digits for each time, for example 08:30.");
    if (entry.ends_at <= entry.starts_at) return setError("The end time must be after the start.");
    setBusy(true);
    try {
      await api("/v1/learning/timetable/" + id, {
        method: "PUT",
        body: JSON.stringify({
          title: entry.title.trim(),
          courseCode: entry.course_code ?? "",
          venue: entry.venue ?? "",
          lecturer: entry.lecturer ?? "",
          dayOfWeek: entry.day_of_week,
          startsAt: entry.starts_at,
          endsAt: entry.ends_at,
          reminderMinutes: 15,
          reminderEnabled: entry.reminder_enabled,
        }),
      });
      if (user) await markTimetableChanged(cacheScopeForUser(user));
      try {
        await syncAlarms(
          (await api<{ alarms: Alarm[] }>("/v1/learning/alarms", { cache: "no-store" })).alarms,
          entry.reminder_enabled,
        );
        toast("Activity updated", "success");
      } catch {
        toast("Activity updated. Open Alarms to refresh reminders.");
      }
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save activity");
    } finally {
      setBusy(false);
    }
  }
  function field(
    key: "title" | "course_code" | "venue" | "lecturer" | "starts_at" | "ends_at",
    label: string,
    placeholder: string,
    max: number,
  ) {
    const time = key === "starts_at" || key === "ends_at";
    return (
      <View style={s.field}>
        <Text style={s.caption}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          editable={!busy}
          selectionColor={theme.brand}
          value={entry?.[key] ?? ""}
          placeholder={placeholder}
          placeholderTextColor={theme.textMuted}
          onChangeText={(v) => update({ [key]: time ? clockInput(v) : v })}
          style={[s.input, time && s.time]}
          keyboardType={time ? "number-pad" : "default"}
          autoCapitalize={key === "course_code" ? "characters" : "words"}
          maxLength={max}
          selectTextOnFocus={time}
        />
      </View>
    );
  }
  return (
    <ToolPage
      title="Edit activity"
      footer={
        entry && (
          <>
            {!!error && (
              <Text accessibilityRole="alert" style={s.error}>
                {error}
              </Text>
            )}
            <ToolButton
              label={busy ? "Saving…" : "Save activity"}
              disabled={busy}
              onPress={() => void save()}
            />
          </>
        )
      }
    >
      {!entry ? (
        error ? (
          <>
            <Text accessibilityRole="alert" style={s.error}>
              {error}
            </Text>
            <ToolButton label="Retry" onPress={() => setRetry((v) => v + 1)} />
          </>
        ) : (
          <ScreenSkeleton variant="timetable" />
        )
      ) : (
        <View style={s.body}>
          {field("title", "Course or activity", "Activity title", 160)}
          <LinearGradient
            colors={(isDark ? timetablePalette.dark : timetablePalette.light).calendar}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={s.schedule}
          >
            <View style={s.row}>
              <Ionicons name="calendar-outline" size={19} color={theme.accentText} />
              <Text style={s.title}>
                {entry.occurs_on
                  ? days[entry.day_of_week] + " · " + entry.occurs_on
                  : "Every " + days[entry.day_of_week]}
              </Text>
            </View>
            {!entry.occurs_on && (
              <View style={s.days} accessibilityRole="radiogroup">
                {[1, 2, 3, 4, 5, 6, 0].map((day) => {
                  const selected = entry.day_of_week === day;
                  return (
                    <Pressable
                      key={day}
                      accessible
                      accessibilityRole="radio"
                      disabled={busy}
                      accessibilityState={{ checked: selected }}
                      accessibilityLabel={days[day]!}
                      onPress={() => {
                        void selectionAsync();
                        update({ day_of_week: day });
                      }}
                      style={({ pressed }) => [s.day, selected && s.active, pressed && { opacity: 0.74 }]}
                    >
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        style={[s.caption, selected && { color: "white" }]}
                      >
                        {days[day]!.slice(0, 3)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <View style={s.row}>
              {field("starts_at", "Starts", "09:00", 5)}
              <Ionicons name="arrow-forward" color={theme.accentText} size={18} style={{ marginTop: 20 }} />
              {field("ends_at", "Ends", "10:00", 5)}
            </View>
          </LinearGradient>
          <View style={s.row}>
            {field("course_code", "Course code", "Optional", 24)}
            {field("venue", "Venue", "Optional", 160)}
          </View>
          {field("lecturer", "Lecturer", "Optional", 120)}
          <View style={s.row}>
            <Ionicons
              name={entry.reminder_enabled ? "notifications-outline" : "notifications-off-outline"}
              size={21}
              color={theme.accentText}
            />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={s.title}>15 minutes before</Text>
              <Text style={s.hint}>First class rings. Later classes vibrate.</Text>
            </View>
            <Switch
              disabled={busy}
              accessibilityLabel="Remind me 15 minutes before class"
              value={entry.reminder_enabled}
              onValueChange={(value) => update({ reminder_enabled: value })}
              trackColor={{ true: theme.brand }}
            />
          </View>
        </View>
      )}
    </ToolPage>
  );
}
const makeStyles = (theme: Theme) =>
  StyleSheet.create({
    body: { gap: 16 },
    row: { flexDirection: "row", gap: 10, alignItems: "center" },
    field: { flexGrow: 1, flexShrink: 1, minWidth: 0, width: "100%", gap: 5 },
    caption: { fontFamily: theme.font.semibold, fontSize: 12, color: theme.textMuted },
    title: { fontFamily: theme.font.display, fontSize: 17, color: theme.text, flexShrink: 1 },
    hint: { fontFamily: theme.font.body, fontSize: 12, lineHeight: 17, color: theme.textMuted },
    input: {
      borderRadius: 14,
      borderColor: theme.border,
      borderWidth: 1,
      backgroundColor: theme.surface,
      paddingHorizontal: 13,
      paddingVertical: 10,
      minHeight: 47,
      color: theme.text,
      fontFamily: theme.font.medium,
      fontSize: 15,
    },
    time: {
      fontFamily: theme.font.displayStrong,
      fontSize: 23,
      textAlign: "center",
      fontVariant: ["tabular-nums"],
    },
    schedule: { padding: 13, gap: 13, borderRadius: 22, borderWidth: 1, borderColor: theme.border },
    days: { flexDirection: "row", gap: 2 },
    day: { flex: 1, minHeight: 43, justifyContent: "center", alignItems: "center", borderRadius: 14 },
    active: { backgroundColor: theme.deepBrand },
    error: { fontFamily: theme.font.medium, fontSize: 14, color: theme.error, paddingVertical: 6 },
  });
