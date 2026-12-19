import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppearance } from "@/src/lib/appearance";
import { canEditMessage, EDIT_WINDOW, inputHeight } from "@/src/lib/chat-layout";
import { KeyboardModal } from "./keyboard-viewport";
import { useReducedMotionPreference } from "./visual-system";
import { Action, row, useCampus } from "./campus-ui";

// A fixed, quiet texture beneath the list. The tiles don't move with scroll or rerender on typing.
const privateMotifs = [
  "book-outline",
  "musical-notes-outline",
  "headset-outline",
  "paper-plane-outline",
  "cafe-outline",
  "camera-outline",
  "mic-outline",
] as const;
const groupMotifs = [
  "school-outline",
  "planet-outline",
  "bulb-outline",
  "library-outline",
  "pencil-outline",
  "telescope-outline",
  "calculator-outline",
] as const;
export const ChatBackdrop = memo(function ChatBackdrop({ group = false }: { group?: boolean }) {
  const { isDark } = useAppearance();
  const motifs = group ? groupMotifs : privateMotifs;
  return (
    <LinearGradient
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      start={{ x: group ? 1 : 0, y: 0 }}
      end={{ x: group ? 0 : 1, y: 1 }}
      colors={
        isDark
          ? ["#181413", "#101010", "#191715"]
          : group
            ? ["#FBF2E8", "#F4F4ED", "#F9ECE2"]
            : ["#FFF6EE", "#F7EEE7", "#F6E9DA"]
      }
      style={[StyleSheet.absoluteFill, { overflow: "hidden" }]}
    >
      {Array.from({ length: 8 }, (_, r) => (
        <View
          key={r}
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-around",
            marginLeft: r % 2 ? 30 : -20,
            marginRight: r % 2 ? -22 : 14,
          }}
        >
          {Array.from({ length: 5 }, (_, col) => (
            <Ionicons
              key={col}
              name={motifs[(r * 3 + col * 2) % motifs.length]!}
              size={17 + ((r * 3 + col) % 3) * 3}
              color={isDark ? "#FFFFFF17" : group ? "#70502D18" : "#84361815"}
              style={{ transform: [{ rotate: (col + r) % 2 ? "-15deg" : "16deg" }] }}
            />
          ))}
        </View>
      ))}
    </LinearGradient>
  );
});

export function Entrance({ children }: { children: ReactNode }) {
  const reduced = useReducedMotionPreference();
  return <Arrival animate={!reduced}>{children}</Arrival>;
}

// The parent subscribes to motion preferences once for the entire list.
export function Arrival({ children, animate }: { children: ReactNode; animate: boolean }) {
  const y = useRef(new Animated.Value(animate ? 9 : 0)).current;
  useEffect(() => {
    if (!animate) return y.setValue(0);
    const tween = Animated.timing(y, {
      toValue: 0,
      duration: 180,
      useNativeDriver: true,
      isInteraction: false,
    });
    tween.start();
    return () => tween.stop();
  }, [y, animate]);
  return <Animated.View style={{ transform: [{ translateY: y }] }}>{children}</Animated.View>;
}

// An independent editor preserves a partially typed reply, queued media and voice recordings.
export function ChatEditor({
  body,
  createdAt,
  limit,
  cancel,
  save,
}: {
  body: string;
  createdAt: string;
  limit: number;
  cancel: () => void;
  save: (text: string) => Promise<void>;
}) {
  const { t, copy, label, sub, clay, line } = useCampus();
  const [text, type] = useState(body);
  const [height, resize] = useState(44);
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [expired, expire] = useState(!canEditMessage(createdAt));
  const reduced = useReducedMotionPreference();
  const inset = useSafeAreaInsets();
  const active = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => expire(true), Math.max(0, Date.parse(createdAt) + EDIT_WINDOW - Date.now()));
    return () => clearTimeout(timer);
  }, [createdAt]);
  async function submit() {
    if (active.current || !text.trim()) return;
    if (!canEditMessage(createdAt)) {
      expire(true);
      return;
    }
    active.current = true;
    wait(true);
    fail("");
    try {
      await save(text.trim());
      cancel();
    } catch (e) {
      fail(e instanceof Error ? e.message : "Unable to edit. Please try again.");
    } finally {
      active.current = false;
      wait(false);
    }
  }
  return (
    <KeyboardModal
      visible
      transparent
      animationType={reduced ? "none" : "fade"}
      onRequestClose={() => !busy && cancel()}
    >
      <KeyboardAvoidingView
        style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "#0006" }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Pressable
          accessibilityLabel="Close editor"
          accessibilityRole="button"
          disabled={busy}
          style={{ flex: 1 }}
          onPress={cancel}
        />
        <View
          style={{
            backgroundColor: t.surface,
            width: "100%",
            maxWidth: 640,
            alignSelf: "center",
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            padding: 16,
            paddingBottom: inset.bottom + 16,
            gap: 12,
          }}
        >
          <View style={row}>
            <Action icon="close" hint="Cancel edit" variant="link" onPress={cancel} disabled={busy} />
            <Text accessibilityRole="header" style={{ ...label, flex: 1, fontSize: 17 }}>
              Edit message
            </Text>
            <Action
              text={busy ? "Saving…" : "Save"}
              disabled={busy || expired || !text.trim() || text.trim() === body.trim()}
              onPress={() => void submit()}
            />
          </View>
          <TextInput
            autoFocus
            multiline
            submitBehavior="newline"
            value={text}
            editable={!busy && !expired}
            accessibilityLabel="Message text"
            maxLength={limit}
            onChangeText={type}
            selectionColor={clay}
            onContentSizeChange={(e) => resize(inputHeight(e.nativeEvent.contentSize.height))}
            scrollEnabled={height >= 132}
            style={{
              ...copy,
              fontSize: 16,
              lineHeight: 23,
              height,
              borderRadius: 15,
              borderWidth: 1,
              borderColor: line,
              padding: 10,
              textAlignVertical: "top",
            }}
          />
          <Text accessibilityLiveRegion="polite" style={[sub, (expired || !!error) && { color: t.error }]}>
            {expired
              ? "The 5 minute editing window has ended."
              : error || "The message will be marked as edited."}
          </Text>
        </View>
      </KeyboardAvoidingView>
    </KeyboardModal>
  );
}
