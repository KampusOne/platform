import { useCallback, useRef, useState } from "react";
import { Animated, Platform, type GestureResponderEvent } from "react-native";
import { useFocusEffect } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "@/src/lib/api";
import { useLiveRefresh } from "@/src/lib/live-updates";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { inboxGroupsFromSources, inboxDay, isUpwardDrag, type JoinedGroup } from "@/src/lib/inbox-groups";
import { useReducedMotionPreference } from "./visual-system";

const seen = new Map<string, string>();

export function useInboxGreeting(scope: string) {
  const reduced = useReducedMotionPreference();
  const reveal = useRef(new Animated.Value(0)).current;
  const collapsed = useRef(false);
  const touch = useRef<{x: number; y: number} | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    const key = "k1.messages.greeting." + scope;
    const today = inboxDay(Date.now());
    collapsed.current = seen.get(key) === today;
    reveal.stopAnimation();
    reveal.setValue(0);
    if (scope && !collapsed.current) {
      void AsyncStorage.getItem(key).catch(() => null).then(previous => {
        if (!active) return;
        seen.set(key, today);
        if (previous === today) {
          collapsed.current = true;
          return;
        }
        if (!collapsed.current) reveal.setValue(1);
        void AsyncStorage.setItem(key, today).catch(() => {});
      });
    }
    return () => { active = false; touch.current = null; };
  }, [reveal, scope]));

  function collapse() {
    if (collapsed.current) return;
    collapsed.current = true;
    if (reduced) reveal.setValue(0);
    else Animated.timing(reveal, { toValue: 0, duration: 210, useNativeDriver: false }).start();
  }
  const handlers = {
    onTouchStart: ({ nativeEvent: e }: GestureResponderEvent) => {
      const point = e.touches?.[0] ?? e;
      touch.current = { x: point.pageX, y: point.pageY };
    },
    onTouchMove: ({ nativeEvent: e }: GestureResponderEvent) => {
      const point = e.touches?.[0] ?? e;
      const start = touch.current;
      if (start && isUpwardDrag(point.pageX - start.x, point.pageY - start.y)) collapse();
    },
    onTouchEnd: ({ nativeEvent: e }: GestureResponderEvent) => {
      const point = e.changedTouches?.[0] ?? e;
      const start = touch.current;
      if (start && isUpwardDrag(point.pageX - start.x, point.pageY - start.y)) collapse();
      touch.current = null;
    },
    ...(Platform.OS === "web" && { onWheel: (event: { deltaY: number }) => {
      if (event.deltaY > 0) collapse();
    } }),
  };
  return { reveal, handlers, collapse };
}

export function useInboxGroups(scope: string) {
  const token = useRef(0);
  const [state, setState] = useState<{scope: string; groups: JoinedGroup[]; error: boolean}>();
  const refresh = useCallback(async () => {
    if (!scope) return;
    const request = ++token.current;
    const revision = getDeviceCacheRevision();
    const options = { cache: "no-store" } as const;
    const parts = await Promise.allSettled([
      api<{groups: JoinedGroup[]}>("/v1/campus/circles?chat=false", options).then(r => r.groups),
      api<{groups: JoinedGroup[]}>("/v1/campus/circles?chat=true", options).then(r => r.groups),
      api<{rows: JoinedGroup[]}>("/v1/communities", options).then(r => r.rows),
    ]);
    if (request !== token.current || revision !== getDeviceCacheRevision()) return;
    setState({ scope, ...inboxGroupsFromSources(parts) });
  }, [scope]);
  useFocusEffect(useCallback(() => {
    void refresh();
    return () => { token.current++; };
  }, [refresh]));
  useLiveRefresh("/v1/campus/circles", refresh, 90_000);
  return { groups: state?.scope === scope ? state.groups : [], error: state?.scope === scope && state.error,
    loading: !!scope && state?.scope !== scope, refresh };
}
