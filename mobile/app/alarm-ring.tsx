import { LinearGradient } from "expo-linear-gradient";
import { SlideIn } from "@/src/components/slide-in";
import { useReducedMotionPreference } from "@/src/components/product-ui";
import * as Notifications from "expo-notifications";
import { router, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ScrollView, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { snoozeNotification } from "@/src/lib/alarms";
import { getRingingAlarm, nativeAlarms, type RingingAlarm } from "@/src/lib/native-alarms";
import { snoozeWebAlarm, stopWebRinging } from "@/src/lib/web-alarms";
import { alarmFollowupKind } from "@/src/lib/alarm-followup";

import { useToast } from "@/src/components/toast";

const PEACH = "#F6BA91";
function Clock({ now, size }: { now: number; size: number }) {
  const date = new Date(now + 3600000);
  const hour = date.getUTCHours(),
    minute = date.getUTCMinutes();
  const hh = String(hour).padStart(2, "0"),
    mm = String(minute).padStart(2, "0");
  const digits = { fontSize: size * 0.59, lineHeight: size * 0.61 };
  return (
    <View accessible accessibilityLabel={hh + ":" + mm} style={styles.clock}>
      <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
        {Array.from({ length: 60 }, (_, i) => (
          <View
            key={i}
            style={{ height: size, position: "absolute", transform: [{ rotate: i * 6 + "deg" }] }}
          >
            <View
              style={{
                width: i % 5 === 0 ? 3 : 1.5,
                height: i % 5 === 0 ? 10 : 4,
                borderRadius: 2,
                backgroundColor: PEACH,
                opacity: i % 15 === 0 ? 1 : i % 5 === 0 ? 0.68 : 0.33,
              }}
            />
          </View>
        ))}
        {[(hour % 12) * 30 + minute / 2, minute * 6].map((angle, i) => (
          <View
            key={i}
            style={{
              position: "absolute",
              height: size * (i ? 0.72 : 0.5),
              transform: [{ rotate: angle + "deg" }],
            }}
          >
            <View
              style={{
                height: "50%",
                width: i ? 4 : 5,
                borderRadius: 3,
                backgroundColor: i ? PEACH : "#FFF6EF",
              }}
            />
          </View>
        ))}
        <View style={{ backgroundColor: PEACH, width: 12, height: 12, borderRadius: 6 }} />
      </View>
      <View>
        <Text style={[styles.digits, digits]}>{hh}</Text>
        <Text style={[styles.digits, digits, { color: "#CE8D70" }]}>{mm}</Text>
      </View>
    </View>
  );
}
export default function AlarmRing() {
  const params = useLocalSearchParams<{
    alarmId?: string;
    alarmTime?: string;
    label?: string;
    snooze?: string;
    notificationId?: string;
    courseCode?: string;
    classTitle?: string;
    classStartsAt?: string;
    classEndsAt?: string;
    venue?: string;
    lecturer?: string;
    leadMinutes?: string;
    examId?: string;
    timetableEntryId?: string;
  }>();
  const toast = useToast();
  const { height, width } = useWindowDimensions();
  const compact = height < 720;
  const [alarm, setAlarm] = useState<RingingAlarm | null>(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(!nativeAlarms);
  const reduced = useReducedMotionPreference();
  const snoozeMinutes = Math.max(1, Math.min(30, alarm?.snooze_minutes || Number(params.snooze) || 5));
  useEffect(() => {
    let active = true;
    async function refresh() {
      setNow(Date.now());
      if (nativeAlarms) {
        try {
          const ringing = await getRingingAlarm();
          if (active) {
            const match = ringing?.id === params.alarmId ? ringing : null;
            setAlarm((previous) =>
              previous?.id === match?.id && previous?.firedAt === match?.firedAt ? previous : match,
            );
            setLoaded(true);
          }
        } catch {
          if (active) setLoaded(true);
        }
      }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [params.alarmId]);

  const ringing = nativeAlarms ? Boolean(alarm && alarm.endsAt > now) : true;
  const followup = alarmFollowupKind({
    timetableEntryId: alarm?.timetable_entry_id ?? params.timetableEntryId,
    examId: alarm?.exam_id ?? params.examId,
    classStartsAt: alarm?.class_starts_at ?? params.classStartsAt,
    courseCode: alarm?.course_code ?? params.courseCode,
  });
  const isClass = followup === "CLASS";
  const label = alarm?.label ?? params.label ?? "Alarm";
  const courseCode = alarm?.course_code ?? params.courseCode ?? "";
  const classTitle = alarm?.course_title ?? params.classTitle ?? "";
  const leadMinutes = alarm?.reminder_minutes ?? (Number(params.leadMinutes) || 15);
  const courseDisplay = isClass ? courseCode || classTitle || label : label;
  const close = () => router.replace("/(tabs)");
  useEffect(()=>{if(loaded&&!ringing&&!busy)router.replace("/(tabs)")},[loaded,ringing,busy]);
  if(loaded&&!ringing)return null;
  async function finish(snooze: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      if (nativeAlarms && alarm) {
        if (snooze) await nativeAlarms.snoozeFor(alarm.id, snoozeMinutes);
        else await nativeAlarms.dismiss(alarm.id);
      } else if (Platform.OS === "web") {
        if (snooze) snoozeWebAlarm(params.alarmId ?? "");
        else stopWebRinging();
      } else if (snooze) {
        await snoozeNotification({
          title: isClass ? courseDisplay : label,
          body: isClass ? "Class in " + leadMinutes + " minutes" : "Your reminder",
          sound: "default",
          data: {
            alarmId: params.alarmId,
            alarmTime: alarm?.time ?? params.alarmTime,
            snoozeMinutes,
            examId: params.examId ?? alarm?.exam_id,
          },
        });
      }
      if (params.notificationId && Platform.OS !== "web")
        await Notifications.dismissNotificationAsync(params.notificationId);
      router.replace("/(tabs)");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not update alarm", "error");
    } finally {
      setBusy(false);
    }
  }

  const heading = !loaded ? "Opening alarm…" : courseDisplay;
  return (
    <LinearGradient
      colors={["#603023", "#2C1C18", "#191312", "#211713"]}
      start={{ x: 1, y: 0 }}
      end={{ x: 0, y: 1 }}
      style={{ flex: 1 }}
    >
      <SafeAreaView edges={["top", "bottom"]} style={styles.page}>
        <StatusBar style="light" />
        <ScrollView contentContainerStyle={styles.hero} showsVerticalScrollIndicator={false}>
          <Text style={[styles.title, compact && { fontSize: 34 }]}>{heading}</Text>
          {loaded && ringing && (
            <SlideIn from={-12} reduced={reduced}>
              <Text style={styles.caption}>
                {isClass || followup === "EXAM" ? "Coming up next" : "One step ahead"}
              </Text>
            </SlideIn>
          )}
          <View style={{ height: compact ? 30 : 60 }} />
          <Clock now={now} size={Math.min(width * 0.38, compact ? 114 : 146)} />
        </ScrollView>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            disabled={busy || !loaded}
            onPress={() => (ringing ? void finish(false) : close())}
            style={({ pressed }) => [styles.action, (pressed || busy || !loaded) && styles.dim]}
          >
            <Text style={styles.label}>{isClass || !ringing ? "Got it" : "Dismiss"}</Text>
          </Pressable>
          {loaded && ringing && !isClass && (
            <Pressable
              accessibilityRole="button"
              accessibilityHint={`Remind me again in ${snoozeMinutes} minutes`}
              disabled={busy}
              onPress={() => void finish(true)}
              style={({ pressed }) => [styles.action, styles.later, (pressed || busy) && styles.dim]}
            >
              <Text style={styles.label}>Snooze</Text>
            </Pressable>
          )}
        </View>
      </SafeAreaView>
    </LinearGradient>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 24, paddingBottom: 26, paddingTop: 12 },
  hero: { flexGrow: 1, justifyContent: "center", alignItems: "center", paddingVertical: 12 },
  title: {
    fontFamily: "Lato_900Black",
    color: "#FFF6EF",
    fontSize: 41,
    letterSpacing: -0.9,
    textAlign: "center",
  },
  caption: {
    fontFamily: "Caveat_600SemiBold",
    color: PEACH,
    fontSize: 29,
    textAlign: "center",
    marginTop: 3,
  },
  clock: { flexDirection: "row", gap: 32, alignItems: "center" },
  digits: {
    color: PEACH,
    fontFamily: "Lato_900Black",
    fontVariant: ["tabular-nums"],
    includeFontPadding: false,
    textAlign: "center",
  },
  actions: { flexDirection: "row", gap: 12, paddingTop: 12 },
  action: {
    flex: 1,
    backgroundColor: "#B44B2D",
    minHeight: 58,
    borderRadius: 20,
    justifyContent: "center",
    alignItems: "center",
    padding: 10,
  },
  later: { backgroundColor: "#FFFFFF23" },
  dim: { opacity: 0.7, transform: [{ scale: 0.98 }] },
  label: { fontFamily: "Inter_600SemiBold", color: "#fff", fontSize: 17 },
});
