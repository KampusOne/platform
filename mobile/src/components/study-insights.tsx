import { useState, useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/src/auth/auth-context";
import { useActiveScreen } from "@/src/lib/use-active-screen";
import { api } from "@/src/lib/api";
import { duration, type Insights } from "@/src/lib/group-study";
import { useCampus, row, Action, Hint } from "./campus-ui";
import { ProfileAvatar } from "./profile-avatar";
import { SkeletonBlock } from "./skeleton";

export function StudyInsights({ base, open, saved }: { base: string; open: () => void; saved?: Insights }) {
  const { user } = useAuth(),
    { t, sub, label, line, clay, title } = useCampus(),
    focused = useActiveScreen();
  const [data, set] = useState(saved),
    [selected, choose] = useState<string>(),
    [error, report] = useState(""),
    [attempt, retry] = useState(0);
  useEffect(() => {
    if (saved) {
      set(saved);
      return;
    }
    if (!focused) return;
    let active = true;
    report("");
    void api<Insights>(base + "/study", { cache: "no-store" })
      .then((v) => {
        if (!active) return;
        if (!Array.isArray(v?.members) || !Array.isArray(v?.days)) {
          report("Study time is unavailable. Please try again.");
          return;
        }
        set(v);
      })
      .catch((e) => {
        if (active) report(e.message || "Unable to load study time.");
      });
    return () => {
      active = false;
    };
  }, [base, focused, saved, attempt]);
  const mine = data?.members.find((m) => m.user_id === user?.id);
  return (
    <View style={{ gap: 12 }}>
      <View style={{ ...row, justifyContent: "space-between", flexWrap: "wrap" }}>
        <Text style={{ ...title, fontSize: 19 }}>Group insights</Text>
        <Action
          variant="soft"
          text={data?.active ? "Resume timer" : "Study now"}
          icon="timer-outline"
          onPress={open}
        />
      </View>
      {!!error && <Hint retry={() => retry((n) => n + 1)}>{error}</Hint>}
      {!data && !error ? <SkeletonBlock height={50} width="100%" /> : null}
      {!!data && (
        <Text style={sub}>Select a member to see their study days. Times use the campus calendar.</Text>
      )}
      {data &&
        [...(mine ? [mine] : []), ...data.members.filter((m) => m.user_id !== user?.id)].map((member) => {
          const expanded = member.user_id === selected,
            days = expanded ? data.days.filter((d) => d.user_id === selected) : [];
          return (
            <View
              key={member.user_id}
              style={{ gap: 10, borderTopColor: line, borderTopWidth: 1, paddingTop: 12 }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                style={{ gap: 11 }}
                onPress={() => choose(expanded ? undefined : member.user_id)}
              >
                <View style={row}>
                  <ProfileAvatar name={member.display_name} imageUrl={member.avatar_url} size={32} />
                  <Text style={{ ...label, flex: 1 }}>
                    {member.display_name}
                    {member.user_id === user?.id ? " · You" : ""}
                  </Text>
                  {member.studying_now && <Text style={{ ...sub, color: clay }}>Studying now</Text>}
                  <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={16} color={t.textMuted} />
                </View>
                <View style={row}>
                  {(
                    [
                      ["Today", member.today_seconds],
                      ["This week", member.week_seconds],
                      ["This month", member.month_seconds],
                    ] as const
                  ).map(([name, s]) => (
                    <View key={name} style={{ flex: 1, gap: 1 }}>
                      <Text style={sub}>{name}</Text>
                      <Text style={label}>{duration(s)}</Text>
                    </View>
                  ))}
                </View>
              </Pressable>
              {expanded && !days.length && (
                <Text style={sub}>No completed sessions in the past 90 days.</Text>
              )}
              {days.map((d) => (
                <View style={{ ...row, justifyContent: "space-between" }} key={d.day}>
                  <Text style={sub}>
                    {new Date(d.day + "T12:00:00Z").toLocaleDateString("en-NG", {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                    })}
                  </Text>
                  <Text style={label}>{duration(d.seconds)}</Text>
                </View>
              ))}
            </View>
          );
        })}
    </View>
  );
}
