import { createContext, useContext, useState } from "react";
import { Animated, View } from "react-native";
import type { CellRendererProps } from "@react-native/virtualized-lists";
import type { SocialFeedPost } from "@/src/lib/feed-social";

export const FeedMotion = createContext<{
  scroll: Animated.Value;
  height: number;
  reduced: boolean;
} | null>(null);

// A list cell knows its position in the whole list, even with variable-height
// media. Keep its measured box stationary while the post inside eases into view.
export function FeedCell({ children, style, onLayout, onFocusCapture }: CellRendererProps<SocialFeedPost>) {
  const motion = useContext(FeedMotion);
  const [y, setY] = useState(0);
  const start = y - (motion?.height ?? 0);
  const animated = motion && !motion.reduced && motion.height > 0 && start > -110;
  const translateY = animated
    ? motion.scroll.interpolate({
        inputRange: [start, start + 108],
        outputRange: [10, 0],
        extrapolate: "clamp",
      })
    : null;
  return (
    <View
      style={style}
      {...{ onFocusCapture }}
      onLayout={(event) => {
        onLayout?.(event);
        setY(event.nativeEvent.layout.y);
      }}
    >
      {/* A recycled or remeasured row must always show the original colours. */}
      <Animated.View style={translateY ? { transform: [{ translateY }] } : undefined}>
        {children}
      </Animated.View>
    </View>
  );
}
