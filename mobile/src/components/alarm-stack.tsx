import { useRef, useEffect, useState, type ReactNode } from "react";
import { Animated, Easing, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useReducedMotionPreference } from "./visual-system";
import { useInk, type Glyph } from "./kira-design";
import { alarmCategories } from "@/src/lib/alarm-groups";

export function AlarmStack({
  category,
  count,
  detail,
  open,
  toggle,
  children,
  clear,
  mute,
  muted,
  disabled,
  selecting,
}: {
  category: (typeof alarmCategories)[number];
  count: number;
  detail: string;
  open: boolean;
  toggle: () => void;
  children: ReactNode;
  clear: () => void;
  selecting: boolean;
  mute?: (() => void) | undefined;
  muted: boolean;
  disabled: boolean;
}) {
  const { t, d, clay, ink, muted: sub, paper, line } = useInk(),
    reduced = useReducedMotionPreference();
  const [mounted, show] = useState(open),
    [height, measure] = useState(0);
  const progress = useRef(new Animated.Value(open ? 1 : 0)).current;
  const accent = (
    {
      REGULAR: ["#ffd5b4", "#fff0de", "#a33f24"],
      TIMETABLE: ["#d2e5fe", "#eff5ff", "#375b83"],
      EXAM: ["#f4d790", "#fff6dd", "#734910"],
      CALENDAR: ["#d3eadf", "#f0fbf4", "#26634d"],
    } as const
  )[category.id];
  useEffect(() => {
    if (open) show(true);
    if (reduced) {
      progress.setValue(open ? 1 : 0);
      show(open);
      return;
    }
    const a = Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: open ? 265 : 195,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    a.start(({ finished }) => {
      if (finished && !open) show(false);
    });
    return () => a.stop();
  }, [open, reduced, progress]);
  const tint = d ? accent[0] : accent[2];
  return (
    <View style={{ width: "100%", alignSelf: "center", maxWidth: 450, marginBottom: 20 }}>
      <View style={{ position: "relative" }}>
        {[2, 1].map((i) => (
          <Animated.View
            key={i}
            pointerEvents="none"
            style={{
              position: "absolute",
              left: i * 11,
              right: i * 11,
              height: 50,
              bottom: -i * 6,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: d ? "#ffffff24" : paper,
              backgroundColor: d ? accent[2] : accent[0],
              opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [i === 1 ? 0.7 : 0.43, 0] }),
            }}
          />
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={category.title + ", " + (selecting ? detail : count + " alarms")}
          onPress={toggle}
          style={({ pressed }) => ({ opacity: pressed ? 0.83 : 1 })}
        >
          <LinearGradient
            colors={d ? [accent[2] + "90", "#211e1c"] : [accent[0], accent[1]]}
            start={{ x: 0, y: 1 }}
            end={{ x: 1, y: 0 }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 15,
              paddingVertical: 17,
              borderRadius: 24,
              gap: 12,
              borderColor: d ? line : paper,
              borderWidth: 1,
            }}
          >
            <View
              style={{
                height: 44,
                width: 44,
                borderRadius: 16,
                justifyContent: "center",
                alignItems: "center",
                backgroundColor: d ? "#ffffff10" : "#ffffff99",
              }}
            >
              <Ionicons name={category.icon} size={23} color={tint} />
            </View>
            <View style={{ flex: 1, gap: 5 }}>
              <Text style={{ color: ink, fontFamily: t.font.displayStrong, fontSize: 17 }}>
                {category.title}
              </Text>
              <Text
                numberOfLines={2}
                style={{ color: d ? sub : tint, fontFamily: t.font.medium, fontSize: 12, lineHeight: 17 }}
              >
                {detail}
              </Text>
            </View>
            <Text style={{ color: tint, fontFamily: t.font.displayStrong, fontSize: 19 }}>{count}</Text>
            <Animated.View
              style={{
                transform: [
                  { rotate: progress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "180deg"] }) },
                ],
              }}
            >
              <Ionicons name="chevron-down" size={17} color={tint} />
            </Animated.View>
          </LinearGradient>
        </Pressable>
      </View>
      {(open || mounted) && (
        <Animated.View
          pointerEvents={open ? "auto" : "none"}
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? "auto" : "no-hide-descendants"}
          style={{
            overflow: "hidden",
            height: height ? Animated.multiply(progress, height) : undefined,
            transform:[{translateY:progress.interpolate({inputRange:[0,1],outputRange:[-12,0]})}],
            opacity: progress,
          }}
        >
          <View onLayout={(e) => measure(Math.ceil(e.nativeEvent.layout.height))} style={{ flexShrink: 0 }}>
            {selecting ? <View style={{ height: 12 }} /> : <View
              style={{
                flexDirection: "row",
                justifyContent: "flex-end",
                alignItems: "center",
                paddingHorizontal: 5,
                gap: 20,
              }}
            >
              {mute && (
                <Pressable
                  accessibilityRole="button"
                  disabled={disabled}
                  onPress={mute}
                  style={{ paddingVertical: 15 }}
                >
                  <Text style={{ color: clay, fontFamily: t.font.semibold, fontSize: 13 }}>
                    {muted ? "Resume today" : "Mute today"}
                  </Text>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={"Clear " + category.title}
                disabled={disabled}
                onPress={clear}
                style={{ paddingVertical: 15 }}
              >
                <Text style={{ color: clay, fontFamily: t.font.semibold, fontSize: 13 }}>Clear group</Text>
              </Pressable>
            </View>}
            {children}
          </View>
        </Animated.View>
      )}
    </View>
  );
}

export function AlarmTools({
  add,
  permission,
  choose,
  disabled,
}: {
  add: () => void;
  permission?: (() => void) | undefined;
  choose: () => void;
  disabled: boolean;
}) {
  const { t, clay, pale } = useInk();
  function action(title: string, icon: Glyph, press: () => void) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        disabled={disabled}
        onPress={press}
        style={({ pressed }) => ({
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          minWidth: 73,
          minHeight: 56,
          opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
        })}
      >
        <Ionicons name={icon} color={clay} size={21} />
        <Text style={{ fontSize: 11, fontFamily: t.font.semibold, color: clay }}>{title}</Text>
      </Pressable>
    );
  }
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        alignSelf: "center",
        gap: 13,
        marginVertical: 12,
      }}
    >
      {action("Import alarms", "download-outline", choose)}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Add alarm"
        disabled={disabled}
        onPress={add}
        style={({ pressed }) => ({
          borderRadius: 28,
          overflow: "hidden",
          opacity: disabled ? 0.5 : pressed ? 0.74 : 1,
          backgroundColor: pale,
        })}
      >
        <LinearGradient
          colors={["#c95935", "#96341d"]}
          style={{ width: 56, height: 56, justifyContent: "center", alignItems: "center" }}
        >
          <Ionicons name="add" size={29} color="#fff" />
        </LinearGradient>
      </Pressable>
      {permission && action("Permissions", "notifications-outline", permission)}
    </View>
  );
}
