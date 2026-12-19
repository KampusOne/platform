import { useCallback, useState } from "react";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Pressable, Text, View } from "react-native";
import { ToolPage, ToolButton } from "@/src/components/toolkit";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { api } from "@/src/lib/api";
import { syncAlarms, type Alarm } from "@/src/lib/alarms";
import { useAppearance } from "@/src/lib/appearance";
import { formatExamDate } from "@/src/lib/exam-period";
import { replaceClasses } from "@/src/lib/alarm-refresh";
import { useAuth } from "@/src/auth/auth-context";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { useRef } from "react";
type Row = { id: string; title: string; detail: string; available: boolean };
type ClassEntry = {
  id: string;
  title: string;
  course_code: string | null;
  day_of_week: number;
  starts_at: string;
};
type ExamEntry = {
  id: string;
  title: string;
  course_code: string;
  date: string;
  starts_at: string;
  alarms_disabled: boolean;
  is_personal: boolean;
  assessment_kind?: string;
};
const sourceLabels = { timetable: "Class timetable", exam: "Exam timetable" } as const;
export default function AlarmImport() {
  const { source: query } = useLocalSearchParams<{ source?: string }>(),
    source = query === "exam" ? "exam" : "timetable";
  const { theme } = useAppearance(),
    { user } = useAuth(),
    saving = useRef(false);
  const [rows, setRows] = useState<Row[]>([]),
    [selected, setSelected] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  const load = useCallback(async () => {
    setReady(false);
    setError("");
    setMessage("");
    setRows([]);
    setSelected([]);
    try {
      let next: Row[];
      if (source === "timetable") {
        const d = await api<{ entries: ClassEntry[] }>("/v1/student/timetable", { cache: "no-store" });
        next = d.entries.map((e) => ({
          id: e.id,
          title: e.course_code ? e.course_code + " · " + e.title : e.title,
          detail:
            ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][e.day_of_week] +
            " · " +
            e.starts_at.slice(0, 5),
          available: true,
        }));
      } else {
        const d = await api<{ exams: ExamEntry[] }>("/v1/exams", { cache: "no-store" });
        next = d.exams
          .filter((e) => !e.is_personal)
          .map((e) => ({
            id: e.id,
            title: e.course_code ? e.course_code + " · " + e.title : e.title,
            detail:
              formatExamDate(e.date) +
              " · " +
              e.starts_at +
              (e.assessment_kind === "TEST" ? " · Class test" : "") +
              (e.alarms_disabled ? " · Awareness confirmed" : ""),
            available:
              !e.alarms_disabled && Date.parse(e.date + "T" + e.starts_at + ":00+01:00") > Date.now(),
          }));
      }
      if (source === "exam") next = next.filter((e) => e.available);
      setRows(next);
      setSelected(
        next
          .filter((e) => e.available)
          .slice(0, 100)
          .map((e) => e.id),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "This schedule could not load.");
    } finally {
      setReady(true);
    }
  }, [source]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  async function save() {
    if (saving.current || !user || !selected.length) return;
    saving.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      let enabled: boolean, imported: number;
      if (source === "timetable") {
        ({ enabled, imported } = await replaceClasses(cacheScopeForUser(user), selected));
      } else {
        const result = await api<{ imported: number }>("/v1/exams/import-alarms", {
          method: "POST",
          body: JSON.stringify({ entryIds: selected }),
        });
        const { alarms } = await api<{ alarms: Alarm[] }>("/v1/learning/alarms", { cache: "no-store" });
        if (
          !Array.isArray(alarms) ||
          !Number.isSafeInteger(result?.imported) ||
          result.imported !== selected.length
        )
          throw Error("Refresh your exam schedule to check which alarms were saved.");
        enabled = await syncAlarms(alarms, true);
        imported = result.imported;
      }
      setMessage(
        (source === "exam"
          ? "Exam alarms updated."
          : imported + (imported === 1 ? " class alarm saved." : " class alarms saved.")) +
          (enabled ? "" : " Allow alarm and notification permissions to hear them."),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed. Review your selection and retry.");
    } finally {
      setBusy(false);
      saving.current = false;
    }
  }
  const available = rows.filter((r) => r.available).slice(0, 100),
    all = available.length > 0 && available.every((e) => selected.includes(e.id));
  return (
    <ToolPage title={"Import " + sourceLabels[source].toLowerCase()}>
      <Text style={{ fontFamily: theme.font.body, color: theme.textMuted, lineHeight: 22 }}>
        {source === "timetable"
          ? "This selection replaces your class alarms. Personal and exam alarms stay as they are."
          : "Refresh reminders for the first paper of each exam day. Personal alarms stay as they are."}
      </Text>
      {!ready ? (
        <ScreenSkeleton compact variant="list" />
      ) : error ? (
        <ToolButton label="Try again" onPress={() => void load()} />
      ) : !rows.length ? (
        <View style={{ paddingVertical: 26, gap: 16 }}>
          <Ionicons name="calendar-outline" color={theme.deepBrand} size={36} />
          <Text style={{ fontFamily: theme.font.semibold, color: theme.text }}>
            No upcoming entries to import.
          </Text>
          <ToolButton
            label={"Open " + sourceLabels[source].toLowerCase()}
            onPress={() => router.push(source === "timetable" ? "/timetable" : "/exam-timetable")}
          />
        </View>
      ) : (
        <>
          <View
            style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}
          >
            <Text style={{ fontFamily: theme.font.semibold, color: theme.text }}>
              {selected.length} selected
            </Text>
            {source === "timetable" ? (
              <ToolButton
                secondary
                disabled={busy || !available.length}
                label={all ? "Deselect all" : "Select upcoming"}
                onPress={() => {
                  setMessage("");
                  setSelected(all ? [] : available.map((e) => e.id));
                }}
              />
            ) : null}
          </View>
          {rows.map((e) => (
            <Pressable
              key={e.id}
              accessibilityRole={source === "exam" ? "text" : "checkbox"}
              accessibilityState={{
                checked: selected.includes(e.id),
                disabled: busy || !e.available || source === "exam",
              }}
              disabled={busy || !e.available || source === "exam"}
              onPress={() =>
                setSelected((v) =>
                  v.includes(e.id) ? v.filter((id) => id !== e.id) : v.length < 100 ? [...v, e.id] : v,
                )
              }
              onPressIn={() => setMessage("")}
              style={{
                minHeight: 72,
                padding: 15,
                borderWidth: 1,
                borderColor: selected.includes(e.id) ? theme.brand : theme.border,
                borderRadius: 14,
                backgroundColor: theme.surface,
                flexDirection: "row",
                gap: 13,
                alignItems: "center",
                opacity: e.available ? 1 : 0.55,
              }}
            >
              <Ionicons
                name={
                  source === "exam"
                    ? "school-outline"
                    : selected.includes(e.id)
                      ? "checkbox"
                      : "square-outline"
                }
                color={selected.includes(e.id) ? theme.brand : theme.textMuted}
                size={22}
              />
              <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.semibold }}>{e.title}</Text>
                <Text style={{ color: theme.textMuted, fontFamily: theme.font.body, fontSize: 12 }}>
                  {e.detail}
                </Text>
              </View>
            </Pressable>
          ))}
          <Text
            style={{
              fontFamily: theme.font.body,
              color: theme.textMuted,
              lineHeight: 21,
              paddingVertical: 10,
            }}
          >
            {source === "timetable"
              ? "Classes ring 15 minutes before they start."
              : "Reminders ring 2 hours, 1 hour, 30 minutes and 15 minutes before the first paper."}
          </Text>
          {!message ? (
            <ToolButton
              disabled={busy || !selected.length}
              label={busy ? "Importing…" : source === "exam" ? "Update exam alarms" : "Replace class alarms"}
              onPress={() => void save()}
            />
          ) : null}
        </>
      )}
      {message ? (
        <View style={{ gap: 12 }}>
          <Text
            accessibilityLiveRegion="polite"
            style={{ fontFamily: theme.font.body, color: theme.success, lineHeight: 22 }}
          >
            {message}
          </Text>
          <ToolButton
            secondary
            label="View my alarms"
            onPress={() => (router.canGoBack() ? router.back() : router.replace("/alarms"))}
          />
        </View>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" style={{ fontFamily: theme.font.body, color: theme.error }}>
          {error}
        </Text>
      ) : null}
    </ToolPage>
  );
}
