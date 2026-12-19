import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Animated, Easing, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotionPreference } from "./visual-system";

/** Keep one video surface attached as the selection changes. */
export function VideoStage({ id, direction, style, children }: {
  id: string; direction: number; style: StyleProp<ViewStyle>; children: ReactNode;
}) {
  const previous = useRef(id);
  const entry = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotionPreference();
  useLayoutEffect(() => {
    if (previous.current === id || reduced) {
      previous.current = id;
      entry.setValue(0);
      return;
    }
    previous.current = id;
    entry.setValue(direction * 48);
    const movement = Animated.timing(entry, {
      toValue: 0, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true,
    });
    movement.start();
    return () => movement.stop();
  }, [id, direction, entry, reduced]);
  return <Animated.View style={[style, {transform: [{translateY: entry}]}]}>{children}</Animated.View>;
}
