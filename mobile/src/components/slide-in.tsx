import { useEffect, useRef, type ReactNode } from "react";
import { useStartup } from "@/src/lib/startup";
import { Animated, Easing } from "react-native";

// Animate only opacity and position so the card occupies its final space while entering.
export function SlideIn({
  children,
  from,
  reduced,
  delay = 0,
}: {
  children: ReactNode;
  from: number;
  reduced: boolean;
  delay?: number;
}) {
  const { introFinished } = useStartup();
  const progress = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) {
      progress.setValue(1);
      return;
    }
    if (!introFinished) return;
    const animation = Animated.timing(progress, {
      delay,
      duration: 420,
      toValue: 1,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [delay, introFinished, progress, reduced]);
  return (
    <Animated.View
      style={{
        opacity: progress,
        transform: [
          {
            translateX: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [from, 0],
            }),
          },
        ],
      }}
    >
      {children}
    </Animated.View>
  );
}
