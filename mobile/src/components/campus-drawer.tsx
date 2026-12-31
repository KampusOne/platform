import { api } from "@/src/lib/api";
import { currentPlan, plans, recentPlan, rememberPlan, type SubscriptionAccess } from "@/src/lib/plan-cards";
import { getDeviceCacheRevision, readCache } from "@/src/lib/device-cache";
import { KiraMark } from "@/src/components/kira-mark";
import { ProfileAvatar } from "./profile-avatar";
import { useAuth } from "@/src/auth/auth-context";
import { LinearGradient } from "expo-linear-gradient";
import { CourseRepShortcut } from "./agent-shortcuts";
import { Ionicons } from "@expo/vector-icons";
import { router, type Href } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Easing,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppearance } from "@/src/lib/appearance";

const links = [
  ["Timetable", "calendar-outline", "/timetable", "ACADEMICS"],
  ["Academic calendar", "trail-sign-outline", "/academic-calendar"],
  ["Exam timetable", "school-outline", "/exam-timetable"],
  ["Import timetable", "cloud-upload-outline", "/timetable-import"],
  ["Grade planner", "clipboard-outline", "/course-planner"],
  ["CGPA calculator", "stats-chart-outline", "/gpa"],
  ["Scientific calculator", "calculator-outline", "/calculator"],
  ["Personal reminders", "alarm-outline", { pathname: "/alarms", params: { group: "REGULAR" } }],
  ["Plagiarism test", "create-outline", "/writing-review"],
  ["Tutors & materials", "library-outline", "/tutorials", "CAMPUS LIFE"],
  ["Notebooks", "book-outline", "/notebooks"],
  ["Study history", "time-outline", "/study-history"],
  ["Communities", "people-outline", "/communities"],
  ["Padi", "bed-outline", "/padi"],
  ["Events", "ticket-outline", "/events"],
  ["Campus guidelines", "reader-outline", "/guidelines"],
  ["Analytics", "bar-chart-outline", "/my-analytics", "ACCOUNT"],
  ["Subscription", "ribbon-outline", "/ai-subscription"],
  ["Settings", "settings-outline", "/settings"],
  ["Help and support", "help-circle-outline", "/support"],
  ["Replay app tour", "play-circle-outline", "/(tabs)"],
] as const;

export function CampusDrawer({ color, reduced, courseRep }: { color: string; reduced: boolean; courseRep: boolean }) {
  const { profile, user } = useAuth();
  const { theme, isDark } = useAppearance();
  const insets = useSafeAreaInsets();
  const width = Math.min(344, useWindowDimensions().width * 0.83);
  const [visible, setVisible] = useState(false);
  const revision = getDeviceCacheRevision();
  const checked = useRef({ revision:-1, at:0, owner:"", campus:null as string|null });
  const [plan, setPlan] = useState<{ owner:string; campus:string|null; revision:number; access: SubscriptionAccess }>();
  // Read only the label. Checkout and billing always use fresh server state.
  useEffect(() => {
    if (!visible || !user) return;
    if (checked.current.owner===user.id && checked.current.campus===user.universityId && checked.current.revision === revision && Date.now() - checked.current.at < 20_000) return;
    const owner = user.id, campus=user.universityId;
    const ctl = new AbortController();
    let fresh = false;
    type Snapshot = {subscription: SubscriptionAccess};
    void readCache<Snapshot>("kira-plans." + owner).then(saved => {
      if (saved?.subscription && !fresh && !ctl.signal.aborted) setPlan({ owner,campus,revision, access: saved.subscription });
    }).catch(() => {});
    void api<Snapshot>("/v1/ai/subscription", { signal:ctl.signal, cache:"no-store", timeoutMs:7000 }).then(result => {
      if (ctl.signal.aborted) return;
      fresh = true;
      checked.current = { owner,campus,revision, at: Date.now() };
      rememberPlan(owner,user.universityId,result.subscription);
      setPlan({ owner,campus,revision, access: result.subscription });
    }).catch(() => {});
    return () => ctl.abort();
  }, [visible, user?.id,user?.universityId, revision]);
  const tier = user ? recentPlan(user.id,user.universityId) ??
    (plan?.owner===user.id && plan.campus===user.universityId && plan.revision===revision ? currentPlan(plan.access,Date.now()) : undefined) : undefined;
  const subscribed = tier && tier !== "free";
  const badge=plans.find(p=>p.id===tier);
  const badgeTone = tier==="premium" ? ["#F6E6FE","#66377D"] : tier==="pro" ? ["#FCE7D8","#8A351B"] : ["#DDF2EA","#1C5647"];
  const progress = useRef(new Animated.Value(0)).current;
  const closing = useRef(false);

  const slide = useCallback((open: boolean, complete?: () => void) => {
    if (reduced) {
      progress.setValue(open ? 1 : 0);
      complete?.();
      return;
    }
    Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: open ? 280 : 200,
      useNativeDriver: true,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.quad),
    }).start(({ finished }) => {
      if (finished) complete?.();
    });
  }, [progress, reduced]);
  const close = useCallback((href?: Href) => {
    if (closing.current) return;
    closing.current = true;
    slide(false, () => {
      setVisible(false);
      if (href) router.push(href);
    });
  }, [slide]);

  // Only capture a deliberate horizontal gesture. Vertical swipes belong to the links list.
  const swipe = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, { dx, dy, numberActiveTouches }) =>
      !closing.current && numberActiveTouches === 1 && dx < -12 && -dx > Math.abs(dy) * 1.5,
    onPanResponderGrant: () => progress.stopAnimation(),
    onPanResponderMove: (_, { dx }) => {
      if (!reduced && !closing.current) progress.setValue(Math.max(0, Math.min(1, 1 + dx / width)));
    },
    onPanResponderRelease: (_, { dx, vx }) => {
      if (closing.current) return;
      if (dx < -width * 0.22 || (dx < -24 && vx < -0.55)) close();
      else slide(true);
    },
    onPanResponderTerminate: () => { if (!closing.current) slide(true); },
  }), [close, progress, reduced, slide, width]);

  return (
    <>
      <Pressable
        accessibilityLabel="Open campus menu"
        accessibilityRole="button"
        accessibilityState={{ expanded: visible }}
        style={styles.button}
        onPress={() => {
          closing.current = false;
          setVisible(true);
          slide(true);
        }}
      >
        <Ionicons name="menu-outline" size={29} color={color} />
      </Pressable>
      <Modal
        transparent
        animationType="none"
        visible={visible}
        statusBarTranslucent
        onRequestClose={() => close()}
      >
        <View style={{ flex: 1 }} accessibilityViewIsModal onAccessibilityEscape={() => close()}>
          <Animated.View
            style={[StyleSheet.absoluteFill, { backgroundColor: "#1D120E70", opacity: progress }]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss menu"
              style={StyleSheet.absoluteFill}
              onPress={() => close()}
            />
          </Animated.View>
          <Animated.View
            {...swipe.panHandlers}
            style={[
              styles.sheet,
              {
                backgroundColor: isDark ? theme.surface : "#FFFFFF",
                width,
                paddingTop: insets.top + 14,
                paddingBottom: insets.bottom + 12,
                transform: [
                  { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-width, 0] }) },
                ],
              },
            ]}
          >
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 14 }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => close("/profile")}
                  style={[styles.item, { flex: 1, paddingHorizontal: 4 }]}
                >
                  <ProfileAvatar
                    size={46}
                    name={profile?.display_name || "Student"}
                    imageUrl={profile?.profile_image_url}
                  />
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text
                      numberOfLines={1}
                      style={{ fontFamily: theme.font.displayStrong, color: theme.text, fontSize: 19 }}
                    >
                      {profile?.display_name || "Student"}
                    </Text>
                    <View style={{ flexDirection:"row",alignItems:"center",gap:7,flexWrap:"wrap" }}>
                      <Text style={{ fontFamily: theme.font.body, color: theme.textMuted, fontSize: 12 }}>
                        View profile
                      </Text>
                      {subscribed && badge && <View style={{borderRadius:14,paddingHorizontal:8,paddingVertical:2,backgroundColor:badgeTone[0]}}>
                        <Text style={{fontFamily:theme.font.bold,fontSize:11,color:badgeTone[1]}}>{badge.name}</Text>
                      </View>}
                    </View>
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close menu"
                  style={styles.button}
                  onPress={() => close()}
                >
                  <Ionicons name="close-outline" color={theme.text} size={28} />
                </Pressable>
              </View>
              <LinearGradient
                start={{ x: 0, y: 1 }}
                end={{ x: 1, y: 0 }}
                colors={isDark ? ["#3d201a", "#733728"] : ["#fff0e2", "#ffc69e"]}
                style={{ borderRadius: 22, overflow: "hidden" }}
              >
                <View
                  style={{
                    position: "absolute",
                    top: -68,
                    right: -25,
                    width: 145,
                    height: 145,
                    borderWidth: 18,
                    borderRadius: 76,
                    borderColor: "#ffffff38",
                  }}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => close({ pathname: "/ai", params: { mode: "study" } })}
                  style={[styles.item, { minHeight: 70, paddingHorizontal: 16 }]}
                >
                  <KiraMark size={25} color={theme.accentText} />
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={{ fontFamily: theme.font.displayStrong, fontSize: 19, color: theme.text }}>
                      Study with Kira
                    </Text>
                    <Text
                      style={{
                        fontFamily: theme.font.body,
                        fontSize: 12,
                        color: isDark ? "#ffddca" : "#70412e",
                      }}
                    >
                      Notebooks, audio & cards
                    </Text>
                  </View>
                  <Ionicons name="arrow-forward" color={theme.text} size={18} />
                </Pressable>
              </LinearGradient>
              {links.map(([label, icon, href, section]) => (
                <View key={label}>
                  {section && (
                    <Text
                      style={{
                        marginTop: 20,
                        marginBottom: 5,
                        marginLeft: 12,
                        color: theme.textMuted,
                        fontFamily: theme.font.bold,
                        letterSpacing: 1.5,
                        fontSize: 10.5,
                      }}
                    >
                      {section}
                    </Text>
                  )}
                  <Pressable
                    key={label}
                    accessibilityRole="button"
                    onPress={() => {
                      if (label === "Subscription") checked.current.at = 0;
                      close(label==="Replay app tour"?{pathname:"/(tabs)",params:{tour:String(Date.now())}}:href);
                    }}
                    style={({ pressed }) => [
                      styles.item,
                      { backgroundColor: pressed ? theme.surfaceTint : "transparent" },
                    ]}
                  >
                    <Ionicons name={icon} color={theme.accentText} size={21} />
                    <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14, flex: 1 }}>
                      {label === "Subscription" && subscribed ? "Manage subscription" : label}
                    </Text>
                  </Pressable>
                </View>
              ))}
              {courseRep && <CourseRepShortcut onPress={() => close("/communities")} />}
            </ScrollView>
          </Animated.View>
        </View>
      </Modal>
    </>
  );
}
const styles = StyleSheet.create({
  button: { width: 46, height: 48, alignItems: "center", justifyContent: "center" },
  sheet: { flex: 1, paddingHorizontal: 16, borderTopRightRadius: 26, borderBottomRightRadius: 26 },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 12,
    paddingBottom: 15,
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginBottom: 12,
  },
  item: {
    flexDirection: "row",
    gap: 16,
    alignItems: "center",
    minHeight: 47,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
});
