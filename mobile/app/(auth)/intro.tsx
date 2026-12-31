import { Ionicons } from "@expo/vector-icons";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useState, useRef, useEffect } from "react";
import {
  Image,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "@/src/auth/auth-context";
import { useToast } from "@/src/components/toast";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { finishFirstInstallIntro, useFirstInstallIntro } from "@/src/lib/entry-preferences";
import { AuthCanvas } from "@/src/components/auth-canvas";
import { useReducedMotionPreference } from "@/src/components/visual-system";

const pages = [
  {
    title: "Precious just landed",
    body: "One big leap, a brand new campus and a first lecture in twenty minutes.",
    image: require("@/assets/illustrations/precious-0.webp"),
  },
  {
    title: "Which way to class?",
    body: "Precious checks her timetable and finds the hall on her campus map.",
    image: require("@/assets/illustrations/precious-1.webp"),
  },
  {
    title: "A notebook for every course",
    body: "She saves the lecturer’s examples and adds a question to ask Kira after class.",
    image: require("@/assets/illustrations/precious-2.webp"),
  },
  {
    title: "Two heads, one past paper",
    body: "Precious and her friend turn their questions into a study timeline and tackle the first topic together.",
    image: require("@/assets/illustrations/precious-3.webp"),
  },
  {
    title: "Your turn",
    body: "Meet your coursemates, explore their shops and make campus feel like home.",
    image: require("@/assets/illustrations/precious-4.webp"),
  },
] as const;
export default function FirstInstallIntro() {
  const { replay } = useLocalSearchParams<{ replay?: string }>();
  const reduced = useReducedMotionPreference();
  const { state } = useAuth();
  const status = useFirstInstallIntro();
  const { styles, theme } = useThemeStyles(createStyles);
  const { width: screenWidth, height } = useWindowDimensions();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [width, setWidth] = useState(Math.min(screenWidth, 580));
  const pager = useRef<ScrollView>(null);
  const position = useRef(new Animated.Value(0)).current;
  const selected = useRef(0);
  const last = step === pages.length - 1;
  const finishLabel = replay === "1" ? "Done" : "Start";
  const actionLabel = busy ? "Opening…" : last ? finishLabel : "Next";

  useEffect(() => {
    pager.current?.scrollTo({ x: selected.current * width, animated: false });
  }, [width]);

  function select(index: number) {
    selected.current = index;
    setStep(index);
  }

  function move(index: number) {
    if (busy || index < 0 || index >= pages.length) return;
    select(index);
    pager.current?.scrollTo({ x: index * width, animated: !reduced });
  }

  async function finish() {
    if (busy) return;
    if (replay === "1") {
      if (router.canGoBack()) router.back();
      else router.replace("/");
      return;
    }
    setBusy(true);
    const saved = await finishFirstInstallIntro();
    if (!saved) toast("Your phone could not save this choice. The introduction may appear again.", "error");
    router.replace(state === "anonymous" ? "/(auth)/welcome" : "/");
  }
  if (status === "done" && !busy && replay !== "1")
    return <Redirect href={state === "anonymous" ? "/(auth)/welcome" : "/"} />;
  return (
    <AuthCanvas welcome>
      <SafeAreaView edges={["top", "bottom"]} style={styles.safe}>
        <View style={styles.page}>
          <View style={styles.top}>
            {step > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Previous introduction"
                disabled={busy}
                onPress={() => move(step - 1)}
                style={styles.back}
              >
                <Ionicons name="chevron-back" color={theme.text} size={23} />
              </Pressable>
            )}
            <Image
              source={require("@/assets/brand/kampusone-symbol-solid.png")}
              resizeMode="contain"
              style={styles.mark}
              accessible={false}
            />
          </View>
          <Animated.ScrollView
            ref={pager}
            horizontal
            pagingEnabled
            scrollEnabled={!busy}
            onLayout={(e) => {
              const measured = e.nativeEvent.layout.width;
              if (measured > 0) setWidth(measured);
            }}
            showsHorizontalScrollIndicator={false}
            bounces={false}
            overScrollMode="never"
            style={styles.pager}
            scrollEventThrottle={16}
            onScroll={Animated.event([{ nativeEvent: { contentOffset: { x: position } } }], {
              useNativeDriver: true,
            })}
            onMomentumScrollEnd={(e) =>
              select(
                Math.max(0, Math.min(pages.length - 1, Math.round(e.nativeEvent.contentOffset.x / width))),
              )
            }
          >
            {pages.map((page, index) => {
              const inputRange = [(index - 1) * width, index * width, (index + 1) * width];
              const scale = position.interpolate({
                inputRange,
                outputRange: [0.87, 1, 0.87],
                extrapolate: "clamp",
              });
              const lift = position.interpolate({
                inputRange,
                outputRange: [18, 0, 18],
                extrapolate: "clamp",
              });
              return (
                <ScrollView
                  key={page.title}
                  style={{ width }}
                  contentContainerStyle={styles.content}
                  accessibilityElementsHidden={step !== index}
                  importantForAccessibility={step === index ? "auto" : "no-hide-descendants"}
                  showsVerticalScrollIndicator={false}
                >
                  <Animated.Image
                    source={page.image}
                    resizeMode="contain"
                    accessible={false}
                    accessibilityIgnoresInvertColors
                    style={[
                      styles.art,
                      { height: Math.min(430, Math.max(190, height * 0.46)) },
                      !reduced && { transform: [{ scale }] },
                    ]}
                  />
                  <Animated.View
                    accessibilityLiveRegion="polite"
                    style={[styles.copy, !reduced && { transform: [{ translateY: lift }] }]}
                  >
                    <Text style={styles.title}>{page.title}</Text>
                    <Text style={styles.body}>{page.body}</Text>
                  </Animated.View>
                </ScrollView>
              );
            })}
          </Animated.ScrollView>
          <View style={styles.controls}>
            <View style={styles.start}>
              {!last && (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => void finish()}
                  style={({ pressed }) => [styles.skip, pressed && styles.pressed]}
                >
                  <Text style={styles.skipText}>Skip</Text>
                </Pressable>
              )}
            </View>
            <View
              style={styles.dots}
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel="Introduction"
              accessibilityValue={{ min: 1, max: pages.length, now: step + 1 }}
            >
              {pages.map((page, index) => {
                const size = position.interpolate({
                  inputRange: [(index - 1) * width, index * width, (index + 1) * width],
                  outputRange: [0.72, 1.12, 0.72],
                  extrapolate: "clamp",
                });
                return (
                  <Animated.View
                    key={page.title}
                    style={[
                      styles.dot,
                      index === step && styles.activeDot,
                      !reduced && { transform: [{ scale: size }] },
                    ]}
                  />
                );
              })}
            </View>
            <View style={styles.end}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                accessibilityLabel={actionLabel}
                accessibilityState={{ busy, disabled: busy }}
                onPress={() => (last ? void finish() : move(step + 1))}
                style={({ pressed }) => [styles.next, (busy || pressed) && styles.pressed]}
              >
                <Text style={styles.nextText}>{actionLabel}</Text>
                {!busy && <Ionicons name={last ? "checkmark" : "arrow-forward"} color="#FFF" size={19} />}
              </Pressable>
            </View>
          </View>
        </View>
      </SafeAreaView>
    </AuthCanvas>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    safe: { flex: 1 },
    page: { flex: 1, width: "100%", maxWidth: 580, alignSelf: "center" },
    top: { minHeight: 52, marginTop: 8, justifyContent: "center", alignItems: "center" },
    back: {
      position: "absolute",
      left: 14,
      height: 48,
      width: 48,
      justifyContent: "center",
      alignItems: "center",
    },
    mark: { width: 32, height: 32, tintColor: theme.accentText },
    pager: { flex: 1 },
    content: {
      flexGrow: 1,
      justifyContent: "center",
      paddingTop: 12,
      paddingBottom: 20,
      paddingHorizontal: 20,
    },
    art: { width: "100%" },
    copy: { alignItems: "center", marginTop: 24, minHeight: 106 },
    title: {
      color: theme.text,
      fontFamily: theme.font.displayStrong,
      fontSize: 30,
      lineHeight: 36,
      letterSpacing: -0.9,
      textAlign: "center",
    },
    body: {
      color: theme.textMuted,
      fontFamily: theme.font.body,
      fontSize: 16,
      lineHeight: 23,
      textAlign: "center",
      marginTop: 10,
      maxWidth: 290,
    },
    controls: { flexDirection: "row", alignItems: "center", paddingHorizontal: 22, paddingVertical: 18 },
    start: { flex: 1, alignItems: "flex-start" },
    end: { flex: 1, alignItems: "flex-end" },
    skip: { justifyContent: "center", minWidth: 64, minHeight: 50, paddingLeft: 6 },
    skipText: { color: theme.textMuted, fontFamily: theme.font.semibold, fontSize: 16 },
    dots: { flexDirection: "row", gap: 7, alignItems: "center" },
    dot: { height: 9, width: 9, backgroundColor: theme.brand, opacity: 0.32, borderRadius: 4.5 },
    activeDot: { backgroundColor: theme.accentText, opacity: 1 },
    next: {
      backgroundColor: theme.deepBrand,
      borderRadius: 25,
      flexDirection: "row",
      gap: 8,
      justifyContent: "center",
      alignItems: "center",
      minHeight: 50,
      paddingVertical: 10,
      paddingHorizontal: 18,
    },
    nextText: { color: "#FFF", fontFamily: theme.font.semibold, fontSize: 16, flexShrink: 1 },
    pressed: { transform: [{ scale: 0.96 }] },
  });
