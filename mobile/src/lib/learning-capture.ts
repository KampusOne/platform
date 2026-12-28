import { useCallback, useId, useState } from "react";
import { useFocusEffect } from "expo-router";
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from "expo-screen-capture";

// A stacked route can stay mounted behind checkout or another lesson for hours.
// Each visible reader owns its own key and releases it when the viewer loses focus.
export function useLearningCapture(kind: "learning-document" | "tutorial-player", active: boolean) {
  const key = kind + useId();
  const [gate, setGate] = useState<"pending" | "ready" | "denied">("pending");
  useFocusEffect(useCallback(() => {
    if (!active) return;
    let focused = true;
    setGate("pending");
    // The Expo API marks its key before the native call completes, so a
    // rejection must never be interpreted as an already protected window.
    void preventScreenCaptureAsync(key).then(
      () => { if (focused) setGate("ready"); },
      () => { if (focused) setGate("denied"); },
    );
    return () => {
      focused = false;
      setGate("pending");
      void allowScreenCaptureAsync(key).catch(() => {});
    };
  }, [key, active]));
  return gate;
}
