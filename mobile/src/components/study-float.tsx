import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, PanResponder, Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { impactAsync, ImpactFeedbackStyle } from "@/src/lib/haptics";
import { useReducedMotionPreference } from "./visual-system";
import { KiraMark } from "./kira-mark";
import { useCampus } from "./campus-ui";

const side = 54,
  radius = side / 2;
const clamp = (n: number, max: number) => Math.max(0, Math.min(n, max - side));
export function StudyFloat({calculator=false}:{calculator?:boolean}) {
  const { clay, t } = useCampus();
  const [bounds, measure] = useState({ width: 0, height: 0 });
  const [dragging, drag] = useState(false),
    [hidden, hide] = useState(false),
    [caught, capture] = useState(false);
  const position = useRef(new Animated.ValueXY()).current,
    scale = useRef(new Animated.Value(1)).current;
  const reduced = useReducedMotionPreference();
  const { width, height } = bounds;
  const last = useRef({ x: 0, y: 0 }),
    start = useRef({ x: 0, y: 0 }),
    locked = useRef(false);
  useEffect(() => {
    last.current = { x: clamp(width - side - 18, width), y: clamp(height * 0.7 - (calculator ? side + 12 : 0), height) };
    position.setValue(last.current);
    drag(false);
    capture(false);
    locked.current = false;
    scale.setValue(1);
  }, [width, height, position, scale, calculator]);
  const responder = useMemo(() => {
    const reset = (revert: boolean) => {
      drag(false);
      if (!revert && locked.current) {
        if (reduced) {
          hide(true);
          return;
        }
        Animated.timing(scale, { toValue: 0, duration: 150, useNativeDriver: true }).start(({ finished }) => {
          if (finished) hide(true);
        });
        return;
      }
      locked.current = false;
      capture(false);
      scale.setValue(1);
      if (revert) last.current = start.current;
      if (reduced) position.setValue(last.current);
      else
        Animated.spring(position, {
          toValue: last.current,
          damping: 17,
          stiffness: 220,
          useNativeDriver: true,
        }).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => Math.hypot(g.dx, g.dy) > 4,
      onPanResponderGrant: () => {
        drag(true);
        start.current = last.current;
        position.stopAnimation();
      },
      onPanResponderMove: (_, g) => {
        const x = clamp(start.current.x + g.dx, width),
          y = clamp(start.current.y + g.dy, height);
        const tx = width / 2 - radius,
          ty = height - side - 26,
          d = Math.hypot(tx - x, ty - y);
        // Hysteresis keeps a steady finger from triggering a series of haptics.
        const inside = d < (locked.current ? 88 : 59);
        last.current = { x, y };
        if (locked.current !== inside) {
          capture(inside);
          locked.current = inside;
          if (inside) void impactAsync(ImpactFeedbackStyle.Medium);
          if (!reduced) Animated.spring(scale, { toValue: inside ? 0.68 : 1, useNativeDriver: true }).start();
        }
        const pull = inside ? 1 : reduced ? 0 : Math.max(0, (125 - d) / 125) ** 2;
        position.setValue({ x: x + (tx - x) * pull, y: y + (ty - y) * pull });
      },
      onPanResponderRelease: () => reset(false),
      onPanResponderTerminate: () => reset(true),
    });
  }, [width, height, position, scale, reduced]);
  if (hidden) return null;
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", inset: 0 }}
      onLayout={({ nativeEvent: { layout } }) => {
        if (width !== layout.width || height !== layout.height) measure(layout);
      }}
    >
      {dragging && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            bottom: 26,
            alignSelf: "center",
            alignItems: "center",
            justifyContent: "center",
            width: side,
            height: side,
            borderRadius: radius,
            backgroundColor: caught ? t.error : t.text,
            transform: [{ scale: caught ? 1.26 : 1 }],
          }}
        >
          <Ionicons name="close" size={27} color={t.canvas} />
        </View>
      )}
      {!!width && (
        <Animated.View
          {...responder.panHandlers}
          style={{ position: "absolute", transform: [...position.getTranslateTransform(), { scale }] }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={calculator?"Open scientific calculator":"Open Kira privately"}
            accessibilityHint="Drag to the cross to hide for this session"
            accessibilityActions={[{ name: "dismiss", label: calculator?"Hide calculator":"Hide Kira" }]}
            onAccessibilityAction={(e) => {
              if (e.nativeEvent.actionName === "dismiss") hide(true);
            }}
            onPress={() => router.push(calculator?"/calculator":"/ai")}
            style={{
              width: side,
              height: side,
              borderRadius: radius,
              backgroundColor: calculator?t.text:clay,
              alignItems: "center",
              justifyContent: "center",
              elevation: 5,
              shadowColor: "#3e180f",
              shadowOpacity: 0.19,
              shadowRadius: 8,
              shadowOffset: { width: 0, height: 4 },
            }}
          >
            {calculator?<Ionicons name="calculator-outline" size={26} color={t.canvas}/>:<KiraMark size={29} color={t.canvas} />}
          </Pressable>
        </Animated.View>
      )}
    </View>
  );
}
