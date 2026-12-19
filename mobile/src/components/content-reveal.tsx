import { useEffect, useRef, type ReactNode } from "react";
import { Animated, Easing, Platform, type StyleProp, type ViewStyle } from "react-native";
import { useReducedMotionPreference } from "./visual-system";

/** Use on content changes only. Reserve final layout and never hide cached content. */
export function ContentReveal({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotionPreference();
  const value = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) {
      value.setValue(1);
      return;
    }
    value.setValue(0);
    const effect = Animated.timing(value, {
      toValue: 1,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
      isInteraction: false,
    });
    effect.start();
    return () => effect.stop();
  }, [value, reduced]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: value.interpolate({ inputRange: [0, 1], outputRange: [0.76, 1] }),
          transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [5, 0] }) }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}
