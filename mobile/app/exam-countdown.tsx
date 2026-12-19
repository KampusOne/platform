import { ExamDigits } from "@/src/components/exam-digits";
import { Action, row } from "@/src/components/campus-ui";
import { useCallback, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect, useLocalSearchParams, router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Pressable, Text, View } from "react-native";
import { ToolPage, ToolButton } from "@/src/components/toolkit";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { useAppearance } from "@/src/lib/appearance";
import { useToast } from "@/src/components/toast";
import { api } from "@/src/lib/api";
import { shareContent } from "@/src/lib/share-content";
import { sharedExamPeriodLink, validPeriodDates } from "@/src/lib/shared-links";
import {
  countdownParts,
  currentExamPeriod,
  examPeriodStart,
  examPeriodEnd,
  formatExamDate,
  type ExamPeriod,
} from "@/src/lib/exam-period";
export default function ExamCountdown() {
  const { startsOn, endsOn } = useLocalSearchParams<{ startsOn?: string; endsOn?: string }>();
  const shared =
    typeof startsOn === "string" && typeof endsOn === "string" && validPeriodDates(startsOn, endsOn);
  const { theme } = useAppearance(),
    toast = useToast();
  const [period, setPeriod] = useState<ExamPeriod | null>(null),
    [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [sharing, setSharing] = useState(false),
    [now, setNow] = useState(Date.now());
  const load = useCallback(async () => {
    setError("");
    try {
      if (shared) {
        setPeriod({
          startsOn: startsOn!,
          endsOn: endsOn!,
          semester: "Shared exam period",
          status: "upcoming",
        });
        return;
      }
      const r = await api<{ examPeriods: ExamPeriod[] }>("/v1/calendar/exam-periods");
      setPeriod(currentExamPeriod(r.examPeriods));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Your academic calendar could not load.");
    } finally {
      setReady(true);
    }
  }, [shared, startsOn, endsOn]);
  useFocusEffect(
    useCallback(() => {
      void load();
      setNow(Date.now());
    }, [load]),
  );
  useFocusEffect(
    useCallback(() => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tick = () => {
        if (timer) clearTimeout(timer);
        if (AppState.currentState !== "active") return;
        const time = Date.now();
        setNow(time);
        if (!period || time >= examPeriodEnd(period) + 1_000) return;
        const boundary = 60_000;
        timer = setTimeout(tick, boundary - (time % boundary) + 10);
      };
      tick();
      const app = AppState.addEventListener("change", tick);
      return () => {
        if (timer) clearTimeout(timer);
        app.remove();
      };
    }, [period]),
  );
  const started = period ? now >= examPeriodStart(period) : false,
    finished = period ? now >= examPeriodEnd(period) + 1_000 : false;
  const parts = countdownParts(
    period ? (started ? examPeriodEnd(period) + 1_000 : examPeriodStart(period)) : now,
    now,
  );
  async function share() {
    if (!period) return;
    setSharing(true);
    try {
      const p = countdownParts(examPeriodStart(period)),
        message = [
          "Our exam period",
          formatExamDate(period.startsOn) + " to " + formatExamDate(period.endsOn),
          Date.now() >= examPeriodStart(period)
            ? "The exam period has started."
            : p.days + " days, " + p.hours + " hours, " + p.minutes + " minutes to go.",
          "Countdown at the time of sharing. Get ready with KampusOne.",
        ].join("\n");
      await shareContent({
        title: "KampusOne exam period",
        message,
        url: sharedExamPeriodLink(period.startsOn, period.endsOn),
      });
    } catch (e) {
      toast(e instanceof Error ? e.message : "The countdown could not be shared.", "error");
    } finally {
      setSharing(false);
    }
  }
  return (
    <ToolPage
      title="Exam countdown"
      action={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share exam countdown"
          disabled={!period || sharing}
          onPress={() => void share()}
          style={{
            minWidth: 44,
            minHeight: 44,
            justifyContent: "center",
            alignItems: "center",
            opacity: !period || sharing ? 0.4 : 1,
          }}
        >
          <Ionicons name="share-outline" size={22} color={theme.deepBrand} />
        </Pressable>
      }
    >
      {!ready ? (
        <ScreenSkeleton variant="list" compact />
      ) : error ? (
        <View style={{ gap: 12 }}>
          <Text accessibilityRole="alert" style={{ color: theme.error }}>
            {error}
          </Text>
          <ToolButton label="Try again" onPress={() => void load()} />
        </View>
      ) : !period ? (
        <View style={{ paddingVertical: 40, gap: 18, alignItems: "center" }}>
          <Ionicons name="calendar-outline" size={42} color={theme.deepBrand} />
          <Text
            style={{ fontFamily: theme.font.display, color: theme.text, fontSize: 22, textAlign: "center" }}
          >
            Your exam period is not set yet.
          </Text>
          <Text
            style={{
              fontFamily: theme.font.body,
              color: theme.textMuted,
              lineHeight: 22,
              textAlign: "center",
            }}
          >
            The countdown will appear when your school calendar includes exam dates.
          </Text>
          <ToolButton label="Open academic calendar" onPress={() => router.push("/academic-calendar")} />
        </View>
      ) : (
        <View style={{ paddingVertical: 12, gap: 20 }}>
          <View style={{ gap: 6, alignItems: "center", paddingVertical: 14 }}>
            <Text style={{ fontFamily: theme.font.semibold, color: theme.deepBrand, fontSize: 13 }}>
              {shared ? "Shared dates" : period.semester}
            </Text>
            <Text
              style={{
                fontFamily: theme.font.displayStrong,
                color: theme.text,
                fontSize: 32,
                lineHeight: 39,
              }}
            >
              Exam period
            </Text>
            <View style={{...row,backgroundColor:theme.surfaceTint,paddingHorizontal:12,paddingVertical:8,borderRadius:12}}>
              <Ionicons name="calendar-outline" size={17} color={theme.accentText}/>
              <Text style={{ color: theme.text, flexShrink:1, fontFamily: theme.font.semibold, fontSize:14, lineHeight: 22 }}>
                {formatExamDate(period.startsOn)} – {formatExamDate(period.endsOn)}
              </Text>
            </View>
          </View>
          <ExamDigits
            days={parts.days}
            hours={parts.hours}
            minutes={parts.minutes}
            urgent={!started && examPeriodStart(period) - now <= 25 * 86400000}
            caption={finished ? "Exams complete" : started ? "Time remaining" : null}
          />
          <View style={{ ...row, justifyContent: "center", flexWrap: "wrap" }}>
            <Action
              icon="school-outline"
              text="Exam timetable"
              onPress={() => router.push("/exam-timetable")}
            />
            <Action
              icon="trail-sign-outline"
              text="Calendar"
              variant="soft"
              onPress={() => router.push("/academic-calendar")}
            />
          </View>
        </View>
      )}
    </ToolPage>
  );
}
