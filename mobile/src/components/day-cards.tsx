import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";
import { api, peekApiCache } from "@/src/lib/api";
import { normalizeAlarms, type Alarm } from "@/src/lib/alarms";
import { alarmCategory } from "@/src/lib/alarm-groups";
import { campusDateKey, earliestAlarm } from "@/src/lib/alarm-followup";
import { campusNow, compactCourse } from "@/src/lib/home-day";
import { SlideIn } from "./slide-in";

type Plan = {id:string;title:string;venue:string;starts_at:string;wishlisted:boolean};
function usePlans(active:boolean, refreshing:boolean) {
  const [plans,setPlans]=useState<Plan[]>([]);
  useEffect(()=>{
    if (!active) return;
    const controller=new AbortController();
    void api<{events:Plan[]}>("/v1/events?view=wishlist",{signal:controller.signal,cache:"no-store"})
      .then(page=>{
        if (!controller.signal.aborted && Array.isArray(page.events))
          setPlans(page.events.filter(e=>e.wishlisted));
      }).catch(()=>{ /* An optional card cannot block the timetable. */ });
    return ()=>controller.abort();
  },[active,refreshing]);
  return plans;
}

const path = "/v1/learning/alarms";
type Response = { alarms: Alarm[] };

function personal(data: Response) {
  return normalizeAlarms(data.alarms).filter((alarm) => alarmCategory(alarm) === "REGULAR");
}

function usePersonalReminders(active: boolean, refreshing: boolean) {
  const [alarms, setAlarms] = useState<Alarm[] | null>(() => {
    const cached = peekApiCache<Response>(path);
    return cached ? personal(cached) : null;
  });
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void api<Response>(path, refreshing ? { cache: "reload" } : {})
      .then((data) => {
        if (!live) return;
        if (!Array.isArray(data?.alarms)) throw new Error("Missing reminder list");
        setAlarms(personal(data));
        setFailed(false);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [active, refreshing]);
  return { alarms, failed };
}

const displayDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Lagos",
  weekday: "short",
  day: "numeric",
  month: "short",
});
function reminderTime(date: Date, now: Date) {
  const slot = campusNow(date);
  const day =
    slot.date === campusDateKey(now.getTime())
      ? "Today"
      : slot.date === campusDateKey(now.getTime() + 86_400_000)
        ? "Tomorrow"
        : displayDate.format(date);
  return day + " · " + slot.time;
}

export function DayCards({
  active,
  refreshing,
  reduced,
  subject,
  courseTitle,
  studyTime,
  inClass,
  now,
  height,
  gap,
}: {
  active: boolean;
  refreshing: boolean;
  reduced: boolean;
  subject: string;
  courseTitle?:string;
  studyTime: string;
  inClass: boolean;
  now: Date;
  height: number;
  gap: number;
}) {
  const { theme, isDark } = useAppearance();
  const { alarms, failed } = usePersonalReminders(active, refreshing);
  const next = earliestAlarm(alarms ?? [], now);
  const plans = usePlans(active,refreshing).filter(e=>Date.parse(e.starts_at)>now.getTime());
  const reminder = failed
    ? "Open reminders"
    : (next?.alarm.label ?? (alarms ? "Set a personal reminder" : "Checking reminders…"));
  const time = failed ? "Couldn’t refresh" : next ? reminderTime(next.date, now) : "";
  const compact = height < 76;
  const iconSize = compact ? 34 : 42;
  const cardStyle = {
    minHeight: height,
    paddingHorizontal: compact ? 10 : 16,
    borderRadius: compact ? 17 : 22,
  };
  const circleStyle = { width: iconSize, height: iconSize, borderRadius: iconSize / 2 };
  const caption = { fontFamily: theme.font.semibold, fontSize: compact ? 11.5 : 12.5 };
  const title = { fontFamily: theme.font.displayStrong, fontSize: compact ? 16 : 18, letterSpacing: -0.25 };
  return (
    <View style={{ marginTop: gap, gap }}>
      <SlideIn from={-48} reduced={reduced} delay={120}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push({ pathname: "/alarms", params: { group: "REGULAR" } })}
          style={({ pressed }) => [styles.card, cardStyle, pressed && styles.pressed]}
        >
          <LinearGradient
            style={StyleSheet.absoluteFill}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0.9 }}
            colors={isDark ? ["#31241F", "#472B20", "#37231B"] : ["#FFF4DE", "#FFEAD9", "#FFD8BD"]}
          />
          <View style={[styles.circle, circleStyle, { backgroundColor: isDark ? "#5B3D32" : "#FFFFFFC9" }]}>
            <Ionicons name="notifications-outline" size={compact ? 20 : 23} color={theme.accentText} />
          </View>
          <View style={styles.copy}>
            <View style={styles.line}>
              <Text
                style={[caption, { color: isDark ? "#FFC49F" : "#8C4022", flexShrink: 1 }]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                Personal reminder
              </Text>
              {time ? (
                <Text style={[caption, { color: isDark ? "#FFD7C1" : "#773A24" }]}>{time}</Text>
              ) : null}
            </View>
            <Text numberOfLines={1} style={[title, { color: theme.text }]}>
              {reminder}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.accentText} />
        </Pressable>
      </SlideIn>
      {!!plans.length && <SlideIn from={32} reduced={reduced} delay={145}>
        <LinearGradient colors={isDark ? ["#1B312C","#1F3932"] : ["#EDF9F4","#D8F0E4"]}
          start={{x:0,y:0}} end={{x:1,y:.8}} style={{paddingHorizontal:16,paddingBottom:10,borderRadius:22}}>
          <Pressable accessibilityRole="button" onPress={()=>router.push({pathname:"/events",params:{view:"wishlist"}})}
            style={{flexDirection:"row",alignItems:"center",gap:7,minHeight:44}}>
            <Ionicons name="star" size={16} color={isDark?"#A4E6D2":"#1F7055"}/>
            <Text style={[caption,{flex:1,color:isDark?"#A4E6D2":"#1F7055"}]}>Upcoming on your wishlist</Text>
            <Ionicons name="chevron-forward" size={17} color={theme.textMuted}/>
          </Pressable>
          {plans.slice(0,3).map(event=>{
            const date=new Date(event.starts_at);
            return <Pressable key={event.id} accessibilityRole="button" onPress={()=>router.push({pathname:"/events",params:{id:event.id}})}
              style={({pressed})=>({flexDirection:"row",gap:12,paddingVertical:6,alignItems:"center",opacity:pressed ? .7 : 1})}>
              <View style={{width:43,backgroundColor:theme.surface,alignItems:"center",paddingVertical:5,borderRadius:13}}>
                <Text style={{fontSize:10,color:theme.textMuted,fontFamily:theme.font.bold}}>{date.toLocaleDateString("en-NG",{month:"short"}).toUpperCase()}</Text>
                <Text style={[title,{color:theme.text}]}>{date.getDate()}</Text>
              </View>
              <View style={{gap:4,flex:1}}>
                <Text style={[title,{color:theme.text}]} numberOfLines={1}>{event.title}</Text>
                <Text style={[caption,{color:isDark?"#C5E6DC":"#345C4D"}]} numberOfLines={1}>
                  {date.toLocaleTimeString("en-NG",{hour:"numeric",minute:"2-digit",hour12:true})} · {event.venue}
                </Text>
              </View>
            </Pressable>;
          })}
        </LinearGradient>
      </SlideIn>}
      {!!studyTime && <SlideIn reduced={reduced} from={48} delay={210}>
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Choose where to begin in your course notebook"
          onPress={() =>
            subject ? router.push({
              pathname: "/notebooks",
              params:{course:subject,title:courseTitle||subject},
            }) : router.push("/notebooks")
          }
          style={({ pressed }) => [styles.card, cardStyle, pressed && styles.pressed]}
        >
          <LinearGradient
            style={StyleSheet.absoluteFill}
            start={{ x: 0.03, y: 0.1 }}
            end={{ x: 1, y: 0.95 }}
            locations={[0, 0.64, 1]}
            colors={isDark ? ["#752F1D", "#9F4123", "#DA7550"] : ["#9D3D21", "#B94E29", "#F49C70"]}
          />
          <View style={styles.orbit} />
          <View style={[styles.orbit, { right: -54, top: -55 }]} />
          <View style={[styles.circle, circleStyle, { backgroundColor: "#FFFFFF30" }]}>
            <Ionicons name="layers-outline" size={compact ? 20 : 24} color="#FFF" />
          </View>
          <View style={styles.copy}>
            <View style={styles.line}>
              <Text style={[caption, { color: "#FFF5EA" }]}>{inClass ? "In class now" : "Suggested study"}</Text>
              <Text style={[caption, { color: "#FFF5EA", fontVariant: ["tabular-nums"] }]}>{studyTime}</Text>
            </View>
            <Text
              style={[title, { color: "#FFFFFF" }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
            >
              {subject ? compactCourse(subject) : "Choose a course"}
            </Text>
            {!!subject && !!courseTitle && courseTitle !== compactCourse(subject) &&
              <Text numberOfLines={1} style={{ fontFamily: theme.font.body, fontSize: 12, color: "#FFF5EA" }}>{courseTitle}</Text>}
          </View>
          <Ionicons name="chevron-forward" color="#FFF" size={19} />
        </Pressable>
      </SlideIn>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", overflow: "hidden", gap: 10, paddingVertical: 8 },
  circle: { alignItems: "center", justifyContent: "center" },
  orbit: {
    position: "absolute",
    borderRadius: 110,
    width: 220,
    height: 220,
    borderWidth: 1,
    borderColor: "#FFFFFF42",
    right: -100,
    top: -35,
  },
  copy: { flex: 1, gap: 3 },
  line: {
    flexDirection: "row",
    alignItems: "baseline",
    columnGap: 6,
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  pressed: { opacity: 0.8 },
});
