import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { useActiveScreen } from "./use-active-screen";
import { startPulse, type Pulse, type Typist } from "./typing-pulse";

export function useTypingPulse(
  id: string,
  kind: "direct" | "legacy" | "circle",
  enabled: boolean,
  onChange?: () => void,
) {
  const active = useActiveScreen();
  const latest = useRef(onChange);
  latest.current = onChange;
  const pulse = useRef<ReturnType<typeof startPulse> | undefined>(undefined);
  const [typing, show] = useState<Typist[]>([]);
  useEffect(() => {
    show([]);
    if (!active || !enabled || !id) return;
    const p = startPulse(
      (value) =>
        api<Pulse>("/v1/live/pulse", {
          method: "POST",
          body: JSON.stringify({ kind, room: id, typing: value }),
          cache: "no-store",
          timeoutMs: 6500,
        }),
      show,
      () => latest.current?.(),
    );
    pulse.current = p;
    return () => {
      pulse.current = undefined;
      p.stop();
    };
  }, [active, enabled, id, kind]);
  const onTyping = useCallback((text: string) => pulse.current?.onTyping(text), []);
  return { typing, onTyping };
}
export function useGroupTyping(id: string, legacy: boolean, enabled: boolean, onChange?: () => void) {
  return useTypingPulse(id, legacy ? "legacy" : "circle", enabled, onChange);
}
