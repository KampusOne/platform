import {BreakEditor} from "@/src/components/class-breaks";
import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useAuth } from "@/src/auth/auth-context";
import { ToolButton, ToolPage } from "@/src/components/toolkit";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { AcademicRoadmap } from "@/src/components/academic-roadmap";
import { useAppearance } from "@/src/lib/appearance";
import { refreshScreenRead } from "@/src/lib/screen-read";
import type { CalendarDate } from "@/src/lib/calendar-recovery";

function date(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().startsWith(value)
  );
}
export default function Calendar() {
  const { user } = useAuth();
  return <SchoolDates key={JSON.stringify([user?.id, user?.universityId])} />;
}
function SchoolDates() {
  const { theme } = useAppearance();
  const [events, set] = useState<CalendarDate[] | null>(null),
    [attempt, retry] = useState(0),
    [error, fail] = useState("");
  useFocusEffect(
    useCallback(() => {
      let current = true;
      fail("");
      void refreshScreenRead<{ events: CalendarDate[] }>(
        "/v1/calendar",
        (data) => {
          if (!current || !Array.isArray(data?.events)) return;
          const ids = new Set<string>();
          const rows = data.events
            .filter((e) => {
              if (!e?.id || ids.has(e.id) || typeof e.title !== "string" || !date(e.starts_on)) return false;
              ids.add(e.id);
              return true;
            })
            .map((e) => ({
              ...e,
              semester: typeof e.semester === "string" ? e.semester : "",
              ends_on: date(e.ends_on) && e.ends_on >= e.starts_on ? e.ends_on : e.starts_on,
            }))
            .sort((a, b) => a.starts_on.localeCompare(b.starts_on));
          set(rows);
        },
        () => {
          if (current) set([]);
        },
      )
        .then((data) => {
          if (current && !Array.isArray(data?.events)) fail("The calendar response was incomplete.");
        })
        .catch(() => {
          if (current) fail("We couldn’t refresh your school calendar.");
        });
      return () => {
        current = false;
      };
    }, [attempt]),
  );
  if (events?.length) return <AcademicRoadmap events={events} />;
  return (
    <ToolPage title="Academic calendar" syncPath="/v1/calendar">
      <BreakEditor events={events??[]}/>
      {!events && !error ? (
        <ScreenSkeleton variant="list" compact />
      ) : (
        <View style={{ alignItems: "center", paddingTop: 90, paddingHorizontal: 16, gap: 14 }}>
          <Ionicons name="trail-sign-outline" color={theme.accentText} size={42} />
          <Text
            style={{
              fontFamily: theme.font.displayStrong,
              fontSize: 23,
              color: theme.text,
              textAlign: "center",
            }}
          >
            {error ? "Calendar unavailable" : "No dates yet"}
          </Text>
          <Text
            style={{
              fontFamily: theme.font.body,
              fontSize: 14,
              color: theme.textMuted,
              lineHeight: 21,
              textAlign: "center",
            }}
          >
            {error || "Your school’s dates will appear here when they’re available."}
          </Text>
          <ToolButton
            secondary
            label={error ? "Try again" : "Refresh"}
            onPress={() => {
              set(null);
              retry((v) => v + 1);
            }}
          />
        </View>
      )}
    </ToolPage>
  );
}
