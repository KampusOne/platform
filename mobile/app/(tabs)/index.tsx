import { Ionicons } from "@expo/vector-icons";
import { KiraMark } from "@/src/components/kira-mark";
import { DayCards } from "@/src/components/day-cards";
import { YearEntry } from "@/src/components/year-entry";
import { HomeTimetable } from "@/src/components/home-timetable";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "@/src/auth/auth-context";
import { CourseRepShortcut, useDashboardLinks } from "@/src/components/agent-shortcuts";
import { HomeHeader } from "@/src/components/home-header";
import { ListSkeleton } from "@/src/components/skeleton";
import { ApiError, api, peekApiCache } from "@/src/lib/api";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { readCache, writeCache } from "@/src/lib/device-cache";
import { campusNow, homeForDate, scheduleAt, type Home } from "@/src/lib/home-day";
import { useStartup } from "@/src/lib/startup";
import { useActiveScreen } from "@/src/lib/use-active-screen";

const homePath = "/v1/student/home";

export default function TodayScreen() {
  const { profile, user } = useAuth();
  const { dashboards, courseRep } = useDashboardLinks();
  const { theme, isDark, styles } = useThemeStyles(createStyles);
  const { top, bottom } = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const reduced = useReducedMotionPreference();
  const dockSpace = Math.max(bottom, 8) + 86;
  const available = height - top - dockSpace;
  const compact = available < 680;
  const gap = available < 530 ? 6 : compact ? 8 : 11;
  const cardHeight = available < 530 ? 58 : available < 570 ? 62 : compact ? 70 : available < 730 ? 78 : 86;
  const { markHomeReady } = useStartup();
  const active = useActiveScreen();
  const [clock, setClock] = useState(() => new Date());
  const now = campusNow(clock);
  const [data, setData] = useState<Home | null>(() =>
    homeForDate(peekApiCache<Home>(homePath, { allowStale: true }), now.date),
  );
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const generation = useRef(0);
  const key = user ? "home.v3." + user.id : null;

  // A cached response's time is a snapshot. Advance at each local minute, and
  // re-evaluate immediately when resuming the app or crossing midnight WAT.
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setClock(new Date());
      timer = setTimeout(tick, 60_025 - (Date.now() % 60_000));
    };
    tick();
    return () => clearTimeout(timer);
  }, [active]);

  const load = useCallback(
    async (force = false) => {
      const current = ++generation.current;
      const date = campusNow(new Date()).date;
      let settled = false;
      setError("");
      setRefreshing(force);
      const cached = homeForDate(peekApiCache<Home>(homePath, { allowStale: true }), date);
      if (cached) {
        setData(cached);
        markHomeReady();
      } else if (key && !force) {
        void readCache<Home>(key)
          .then((value) => {
            const snapshot = homeForDate(value, date);
            if (snapshot && !settled && current === generation.current) {
              setData(snapshot);
              markHomeReady();
            }
          })
          .catch(() => undefined);
      }
      try {
        const fresh = homeForDate(await api<Home>(homePath, force ? { cache: "reload" } : {}), date);
        if (generation.current !== current) return;
        if (!fresh) throw new Error("Missing campus day");
        settled = true;
        setData(fresh);
        if (key) void writeCache(key, fresh, 12 * 60 * 60_000).catch(() => undefined);
      } catch (caught) {
        if (generation.current !== current) return;
        if (caught instanceof ApiError && (caught.status === 401 || caught.status === 403)) {
          settled = true;
          setData(null);
        }
        setError(caught instanceof ApiError ? caught.message : "Your campus day could not be loaded.");
      } finally {
        if (generation.current === current) {
          setRefreshing(false);
          markHomeReady();
        }
      }
    },
    [key, markHomeReady],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        generation.current++;
      };
    }, [load, now.date]),
  );

  const day = data?.campusClock.date === now.date ? data : null;
  const name = day?.profile?.first_name || profile?.first_name || day?.profile?.display_name || "";
  const streak = day?.streak_days;
  const { remaining, next, inProgress, subject } = scheduleAt(day?.today ?? [], now.time);
  const rowHeight = Math.round((compact ? 83 : 91) * Math.max(1, fontScale));
  const openTimetable = () => router.push("/timetable");
  return (
    <View style={{flex:1}}>
    <ScrollView
      style={{ flex: 1, backgroundColor: isDark ? "#000000" : "#FFFFFF" }}
      contentContainerStyle={[styles.content, { paddingBottom: dockSpace + 76 }]}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void load(true)}
          tintColor={theme.brand}
          colors={["#C35D38"]}
        />
      }
      showsVerticalScrollIndicator={false}
    >
      <HomeHeader
        dashboards={dashboards}
        courseRep={courseRep}
        compact={compact}
        active={active}
        name={name}
        hour={now.hour}
        streak={
          typeof streak === "number" && Number.isFinite(streak) ? Math.max(0, streak) : day ? 0 : null
        }
      />
      <View style={styles.body}>
        {error ? (
          <Pressable accessibilityRole="button" onPress={() => void load(true)} style={styles.error}>
            <Ionicons color={theme.error} name="refresh-outline" size={21} />
            <Text style={styles.errorText}>{error} Tap to retry.</Text>
          </Pressable>
        ) : null}
        {!day && !error && <ListSkeleton count={3} />}
        {day &&
          (next ? (
            <HomeTimetable
              items={remaining}
              rowHeight={rowHeight}
              inProgress={inProgress}
              reduced={reduced}
            />
          ) : (
            <>
              <Pressable accessibilityRole="button" onPress={openTimetable} style={styles.heading}>
                <Text style={styles.title}>Your timetable</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={day.today.length ? openTimetable : () => router.push("/timetable-import")}
                style={({ pressed }) => [styles.empty, pressed && styles.pressed]}
              >
                <Ionicons name="calendar-outline" size={24} color={theme.accentText} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.course}>
                    {day.today.length ? "Classes are done for today" : "No classes scheduled today"}
                  </Text>
                  <Text style={styles.emptyLink}>
                    {day.today.length ? "Open timetable" : "Import timetable"}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" color={theme.text} size={18} />
              </Pressable>
            </>
          ))}
        <YearEntry />
        <DayCards
          key={key}
          active={active}
          refreshing={refreshing}
          reduced={reduced}
          now={clock}
          subject={subject}
          height={cardHeight}
          gap={gap}
        />
        {courseRep && <CourseRepShortcut />}
      </View>
    </ScrollView>
    <Pressable accessibilityRole="button" accessibilityLabel="Open Kira" onPress={()=>router.push("/ai")}
      style={({pressed})=>({
        position:"absolute", bottom:dockSpace+8, right:Math.max(18,18+(width-540)/2),
        width:54,height:54,borderRadius:27,alignItems:"center",justifyContent:"center",
        backgroundColor:isDark?"#BD5330":theme.deepBrand, elevation:4,
        shadowColor:"#6D301F",shadowOffset:{width:0,height:4},shadowRadius:9,shadowOpacity:.19,
        transform:[{scale:pressed ? .96 : 1}],
      })}>
      <KiraMark size={30} color="#FFFFFF" />
    </Pressable>
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    content: { flexGrow: 1, width: "100%", maxWidth: 540, alignSelf: "center" },
    body: { paddingHorizontal: 18 },
    heading: { minHeight: 50, justifyContent: "center" },
    title: {
      color: theme.text,
      fontFamily: theme.font.displayStrong,
      fontSize: 21.5,
      letterSpacing: -0.45,
    },
    error: { flexDirection: "row", gap: 8, alignItems: "center", paddingVertical: 12 },
    errorText: { flex: 1, color: theme.error, fontFamily: theme.font.medium, fontSize: 13 },
    course: { fontSize: 16, color: theme.text, fontFamily: theme.font.bold, letterSpacing: -0.2 },
    empty: {
      borderRadius: 18,
      padding: 16,
      minHeight: 84,
      flexDirection: "row",
      gap: 12,
      alignItems: "center",
      borderWidth: 1,
      borderColor: theme.border,
    },
    emptyLink: { color: theme.accentText, fontFamily: theme.font.semibold, fontSize: 13, marginTop: 5 },
    pressed: { opacity: 0.72 },
  });
