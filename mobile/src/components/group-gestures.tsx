import { createContext, useContext, useRef, useEffect, useMemo, type ReactNode } from "react";
import { Animated, PanResponder, View, Text, Pressable } from "react-native";
import { selectionAsync } from "@/src/lib/haptics";

import { KiraMark } from "./kira-mark";
import { ProfileAvatar } from "./profile-avatar";
export const ReducedGroupMotion = createContext(false);
import { useCampus, row } from "./campus-ui";
import { SkeletonBlock } from "./skeleton";

export const stickers = ["🫡", "🥳", "🫶🏽", "🤣", "🙌🏿", "🤝🏾", "💯", "🔥", "🎓", "😭", "👀", "🫂"];
export const reactions = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥"];

// Claim a drag only after it is clearly horizontal. This leaves vertical lists
// and taps on attachments, poll choices, links and avatars alone.
export function SwipeReply({
  disabled = false,
  onReply,
  children,
}: {
  disabled?: boolean;
  onReply: () => void;
  children: ReactNode;
}) {
  const reduced = useContext(ReducedGroupMotion);
  const offset = useRef(new Animated.Value(0)).current;
  const crossed = useRef(false);
  const current = useRef({ disabled, onReply });
  current.current = { disabled, onReply };
  const responder = useMemo(() => {
    const reset = () => {
      crossed.current = false;
      if (reduced) offset.setValue(0);
      else Animated.spring(offset, { toValue: 0, damping: 19, stiffness: 210, useNativeDriver: true }).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) =>
        !current.current.disabled && Math.abs(g.dx) > 13 && Math.abs(g.dx) > 1.65 * Math.abs(g.dy),
      onPanResponderGrant: () => offset.stopAnimation(),
      onPanResponderMove: (_, g) => {
        if (!reduced) offset.setValue(Math.max(-68, Math.min(68, g.dx * 0.78)));
        if (!crossed.current && Math.abs(g.dx) > 57) {
          crossed.current = true;
          void selectionAsync();
        }
        if (Math.abs(g.dx) < 38) crossed.current = false;
      },
      onPanResponderRelease: () => {
        if (crossed.current && !current.current.disabled) current.current.onReply();
        reset();
      },
      onPanResponderTerminate: reset,
    });
  }, [offset, reduced]);
  return (
    <Animated.View {...responder.panHandlers} style={{ transform: [{ translateX: offset }] }}>
      {children}
    </Animated.View>
  );
}
export function GroupKiraAvatar() {
  const { pale, clay } = useCampus();
  return <View accessible accessibilityLabel="Kira" style={{width:28,height:28,borderRadius:14,alignItems:"center",justifyContent:"center",backgroundColor:pale}}><KiraMark size={19} color={clay}/></View>;
}
export function GroupTyping({
  actor,
  kira,
}: {
  actor?: { display_name: string; avatar_url?: string | null | undefined };
  kira?: boolean;
}) {
  const reduced = useContext(ReducedGroupMotion),
    { sub, muted } = useCampus();
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const wave = Animated.loop(Animated.timing(phase, { toValue: 4, duration: 1140, useNativeDriver: true }));
    wave.start();
    return () => wave.stop();
  }, [phase, reduced]);
  return (
    <View
      accessible
      accessibilityLabel={(actor?.display_name || "Kira") + " is typing"}
      style={{ ...row, paddingHorizontal: 15, paddingVertical: 5, gap: 7 }}
    >
      {kira && <><GroupKiraAvatar/><Text style={sub}>Kira</Text></>}
      {!kira && <ProfileAvatar name={actor?.display_name || "Member"} imageUrl={actor?.avatar_url} size={24} />}
      {actor && (
        <Text style={{ ...sub, flexShrink: 1, fontSize: 12 }} numberOfLines={1}>
          {actor.display_name}
        </Text>
      )}
      <View
        style={{
          ...row,
          borderRadius: 15,
          gap: 4,
          paddingHorizontal: 3,
          paddingVertical: 10,
          backgroundColor: "transparent",
        }}
      >
        {[0, 1, 2].map((i) => (
          <Animated.View
            key={i}
            style={{
              width: 5,
              height: 5,
              borderRadius: 3,
              backgroundColor: muted,
              transform: [
                {
                  translateY: phase.interpolate({
                    inputRange: [i, i + 1, i + 2],
                    outputRange: [0, -4, 0],
                    extrapolate: "clamp",
                  }),
                },
              ],
            }}
          />
        ))}
      </View>
    </View>
  );
}
export function GroupSkeleton() {
  return (
    <View
      accessibilityLabel="Opening group"
      accessibilityState={{ busy: true }}
      style={{ flex: 1, justifyContent: "flex-end", gap: 16, padding: 16 }}
    >
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ gap: 9 }}>
          <View style={row}>
            <SkeletonBlock width={32} height={32} radius={16} />
            <SkeletonBlock width="35%" />
          </View>
          <SkeletonBlock width="94%" height={11} />
          <SkeletonBlock width={i === 1 ? "72%" : "46%"} height={11} />
          <SkeletonBlock width={88} height={22} radius={11} />
        </View>
      ))}
    </View>
  );
}
export function ReactionMenu({
  current,
  choose,
}: {
  current?: string | null | undefined;
  choose: (emoji: string | null) => void;
}) {
  const { pale } = useCampus();
  return (
    <View
      style={{
        ...row,
        alignSelf: "center",
        width: "100%",
        maxWidth: 350,
        gap: 0,
        flexWrap: "wrap",
        justifyContent: "center",
        paddingVertical: 4,
      }}
    >
      {reactions.map((icon) => (
        <Pressable
          key={icon}
          accessibilityRole="button"
          accessibilityLabel={current === icon ? "Remove reaction" : "React " + icon}
          accessibilityState={{ selected: current === icon }}
          onPress={() => {
            void selectionAsync();
            choose(current === icon ? null : icon);
          }}
          style={{
            width: "14.28%",
            maxWidth: 46,
            height: 44,
            backgroundColor: icon === current ? pale : "transparent",
            borderRadius: 22,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 22 }}>{icon}</Text>
        </Pressable>
      ))}
    </View>
  );
}
