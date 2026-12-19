import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useAppearance } from "@/src/lib/appearance";

export const topics = {
  All: "For you",
  Following: "Following",
  Update: "Updates",
  Event: "Events",
  Sports: "Sports",
  Opportunity: "Opportunities",
  Emergency: "Emergency",
} as const;
export type FeedTopic = keyof typeof topics;
const keys = Object.keys(topics) as FeedTopic[];

export function FeedTabs({
  selected,
  onSelect,
  reduced,
}: {
  selected: FeedTopic;
  onSelect: (value: FeedTopic) => void;
  reduced: boolean;
}) {
  const { theme } = useAppearance();
  const [menu, setMenu] = useState(false);
  const [slots, setSlots] = useState<Partial<Record<FeedTopic, { x: number; width: number }>>>({});
  const [width, setWidth] = useState(0);
  const scroller = useRef<ScrollView>(null);
  const left = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(1)).current;
  const ready = useRef(false);
  const slot = slots[selected];
  useEffect(() => {
    if (!slot || !width) return;
    const center = slot.x + slot.width / 2;
    const position = center - 50;
    const size = (slot.width - 12) / 100;
    scroller.current?.scrollTo({ x: Math.max(0, center - width / 2), animated: ready.current && !reduced });
    if (!ready.current || reduced) {
      ready.current = true;
      left.setValue(position);
      scale.setValue(size);
      return;
    }
    const config = {
      duration: 225,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
      isInteraction: false,
    };
    const transition = Animated.parallel([
      Animated.timing(left, { ...config, toValue: position }),
      Animated.timing(scale, { ...config, toValue: size }),
    ]);
    transition.start();
    return () => transition.stop();
  }, [slot, width, reduced, left, scale]);
  const choose = (key: FeedTopic) => {
    setMenu(false);
    onSelect(key);
  };
  return (
    <View style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        ref={scroller}
        keyboardShouldPersistTaps="handled"
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        contentContainerStyle={{ alignItems: "center" }}
      >
        {keys.map((key) => {
          const active = key === selected;
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityLabel={topics[key]}
              aria-selected={active}
              accessibilityState={{ selected: active, ...(active ? { expanded: menu } : {}) }}
              accessibilityHint={active ? "Choose a feed" : undefined}
              onPress={() => (active ? setMenu(true) : choose(key))}
              onLayout={(e) => {
                const { x, width } = e.nativeEvent.layout;
                setSlots((old) =>
                  old[key]?.x === x && old[key]?.width === width ? old : { ...old, [key]: { x, width } },
                );
              }}
              style={({ pressed }) => [styles.tab, pressed && { opacity: 0.65 }]}
            >
              <Text
                style={{
                  fontFamily: theme.font.bold,
                  color: active ? theme.accentText : theme.textMuted,
                  fontSize: 15,
                  letterSpacing: -0.3,
                }}
              >
                {topics[key]}
              </Text>
              {active && (
                <Ionicons name={menu ? "chevron-up" : "chevron-down"} color={theme.accentText} size={15} />
              )}
            </Pressable>
          );
        })}
        {slot && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.line,
              { backgroundColor: theme.brand, transform: [{ translateX: left }, { scaleX: scale }] },
            ]}
          />
        )}
      </ScrollView>
      <Modal
        visible={menu}
        transparent
        animationType={reduced ? "none" : "fade"}
        onRequestClose={() => setMenu(false)}
      >
        <View style={styles.overlay}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close feed options"
            style={StyleSheet.absoluteFill}
            onPress={() => setMenu(false)}
          />
          <View style={[styles.menu, { backgroundColor: theme.surfaceRaised }]}>
            {keys.map((key) => (
              <Pressable
                key={key}
                onPress={() => choose(key)}
                accessibilityRole="button"
                style={styles.option}
              >
                <Text
                  style={{
                    fontFamily: theme.font.semibold,
                    fontSize: 16,
                    color: selected === key ? theme.accentText : theme.text,
                  }}
                >
                  {topics[key]}
                </Text>
                {selected === key && <Ionicons name="checkmark" size={20} color={theme.accentText} />}
              </Pressable>
            ))}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  tab: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 14,
  },
  line: { position: "absolute", left: 0, bottom: 0, width: 100, height: 2.8, borderRadius: 3 },
  overlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.32)", justifyContent: "center", padding: 25 },
  menu: {
    borderRadius: 23,
    paddingVertical: 9,
    paddingHorizontal: 20,
    maxWidth: 400,
    width: "100%",
    alignSelf: "center",
  },
  option: { minHeight: 48, flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
});
