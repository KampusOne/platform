import { useRef } from "react";
import { View, type GestureResponderEvent } from "react-native";
import { boundedTime, playbackTime } from "@/src/lib/learning-playback";

export type VideoTimelineProps = {
  duration: number;
  value: number;
  buffered?: number | undefined;
  onPreview: (seconds: number | null) => void;
  onSeek: (seconds: number) => void;
};

// The same touch target handles taps and dragging. Native seek bars can emit
// a change for each programmatic time update while a drag is in progress.
export function VideoTimeline({ duration, value, buffered, onPreview, onSeek }: VideoTimelineProps) {
  const width = useRef(0);
  const canSeek = duration > 0 && Number.isFinite(duration);
  const fraction = canSeek ? boundedTime(value, duration) / duration : 0;
  const bufferFraction = canSeek ? boundedTime(buffered ?? 0, duration) / duration : 0;
  const left = useRef(0);
  const time = (event: GestureResponderEvent) => {
    const { pageX, locationX } = event.nativeEvent;
    const x = Number.isFinite(pageX) ? pageX - left.current : locationX;
    return boundedTime((x / width.current) * duration, duration);
  };
  return <View collapsable={false} accessible accessibilityRole="adjustable" accessibilityLabel="Video position"
    accessibilityState={{ disabled: !canSeek }}
    accessibilityValue={{ min: 0, max: duration, now: value, text: playbackTime(value) }}
    accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
    onAccessibilityAction={({nativeEvent}) => {
      if (canSeek) onSeek(boundedTime(value + (nativeEvent.actionName === 'increment' ? 5 : -5), duration));
    }}
    onLayout={({nativeEvent}) => { width.current = nativeEvent.layout.width; }}
    onStartShouldSetResponder={() => canSeek && width.current > 0}
    onResponderTerminationRequest={() => false}
    onResponderGrant={event => {
      left.current = event.nativeEvent.pageX - event.nativeEvent.locationX;
      onPreview(time(event));
      return true;
    }}
    onResponderMove={event => onPreview(time(event))}
    onResponderRelease={event => { onPreview(null); if (canSeek) onSeek(time(event)); }}
    onResponderTerminate={() => onPreview(null)}
    style={{ width: "100%", height: 44, justifyContent: "center" }}>
    <View pointerEvents="none" style={{ height: 3, backgroundColor: "#FFFFFF56", borderRadius: 2 }}>
      <View style={{ position: "absolute", width: `${bufferFraction * 100}%`, height: 3, backgroundColor: "#FFFFFF99", borderRadius: 2 }} />
      <View style={{ width: `${fraction * 100}%`, height: 3, backgroundColor: "white", borderRadius: 2 }} />
      <View style={{ position: "absolute", top: -4, left: `${fraction * 100}%`, marginLeft: -5.5, width: 11, height: 11, borderRadius: 6, backgroundColor: "white" }} />
    </View>
  </View>;
}
