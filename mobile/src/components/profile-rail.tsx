import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Image, Pressable, StyleSheet, Text, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { useAppearance } from "@/src/lib/appearance";
import { useReducedMotionPreference } from "./visual-system";

export function useProfileRail(scope: string) {
  const pull = useRef(new Animated.Value(0)).current;
  const measuredScope = useRef(scope);
  const threshold = useRef(Infinity);
  const lastOffset = useRef(0);
  const lastState = useRef(false);
  const [collapsed, setCollapsed] = useState(false);
  const update = useCallback(() => {
    const next = lastOffset.current >= threshold.current;
    if (next !== lastState.current) {
      lastState.current = next;
      setCollapsed(next);
    }
  }, []);
  useEffect(() => {
    if (measuredScope.current === scope) return;
    measuredScope.current = scope;
    lastOffset.current = 0;
    threshold.current = Infinity;
    update();
  }, [scope, update]);
  const measure = useCallback((event: LayoutChangeEvent) => {
    if (measuredScope.current !== scope) lastOffset.current = 0;
    measuredScope.current = scope;
    threshold.current = Math.max(110, event.nativeEvent.layout.height - 54);
    update();
  }, [scope, update]);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const y = event.nativeEvent.contentOffset.y;
    if (lastOffset.current < 0 || y < 0) pull.setValue(Math.min(1, Math.max(0, -y / 72)));
    lastOffset.current = y;
    update();
  }, [pull, update]);
  return { collapsed, measure, onScroll, pull };
}

/** Buttons float over the cover. Identity fades in once the bio has left the viewport. */
export function ProfileRail({ collapsed, name, caption, cover, onBack, onShare, menu, settings }: {
  collapsed: boolean; name: string; caption?: string; cover?: string | null | undefined;
  onBack?: () => void; onShare?: (() => void) | undefined; menu?: ReactNode; settings?: () => void;
}) {
  const { theme, isDark } = useAppearance();
  const reduced = useReducedMotionPreference();
  const reveal = useRef(new Animated.Value(collapsed ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) { reveal.setValue(collapsed ? 1 : 0); return; }
    const animation = Animated.timing(reveal, { toValue: collapsed ? 1 : 0, duration: 170, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [collapsed, reduced, reveal]);
  const button = (label: string, icon: keyof typeof Ionicons.glyphMap, action: () => void) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={action}
      style={({pressed}) => [s.button, pressed && {opacity: 0.74}]}>
      <Ionicons name={icon} size={21} color="white" />
    </Pressable>;
  return <View pointerEvents="box-none" style={s.bar}>
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: reveal, overflow: "hidden", backgroundColor: isDark ? "#211918" : "#A7482D" }]} pointerEvents="none">
      {cover && <Image accessible={false} blurRadius={14} source={{uri: cover}} resizeMode="cover" style={StyleSheet.absoluteFill} />}
      <LinearGradient colors={cover ? ["#151211AF","#1E130D99"] : ["#35150565","#37160745"]}
        start={{x:0,y:0}} end={{x:1,y:1}} style={StyleSheet.absoluteFill} />
    </Animated.View>
    {onBack && button("Go back", "arrow-back", onBack)}
    <Animated.View pointerEvents="none" accessibilityElementsHidden={!collapsed}
      importantForAccessibility={collapsed ? "auto" : "no-hide-descendants"}
      style={{ flex: 1, minWidth: 0, opacity: reveal, transform: [{translateY: reveal.interpolate({ inputRange: [0,1], outputRange: [reduced ? 0 : 7,0] })}] }}>
      <Text accessibilityRole="header" numberOfLines={1} style={{ color: "white", fontFamily: theme.font.bold, fontSize: 16 }}>{name}</Text>
      {!!caption && <Text numberOfLines={1} style={{ color: "#FFFFFFE3", fontFamily: theme.font.medium, fontSize: 11 }}>{caption}</Text>}
    </Animated.View>
    {onShare && button(settings ? "Share your public profile" : "Share this profile", "share-outline", onShare)}
    {settings && button("Open settings", "settings-outline", settings)}
    {menu}
  </View>;
}
const s = StyleSheet.create({
  bar: { position: "absolute", left: 0, right: 0, top: 0, zIndex: 8, height: 58, paddingHorizontal: 12,
    flexDirection: "row", alignItems: "center", gap: 8 },
  button: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: "#130D0A78" },
});

/** A soft-focus copy of the actual cover comes forward while refreshing.
 * Keep the original mounted, so its cached image and tap target stay intact. */
export function ProfileRefresh({ active, cover, pull }: {
  active: boolean;
  cover?: string | null | undefined;
  pull: Animated.Value;
}) {
  const reduced = useReducedMotionPreference();
  const fade = useRef(new Animated.Value(0)).current;
  const [show, setShow] = useState(active);
  useEffect(() => {
    if (reduced) return;
    if (active) setShow(true);
    const transition = Animated.timing(fade, {
      toValue: active ? 1 : 0, duration: active ? 110 : 280, useNativeDriver: true,
    });
    transition.start(({finished}) => { if (finished && !active) setShow(false); });
    return () => transition.stop();
  }, [active, fade, reduced]);
  if (reduced) return null;
  const amount = Animated.add(fade, pull).interpolate({inputRange:[0,1],outputRange:[0,1],extrapolate:"clamp"});
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
    opacity: amount, transform: [{ scale: amount.interpolate({ inputRange: [0,1], outputRange: [1,1.12] }) }],
  }]}>
    {show && !!cover && <Image accessible={false} source={{uri:cover}} blurRadius={12} style={StyleSheet.absoluteFill}/>}
    <LinearGradient colors={["#FFFFFF24","#FFF1E892"]} style={StyleSheet.absoluteFill}/>
  </Animated.View>;
}
