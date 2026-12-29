import { type ReactNode, useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, View, Text, type GestureResponderEvent } from "react-native";
import { seekBurst, type SeekBurst } from "@/src/lib/learning-playback";

type Controls = {
  children?: ReactNode;
  position: number;
  duration: number;
  playing: boolean;
  rate: number;
  onSeek: (seconds: number) => void;
  onRate: (rate: number) => void;
  onTap: () => void;
  sample?: () => { position: number; duration: number };
  onSwipeDown?: () => void;
  onSwipeUp?: () => void;
  /** Inline feed videos sit inside horizontal and vertical native scroll views. */
  allowParentScroll?: boolean;
};
export function LessonGestures(props: Controls) {
  const latest = useRef(props);
  latest.current = props;
  const width = useRef(1),
    start = useRef<{ x: number; y: number; side: -1 | 1 } | null>(null);
  const taps = useRef<SeekBurst | null>(null),
    held = useRef<number | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    single = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    fade = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [message, show] = useState("");
  function endHold() {
    clearTimeout(hold.current);
    if (held.current !== null) {
      latest.current.onRate(held.current);
      held.current = null;
      return true;
    }
    return false;
  }
  useEffect(
    () => () => {
      clearTimeout(single.current);
      clearTimeout(fade.current);
      endHold();
    },
    [],
  );
  function begin(e: GestureResponderEvent) {
    clearTimeout(hold.current);
    const { pageX: x, pageY: y, locationX } = e.nativeEvent;
    start.current = { x, y, side: locationX < width.current / 2 ? -1 : 1 };
    clearTimeout(single.current);
    hold.current = setTimeout(() => {
      if (!start.current || !latest.current.playing) return;
      clearTimeout(fade.current);
      held.current = latest.current.rate;
      latest.current.onRate(2);
      show("2×");
    }, 370);
  }
  function move(e: GestureResponderEvent) {
    const p = start.current;
    if (!p) return;
    const dx = e.nativeEvent.pageX - p.x,
      dy = e.nativeEvent.pageY - p.y;
    if (Math.hypot(dx, dy) > 12) clearTimeout(hold.current);
  }
  function finish(e: GestureResponderEvent, cancel = false) {
    const p = start.current;
    start.current = null;
    const fast = endHold();
    if (fast) {
      show("");
      taps.current = null;
    }
    if (!p || cancel) { taps.current = null; return; }
    const dx = e.nativeEvent.pageX - p.x,
      dy = e.nativeEvent.pageY - p.y;
    if (Math.abs(dy) >= 48 && Math.abs(dy) > Math.abs(dx) * 1.25) {
      taps.current = null;
      if (dy > 0) props.onSwipeDown?.();
      else props.onSwipeUp?.();
      return;
    }
    if (fast || Math.hypot(dx, dy) > 14) return;
    const clock = latest.current.sample?.() ?? latest.current;
    const action = seekBurst(taps.current, p.side, Date.now(), clock.position, clock.duration);
    taps.current = action;
    if (action.taps === 1) {
      single.current = setTimeout(() => {
        taps.current = null;
        latest.current.onTap();
      }, 312);
      return;
    }
    if (!clock.duration) { taps.current=null; latest.current.onTap(); return; }
    latest.current.onSeek(action.target);
    show((action.side === 1 ? "+" : "−") + Math.round(Math.abs(action.target - action.origin)) + " s");
    clearTimeout(fade.current);
    fade.current = setTimeout(() => show(""), 600);
  }
  const plane = (
    <View
      collapsable={false}
      style={{...StyleSheet.absoluteFill, ...(Platform.OS === "web" && !props.allowParentScroll ? {touchAction: "none"} : {})}}
      onLayout={(e) => (width.current = e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(e) => { begin(e); return !props.allowParentScroll; }}
      onResponderMove={move}
      onResponderRelease={(e) => finish(e)}
      onResponderTerminate={(e) => finish(e, true)}
      onResponderTerminationRequest={() => !!props.allowParentScroll || (!props.onSwipeDown && !props.onSwipeUp)}
    >
      {!!message && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: "14%",
            zIndex: 3,
            alignSelf: "center",
            borderRadius: 16,
            paddingVertical: 7,
            paddingHorizontal: 14,
            backgroundColor: "#121112DA",
          }}
        >
          <Text accessibilityLiveRegion="polite" style={{ fontSize: 15, fontWeight: "600", color: "#fff" }}>
            {message}
          </Text>
        </View>
      )}
    </View>
  );
  // Keep the responder off the controls' ancestor chain on Android.
  return props.children ? (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { zIndex: 1 }]}>
      {plane}
      {props.children}
    </View>
  ) : plane;
}
