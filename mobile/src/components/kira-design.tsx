import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { Animated, Easing, Pressable, Text, View, StyleSheet, type ViewStyle } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useAppearance } from "@/src/lib/appearance";
import { useReducedMotionPreference } from "./visual-system";

export type Glyph = ComponentProps<typeof Ionicons>["name"];
export function useInk() {
  const { theme: t, isDark: d } = useAppearance();
  return {
    t,
    d,
    paper: d ? "#000000" : "#ffffff",
    ink: d ? "#fff9f3" : "#241b17",
    muted: d ? "#c2b5ae" : "#736661",
    clay: d ? "#ffb38d" : "#a33f24",
    pale: d ? "#301b15" : "#fff0e7",
    soft: d ? "#181515" : "#faf6f2",
    line: d ? "#342b27" : "#eee5df",
  };
}
export function Reveal({
  children,
  delay = 0,
  still = false,
  style,
}: {
  children: ReactNode;
  delay?: number;
  /** Already on the screen, for example an answer that was read while it was written. */
  still?: boolean;
  style?: ViewStyle;
}) {
  const reduced = useReducedMotionPreference() || still;
  const v = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) {
      v.setValue(1);
      return;
    }
    const a = Animated.timing(v, {
      toValue: 1,
      duration: 360,
      delay,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    a.start();
    return () => a.stop();
  }, [v, reduced, delay]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: v,
          transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [13, 0] }) }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}
export function Bloom({ height = 350 }: { height?: number }) {
  const { paper, d } = useInk();
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", top: 0, left: 0, right: 0, height, overflow: "hidden" }}
    >
      <LinearGradient
        colors={d ? ["#130d0a", "#653120", "#ad5031"] : ["#fffcf9", "#ffdfc8", "#ee8959"]}
        start={{ x: 0, y: 0.45 }}
        end={{ x: 1, y: 0 }}
        style={StyleSheet.absoluteFill}
      />
      {[0, 1, 2, 3, 4, 5, 6].map((n) => (
        <View
          key={n}
          style={{
            position: "absolute",
            width: 356 + n * 34,
            height: 334 + n * 34,
            borderRadius: 300,
            right: -225 - n * 12,
            top: -123 - n * 21,
            borderWidth: 1,
            borderColor: d ? "#ffbc862e" : "#fff9f580",
            transform: [{ rotate: "-38deg" }],
          }}
        />
      ))}
      <LinearGradient
        colors={[paper + "00", paper + "8f", paper]}
        locations={[0, 0.56, 1]}
        style={StyleSheet.absoluteFill}
      />
    </View>
  );
}
export function KButton({
  onPress,
  label,
  icon,
  secondary = false,
  disabled = false,
  style,
}: {
  label: string;
  onPress: () => void;
  icon?: Glyph;
  secondary?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const { t, clay, pale } = useInk();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        {
          borderRadius: 17,
          overflow: "hidden",
          opacity: disabled ? 0.52 : pressed ? 0.81 : 1,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        },
        style,
      ]}
    >
      <LinearGradient
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        colors={secondary ? [pale, pale] : ["#c55c33", "#9b381f"]}
        style={{
          minHeight: 50,
          flexDirection: "row",
          justifyContent: "center",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 12,
        }}
      >
        {icon && <Ionicons name={icon} size={19} color={secondary ? clay : "#fff"} />}
        <Text style={{ fontFamily: t.font.semibold, fontSize: 14, color: secondary ? clay : "#fff" }}>
          {label}
        </Text>
      </LinearGradient>
    </Pressable>
  );
}
export function IconKey({
  icon,
  label,
  onPress,
  disabled = false,
  color,
}: {
  icon: Glyph;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  color?: string;
}) {
  const { ink, pale } = useInk();
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 22,
        backgroundColor: pressed ? pale : "transparent",
        opacity: disabled ? 0.4 : 1,
      })}
    >
      <Ionicons name={icon} size={22} color={color ?? ink} />
    </Pressable>
  );
}
const covers = [
  ["#dc7345", "#932d18"],
  ["#4e8b80", "#184842"],
  ["#9a735c", "#4d3025"],
  ["#62799a", "#304563"],
] as const;
export function Cover({ index = 0, big = false }: { index?: number; big?: boolean }) {
  const colors = covers[index % 4]!;
  return (
    <View
      style={{
        width: big ? 74 : 44,
        height: big ? 86 : 54,
        justifyContent: "center",
        alignItems: "center",
        transform: [{ rotate: big ? "11deg" : "0deg" }],
      }}
    >
      {big && (
        <View
          style={{
            backgroundColor: "#fdce99",
            borderWidth: 1,
            borderColor: "#e8ae7c",
            position: "absolute",
            right: 11,
            top: 9,
            width: 58,
            height: 74,
            borderRadius: 9,
            transform: [{ rotate: "-19deg" }],
          }}
        />
      )}
      <View
        style={{
          width: big ? 57 : 40,
          height: big ? 75 : 52,
          borderRadius: big ? 8 : 6,
          backgroundColor: "#fff6e8",
          borderWidth: 1,
          borderColor: colors[1],
          paddingBottom: 3,
        }}
      >
        <LinearGradient
          colors={colors}
          start={{ x: 1, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={{ flex: 1, borderRadius: big ? 7 : 5, overflow: "hidden" }}
        >
          <View
            style={{
              position: "absolute",
              left: 4,
              top: 0,
              bottom: 0,
              width: 2,
              backgroundColor: "#00000020",
            }}
          />
          <View
            style={{
              marginLeft: big ? 14 : 10,
              marginTop: big ? 13 : 10,
              width: "57%",
              height: 2,
              backgroundColor: "#fff5dd",
            }}
          />
          <View
            style={{
              marginLeft: big ? 14 : 10,
              marginTop: 4,
              width: "37%",
              height: 1.5,
              backgroundColor: "#ffe2bd",
            }}
          />
          {[0, 1, 2, 3].map((v) => (
            <View
              key={v}
              style={{
                borderWidth: 1,
                borderColor: "#ffdfb699",
                width: 55 + v * 11,
                height: 55 + v * 11,
                borderRadius: 54,
                position: "absolute",
                bottom: -44 - v * 5,
                right: -22 - v * 5,
              }}
            />
          ))}
        </LinearGradient>
      </View>
    </View>
  );
}
export function Wave({ playing = false, small = false }: { playing?: boolean; small?: boolean }) {
  const r = useReducedMotionPreference();
  const beat = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (r || !playing) return;
    const loop = Animated.loop(
      Animated.sequence(
        [1, 0].map((toValue) => Animated.timing(beat, { toValue, duration: 650, useNativeDriver: true })),
      ),
    );
    loop.start();
    return () => loop.stop();
  }, [r, playing, beat]);
  return (
    <View
      style={{
        flexDirection: "row",
        justifyContent: "center",
        alignItems: "center",
        gap: small ? 2 : 3,
        height: small ? 62 : 108,
      }}
    >
      {Array.from({ length: small ? 18 : 39 }, (_, i) => (
        <Animated.View
          key={i}
          style={{
            width: 3,
            borderRadius: 4,
            height: (small ? 11 : 16) + (small ? 34 : 63) * Math.abs(Math.sin(i * 0.71) * Math.cos(i * 0.22)),
            backgroundColor: i % 4 === 0 ? "#ffdcc2" : "#fff4e6",
            transform: [
              {
                scaleY: beat.interpolate({
                  inputRange: [0, 1],
                  outputRange: i % 3 === 0 ? [0.6, 1.25] : [1, 0.4],
                }),
              },
            ],
          }}
        />
      ))}
    </View>
  );
}
export function Welcome({
  name,
  study,
  open,
  suggest,
}: {
  name: string;
  study: boolean;
  open: () => void;
  suggest: (s: string) => void;
}) {
  const { t, d, clay, ink, soft } = useInk();
  const ideas: [Glyph, string, string][] = study
    ? [
        ["reader-outline", "Summarize notes", "Summarize the following material in clear points.\n"],
        ["bulb-outline", "Explain a topic", "Teach me step by step about "],
      ]
    : [
        ["bulb-outline", "Explain a topic", "Explain this with a worked example. "],
        ["reader-outline", "Summarize notes", "Summarize the main ideas in these notes.\n"],
        ["calendar-clear-outline", "Plan my classes", "Help me add a class to my timetable. "],
        ["alarm-outline", "Set a reminder", "Set an alarm for "],
      ];
  return (
    <View
      style={{ flexGrow: 1, justifyContent: "center", alignItems: "center", gap: 28, paddingVertical: 24 }}
    >
      <Reveal key={study ? "study" : "chat"}>
        <View style={{ alignItems: "center", gap: 7 }}>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={{
              color: ink,
              fontFamily: t.font.displayStrong,
              fontSize: 23,
              letterSpacing: -0.55,
              textAlign: "center",
            }}
          >
            Hey, {name}
          </Text>
          <Text
            style={{
              color: clay,
              fontFamily: t.font.calligraphy,
              fontSize: 24,
              lineHeight: 30,
              letterSpacing: -0.65,
              textAlign: "center",
            }}
          >
            {study ? "What are we studying today?" : "What’s on your mind today?"}
          </Text>
        </View>
      </Reveal>
      <View style={{ gap: 19, width: "100%", maxWidth: 368 }}>
        {study && (
          <Reveal delay={70}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open notebooks"
              onPress={open}
              style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1 })}
            >
              <LinearGradient
                colors={d ? ["#251812", "#532618"] : ["#fff1e5", "#ffcfab"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0.3 }}
                style={{
                  padding: 16,
                  paddingRight: 10,
                  flexDirection: "row",
                  gap: 8,
                  borderRadius: 24,
                  alignItems: "center",
                }}
              >
                <View style={{ flex: 1, gap: 6 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                    <Text style={{ color: ink, fontFamily: t.font.displayStrong, fontSize: 21 }}>
                      Notebooks
                    </Text>
                    <Ionicons name="arrow-forward" size={18} color={clay} />
                  </View>
                  <Text
                    style={{
                      fontFamily: t.font.body,
                      fontSize: 13,
                      lineHeight: 19,
                      color: d ? "#ffdfce" : "#634334",
                    }}
                  >
                    Turn your sources into audio, flashcards and reports.
                  </Text>
                </View>
                <Cover big />
              </LinearGradient>
            </Pressable>
          </Reveal>
        )}
        <Reveal delay={90}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 9, justifyContent: "center" }}>
            {ideas.map(([icon, label, prompt]) => (
              <Pressable
                key={label}
                accessibilityRole="button"
                onPress={() => suggest(prompt)}
                style={({ pressed }) => ({
                  minHeight: 45,
                  borderRadius: 21,
                  paddingHorizontal: 12,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  backgroundColor: pressed ? (d ? "#392018" : "#ffebd9") : soft,
                })}
              >
                <Ionicons name={icon} color={clay} size={17} />
                <Text style={{ color: ink, fontSize: 12, fontFamily: t.font.medium }}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </Reveal>
      </View>
    </View>
  );
}

export function KiraSwitch({
  study,
  disabled,
  choose,
}: {
  study: boolean;
  disabled: boolean;
  choose: (mode: "ask" | "study") => void;
}) {
  const { t, ink, paper, line } = useInk(),
    reduced = useReducedMotionPreference();
  const x = useRef(new Animated.Value(study ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) {
      x.setValue(study ? 1 : 0);
      return;
    }
    const a = Animated.spring(x, {
      toValue: study ? 1 : 0,
      damping: 22,
      stiffness: 245,
      mass: 0.78,
      useNativeDriver: true,
    });
    a.start();
    return () => a.stop();
  }, [x, study, reduced]);
  return (
    <View
      style={{
        alignSelf: "center",
        marginTop: 3,
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 3,
        backgroundColor: paper + "df",
        borderWidth: 1,
        borderColor: line,
        borderRadius: 25,
      }}
    >
      <Animated.View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: 3,
          width: 84,
          top: 3,
          bottom: 3,
          borderRadius: 21,
          overflow: "hidden",
          transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, 84] }) }],
        }}
      >
        <LinearGradient
          colors={["#bc5130", "#9d391f"]}
          start={{ x: 0, y: 0.2 }}
          end={{ x: 1, y: 0.9 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      {(["ask", "study"] as const).map((v, i) => {
        const selected = study === Boolean(i);
        return (
          <Pressable
            key={v}
            accessibilityRole="tab"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => choose(v)}
            style={{ width: 84, minHeight: 44, justifyContent: "center", alignItems: "center" }}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={{ fontFamily: t.font.semibold, fontSize: 13, color: selected ? "white" : ink }}
            >
              {i ? "Study" : "Chat"}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function TypingBubble({ stop }: { stop?: (() => void) | undefined }) {
  const { clay } = useInk(),
    reduced = useReducedMotionPreference();
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    pulse.setValue(0);
    const a = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 980,
        easing: Easing.linear,
        isInteraction: false,
        useNativeDriver: true,
      }),
    );
    a.start();
    return () => a.stop();
  }, [pulse, reduced]);
  return (
    <View style={{ flexDirection: "row", gap: 9, alignItems: "center", alignSelf: "flex-start" }}>
      <View
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel="Kira is typing"
        style={{
          paddingHorizontal: 7,
          height: 34,
          borderRadius: 20,
          borderBottomLeftRadius: 5,
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
        }}
      >
        {[0, 1, 2].map((i) => (
          <Animated.View
            key={i}
            style={{
              width: 5,
              height: 5,
              borderRadius: 4,
              backgroundColor: clay,
              opacity: 0.89,
              transform: [
                {
                  translateY: reduced
                    ? 0
                    : pulse.interpolate({
                        inputRange: [0.02 + i * 0.14, 0.17 + i * 0.14, 0.32 + i * 0.14],
                        outputRange: [0, -6, 0],
                        extrapolate: "clamp",
                      }),
                },
              ],
            }}
          />
        ))}
      </View>
      {stop && <IconKey label="Stop waiting" icon="stop-circle-outline" onPress={stop} />}
    </View>
  );
}

export function WorkStatus({ label, stop }: { label: string; stop?: (() => void) | undefined }) {
  const { t, ink, d, clay } = useInk();
  const match = /Uploading (\d+)%/.exec(label);
  return (
    <LinearGradient
      colors={d ? ["#402116", "#201816"] : ["#ffe4cc", "#fff7f0"]}
      start={{ x: 0, y: 1 }} end={{ x: 1, y: 0 }}
      style={{ minHeight: 62, paddingHorizontal:16, paddingVertical:8, borderRadius:18, flexDirection:"row", alignItems:"center",gap:12 }}
    >
      <Ionicons name={match ? "cloud-upload-outline" : "reader-outline"} color={clay} size={22} />
      <Text
        accessibilityRole="progressbar" accessibilityLiveRegion="polite"
        accessibilityState={{busy:true}}
        accessibilityValue={match ? {now:Number(match[1]),min:0,max:100} : {text:label}}
        style={{flex:1,fontFamily:t.font.semibold,fontSize:14,lineHeight:20,color:ink}}
      >{label}</Text>
      {stop && <IconKey icon="stop-circle-outline" label="Stop waiting" onPress={stop} />}
    </LinearGradient>
  );
}

export function HistoryCover({ mode }: { mode: string }) {
  const [color, icon]: [string, Glyph] =
    mode === "study"
      ? ["#ad4728", "chatbubbles-outline"]
      : mode === "quiz"
        ? ["#89571c", "help-circle-outline"]
        : mode === "notes"
          ? ["#37577b", "create-outline"]
          : ["#296451", "reader-outline"];
  return (
    <LinearGradient
      start={{ x: 0, y: 1 }}
      end={{ x: 1, y: 0 }}
      colors={[color, color + "b9"]}
      style={{ height: 48, width: 45, alignItems: "center", justifyContent: "center", borderRadius: 15 }}
    >
      <Ionicons name={icon} size={22} color="white" />
    </LinearGradient>
  );
}
