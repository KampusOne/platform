import { useEffect, useRef } from "react";
import { Animated, Text, View, useWindowDimensions } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useReducedMotionPreference } from "./visual-system";
import { useCampus, row } from "./campus-ui";
const segments = ["abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg"];
function Digit({ value, color, w }: { value: string; color: string; w: number }) {
  const s = w * 0.155,
    h = w * 1.78;
  return (
    <View style={{ width: w, height: h }}>
      {["a", "b", "c", "d", "e", "f", "g"].map((key, i) => {
        const horiz = i === 0 || i === 3 || i === 6;
        const y =
          i === 0
            ? 0
            : i === 3
              ? h - s
              : i === 6
                ? (h - s) / 2
                : i === 1 || i === 5
                  ? s * 0.65
                  : h / 2 + s * 0.2;
        return (
          <View
            key={key}
            style={{
              position: "absolute",
              left: horiz ? s * 0.65 : i === 1 || i === 2 ? w - s : 0,
              top: y,
              width: horiz ? w - s * 1.3 : s,
              height: horiz ? s : h * 0.5 - s * 0.85,
              borderRadius: s * 0.42,
              backgroundColor: color,
              opacity: segments[Number(value)]?.includes(key) ? 1 : 0.085,
            }}
          />
        );
      })}
    </View>
  );
}
export function ExamDigits({
  days,
  hours,
  minutes,
  urgent,
  caption,
}: {
  days: number;
  hours: number;
  minutes: number;
  urgent: boolean;
  caption: string | null;
}) {
  const { t } = useCampus(),
    reduced = useReducedMotionPreference(),
    fade = useRef(new Animated.Value(1)).current;
  const { width } = useWindowDimensions(),
    color = urgent ? "#ff6868" : "#ffd6ad";
  const groups = [days, hours, minutes].map((n) => String(n).padStart(2, "0"));
  const w = Math.min(38, Math.max(11, (width - 153) / (groups[0]!.length + 4)));
  useEffect(() => {
    if (!urgent || reduced) return;
    const pulse = Animated.loop(
      Animated.sequence(
        [0.79, 1].map((toValue) =>
          Animated.timing(fade, { toValue, duration: 880, useNativeDriver: true, isInteraction: false }),
        ),
      ),
    );
    pulse.start();
    return () => {
      pulse.stop();
      fade.setValue(1);
    };
  }, [urgent, reduced, fade]);
  return (
    <LinearGradient
      colors={urgent ? ["#411f23", "#25181b"] : ["#432820", "#211916"]}
      style={{ borderRadius: 28, paddingVertical: 28, alignItems: "center", gap: 25 }}
      accessible
      accessibilityLabel={
        (caption ?? "Exams begin in") + " " + days + " days " + hours + " hours " + minutes + " minutes"
      }
    >
      {caption && (
        <View style={row}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />
          <Text style={{ fontFamily: t.font.semibold, color: "#ffede0", letterSpacing: 1.7, fontSize: 11 }}>
            {caption.toUpperCase()}
          </Text>
        </View>
      )}
      <Animated.View style={{ ...row, opacity: fade, alignItems: "flex-start", gap: 7 }}>
        {groups.map((value, i) => (
          <View key={i} style={{ ...row, alignItems: "flex-start", gap: 7 }}>
            {i !== 0 && (
              <View style={{ height: w * 1.78, gap: w * 0.43, justifyContent: "center" }}>
                {[0, 1].map((j) => (
                  <View
                    key={j}
                    style={{ width: w * 0.18, height: w * 0.18, borderRadius: 6, backgroundColor: color }}
                  />
                ))}
              </View>
            )}
            <View style={{ alignItems: "center", gap: 13 }}>
              <View style={{ ...row, gap: 4 }}>
                {value.split("").map((v, k) => (
                  <Digit key={k} value={v} color={color} w={w} />
                ))}
              </View>
              <Text style={{ color: "#dbc1b4", fontSize: 10, letterSpacing: 1, fontFamily: t.font.semibold }}>
                {["DAYS", "HOURS", "MINS"][i]}
              </Text>
            </View>
          </View>
        ))}
      </Animated.View>
    </LinearGradient>
  );
}
