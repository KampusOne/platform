import { StoryQuote } from "./story-quote";
import { FocusedAttachment, type FocusFile } from "./focused-attachment";
import { useToast } from "./toast";
import { startsReplySwipe, completesReplySwipe } from "@/src/lib/swipe-reply";
import { type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  BackHandler,
  ScrollView,
  useWindowDimensions,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from "react-native";
import { canEditMessage, EDIT_WINDOW } from "@/src/lib/chat-layout";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useReducedMotionPreference } from "./visual-system";
import { BlurView } from "expo-blur";
import * as Haptics from "@/src/lib/haptics";
import { Ionicons } from "@expo/vector-icons";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";

export const MESSAGE_REACTIONS = ["😂", "❤️", "👍", "😮", "😭", "🔥"] as const;
export type MessageReaction = (typeof MESSAGE_REACTIONS)[number];

type SwipeReplyMessageProps = {
  reduceMotion: boolean;
  mine: boolean;
  disabled?: boolean;
  children: ReactNode;
  onReply: () => void;
  onLongPress: (event: GestureResponderEvent) => void;
  selecting?: boolean;
  selected?: boolean;
  onSelect?: () => void;
};

export function SwipeReplyMessage({
  reduceMotion,
  mine,
  disabled = false,
  children,
  onReply,
  onLongPress,
  selecting,
  selected,
  onSelect,
}: SwipeReplyMessageProps) {
  const { styles } = useThemeStyles(createStyles);
  const offset = useRef(new Animated.Value(0)).current;
  const crossed = useRef(false);
  const reply = useRef(onReply);
  reply.current = onReply;

  const reset = () => {
    if (reduceMotion) {
      offset.setValue(0);
      return;
    }
    Animated.spring(offset, {
      toValue: 0,
      speed: 28,
      bounciness: 5,
      useNativeDriver: true,
    }).start();
  };

  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, gesture) => {
          return startsReplySwipe(gesture.dx, gesture.dy, disabled);
        },
        onPanResponderGrant: () => {
          offset.stopAnimation();
          crossed.current = false;
        },
        onPanResponderMove: (_, gesture) => {
          const clamped = Math.max(0, Math.min(74, gesture.dx));
          if (!reduceMotion) offset.setValue(clamped);
          const reached = clamped >= 52;
          if (reached && !crossed.current) {
            crossed.current = true;
            if (Platform.OS !== "web") void Haptics.selectionAsync();
          } else if (!reached) {
            crossed.current = false;
          }
        },
        onPanResponderRelease: (_, gesture) => {
          if (completesReplySwipe(gesture.dx, gesture.dy, disabled)) {
            if (Platform.OS !== "web") {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            }
            reply.current();
          }
          crossed.current = false;
          reset();
        },
        onPanResponderTerminate: () => {
          crossed.current = false;
          reset();
        },
      }),
    [disabled, reduceMotion],
  );

  return (
    <View style={styles.swipeShell}>
      <Animated.View
        pointerEvents="none"
        style={[
          styles.replyCue,
          styles.replyCueMine,
          {
            opacity: offset.interpolate({
              inputRange: [0, 12, 52],
              outputRange: [0, 0, 1],
              extrapolate: "clamp",
            }),
          },
        ]}
      >
        <Ionicons name="arrow-undo" size={20} color={styles.replyCueIcon.color} />
      </Animated.View>
      <Animated.View {...responder.panHandlers} style={{ transform: [{ translateX: offset }] }}>
        <Pressable
          accessibilityRole={selecting ? "checkbox" : undefined}
          accessibilityState={selecting ? { checked: Boolean(selected) } : {}}
          onPress={selecting ? onSelect : undefined}
          accessibilityActions={
            disabled ? [] : [{ name: "reply", label: mine ? "Reply to your message" : "Reply to message" }]
          }
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "reply" && !disabled) onReply();
          }}
          delayLongPress={260}
          onLongPress={(event) => {
            if (!disabled || selecting) onLongPress(event);
          }}
        >
          <View
            pointerEvents={selecting ? "none" : "auto"}
            style={{ flexDirection: "row", alignItems: "center" }}
          >
            {selecting ? (
              <Ionicons
                name={selected ? "checkmark-circle" : "ellipse-outline"}
                size={22}
                color={styles.replyCueIcon.color}
                style={{ marginRight: 8 }}
              />
            ) : null}
            <View style={{ flex: 1 }}>{children}</View>
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

export type MessageActionTarget = {
  id: string;
  mine: boolean;
  body: string;
  mediaType?: string | null;
  file?: FocusFile | undefined;
  mediaName?: string | null;
  myReaction?: MessageReaction | null;
  pinned?: boolean;
  forwarded?: boolean;
  missedCall?: boolean;
  ballot?:boolean;
  storyId?: string | null;
  pageY: number;
  createdAt?: string;
};

type MessageActionOverlayProps = {
  target: MessageActionTarget | null;
  peerName: string;
  blurTarget: RefObject<View | null>;
  busy?: boolean;
  onClose: () => void;
  onReply: (target: MessageActionTarget) => void;
  onReaction: (target: MessageActionTarget, reaction: MessageReaction | null) => void;
  onEdit: (target: MessageActionTarget) => void;
  onSelect: (target: MessageActionTarget) => void;
  onForward: (target: MessageActionTarget) => void;
  onShare: (target: MessageActionTarget) => void;
  onPin: (target: MessageActionTarget) => void;
  onUnsend: (target: MessageActionTarget) => void;
  onReport: (target: MessageActionTarget) => void;
};

function messagePreview(target: MessageActionTarget) {
  const cleaned = target.body.trim();
  const fallback = target.mediaType?.startsWith("image/")
    ? "Picture"
    : target.mediaType?.startsWith("video/")
      ? "Video"
      : target.mediaType?.startsWith("audio/")
        ? "Voice note"
        : target.mediaType
          ? "Document"
          : "";
  if (target.mediaType && (!cleaned || cleaned === "Attachment" || cleaned === fallback)) return fallback;
  return cleaned || fallback || "Message";
}

export function MessageActionOverlay({
  target,
  peerName,
  blurTarget,
  busy = false,
  onClose,
  onReply,
  onReaction,
  onForward,
  onEdit,
  onSelect,
  onShare,
  onPin,
  onUnsend,
  onReport,
}: MessageActionOverlayProps) {
  const { styles } = useThemeStyles(createStyles);
  const [now, tick] = useState(() => Date.now());
  useEffect(() => {
    tick(Date.now());
    if (!target?.createdAt) return;
    const timeout = setTimeout(
      () => tick(Date.now()),
      Math.max(0, Date.parse(target.createdAt) + EDIT_WINDOW - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [target?.id, target?.createdAt]);
  if (!target) return null;
  const menu: ChatAction[] = [
    ...(target.mine && !target.file && !target.mediaType && !target.forwarded && !target.missedCall && !target.ballot && canEditMessage(target.createdAt, Math.max(now, Date.now()))
      ? [{ key: "edit", label: "Edit", icon: "create-outline" as const, action: () => onEdit(target) }]
      : []),
    {
      key: "select",
      label: "Select messages",
      icon: "checkmark-circle-outline",
      action: () => onSelect(target),
    },

    {
      key: "reply",
      label: "Reply",
      icon: "arrow-undo-outline",
      action: () => onReply(target),
    },
    {
      key: "forward",
      label: "Forward",
      icon: "arrow-redo-outline",
      action: () => onForward(target),
    },
    {
      key: "share",
      label: "Share",
      icon: "share-social-outline",
      action: () => onShare(target),
    },
    {
      key: "pin",
      label: target.pinned ? "Unpin" : "Pin",
      icon: target.pinned ? "pin-outline" : "pin",
      action: () => onPin(target),
    },
    ...(target.mine && target.missedCall ? [] : target.mine
      ? [
          {
            key: "unsend",
            label: "Delete for everyone",
            icon: "trash-outline" as React.ComponentProps<typeof Ionicons>["name"],
            danger: true,
            action: () => onUnsend(target),
          },
        ]
      : [
          {
            key: "report",
            label: "Report",
            icon: "flag-outline" as React.ComponentProps<typeof Ionicons>["name"],
            danger: true,
            action: () => onReport(target),
          },
        ]),
  ];

  return (
    <ChatActionPanel
      target={target}
      peerName={peerName}
      blurTarget={blurTarget}
      busy={busy}
      onClose={onClose}
      menu={target.ballot?menu.filter(option=>option.key!=="forward"):menu}
    >
      <View style={styles.reactionBar}>
        {MESSAGE_REACTIONS.map((reaction) => {
          const selected = target.myReaction === reaction;
          return (
            <Pressable
              key={reaction}
              accessibilityRole="button"
              accessibilityLabel={selected ? `Remove ${reaction} reaction` : `React ${reaction}`}
              disabled={busy}
              onPress={() => {
                if (Platform.OS !== "web") void Haptics.selectionAsync();
                onReaction(target, selected ? null : reaction);
              }}
              style={({ pressed }) => [
                styles.reactionButton,
                selected && styles.reactionButtonSelected,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.reactionEmoji}>{reaction}</Text>
            </Pressable>
          );
        })}
      </View>
    </ChatActionPanel>
  );
}

export type ChatAction = {
  key: string;
  label: string;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  danger?: boolean;
  action: () => void;
};

export function ChatActionPanel({
  target,
  peerName,
  blurTarget,
  busy = false,
  onClose,
  menu,
  children,
  announcement,
}: {
  announcement?: ReactNode;
  target: MessageActionTarget;
  peerName: string;
  blurTarget?: RefObject<View | null>;
  busy?: boolean;
  onClose: () => void;
  menu: ChatAction[];
  children: ReactNode;
}) {
  const { theme, styles } = useThemeStyles(createStyles);
  const toast = useToast();
  const commands = [...menu];
  const tinted = target.mine && !target.file && !target.storyId && !/(?:^|\s)(?:https?:\/\/|www\.)/i.test(target.body);
  if (target.body.trim() && !["Attachment", "Picture", "Voice note", "Video"].includes(target.body)) {
    commands.splice(1, 0, {
      key: "copy",
      label: "Copy text",
      icon: "copy-outline",
      action: () => {
        onClose();
        void import("expo-clipboard")
          .then((clipboard) => clipboard.setStringAsync(target.body))
          .then(() => toast("Copied", "success"))
          .catch(() => toast("Couldn’t copy text.", "error"));
      },
    });
  }
  const reveal = useRef(new Animated.Value(0)).current;
  const reduceOverlayMotion = useReducedMotionPreference();
  const { height } = useWindowDimensions();
  const [focusHeight, measure] = useState(100);
  const safe = useSafeAreaInsets();
  // Leave room for all eight actions beneath the reaction row and quoted text.
  const inset = Math.max(safe.top + 10, Math.min(target.pageY - 132, height - 600 - safe.bottom));
  const available = Math.max(180, height - inset - safe.bottom - 12);

  useEffect(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  }, [target.id]);
  useEffect(() => {
    if (reduceOverlayMotion) {
      reveal.setValue(1);
      return;
    }
    reveal.setValue(0);
    const tween = Animated.timing(reveal, { toValue: 1, duration: 145, useNativeDriver: true });
    tween.start();
    return () => tween.stop();
  }, [reduceOverlayMotion, reveal, target.id]);

  useEffect(() => {
    if (!target || Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose, target]);

  const run = (action: () => void) => {
    if (busy) return;
    action();
  };

  const animatedClusterStyle = {
    opacity: reveal,
    transform: [
      {
        translateY: reveal.interpolate({
          inputRange: [0, 1],
          outputRange: [8, 0],
        }),
      },
      {
        scale: reveal.interpolate({
          inputRange: [0, 1],
          outputRange: [0.97, 1],
        }),
      },
    ],
  };

  return (
    <View style={[StyleSheet.absoluteFill, styles.actionBackdrop]}>
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: reveal }]}>
        {blurTarget && (
          <BlurView
            intensity={42}
            tint="default"
            blurTarget={blurTarget}
            {...(Platform.OS === "android" ? { blurMethod: "dimezisBlurView" as const } : {})}
            style={StyleSheet.absoluteFill}
          />
        )}
        <View style={styles.actionShade} />
      </Animated.View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close message actions"
        onPress={onClose}
        style={StyleSheet.absoluteFill}
      />

      <Animated.View
        pointerEvents="box-none"
        style={[
          styles.actionCluster,
          announcement ? { alignItems: "center", width: "100%", maxWidth:"100%" } :
            target.mine ? styles.actionClusterMine : styles.actionClusterOther,
          { top: inset, maxHeight: available },
          animatedClusterStyle,
        ]}
      >
        {announcement ? <View style={{width:"90%",maxWidth:350}}>{children}</View> : children}
        {announcement ? (
          <ScrollView style={{width:"100%",maxHeight:Math.max(100, available * .52)}}
            onLayout={event => measure(event.nativeEvent.layout.height)}>
            {announcement}
          </ScrollView>
        ) : (
        <View onLayout={event => measure(event.nativeEvent.layout.height)} style={[styles.focusBubble, target.file && { width: "100%", maxWidth: "100%", paddingHorizontal: 10 }, tinted ? styles.focusBubbleMine : styles.focusBubbleOther]}>
          {target.storyId && <StoryQuote id={target.storyId} mine={target.mine} />}
          {target.forwarded ? (
            <View style={styles.forwardedLabel}>
              <Ionicons name="arrow-redo-outline" size={13} color={tinted ? "#FFFFFF" : theme.textMuted} />
              <Text style={[styles.forwardedText, tinted && styles.forwardedTextMine]}>Forwarded</Text>
            </View>
          ) : null}
          {target.file && <FocusedAttachment key={target.file.id} file={target.file} mine={tinted} />}
          {(!target.file || (target.body.trim() && !["Picture", "Video", "Voice note", "Attachment", "Document", target.mediaName].includes(target.body))) ? <Text
            numberOfLines={target.file || height < 500 ? 1 : 3}
            style={[styles.focusText, tinted && styles.focusTextMine]}
          >
            {messagePreview(target)}
          </Text> : null}
          <Text style={[styles.focusOwner, tinted && styles.focusTextMine]}>
            {target.mine ? "You" : peerName}
          </Text>
        </View>

        )}
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={[styles.actionMenu, { maxHeight: Math.max(55, available - focusHeight - 78) }]}
        >
          {commands.map((item) => (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              disabled={busy}
              onPress={() => run(item.action)}
              style={({ pressed }) => [styles.actionItem, pressed && styles.actionItemPressed]}
            >
              <Ionicons name={item.icon} size={21} color={item.danger ? theme.error : theme.text} />
              <Text style={[styles.actionItemText, item.danger && { color: theme.error }]}>{item.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </Animated.View>
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    replyCueIcon: { color: theme.accentText },
    swipeShell: { position: "relative" },
    replyCue: {
      position: "absolute",
      top: "50%",
      marginTop: -17,
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: theme.surfaceMuted,
    },
    replyCueMine: { left: 2 },
    actionBackdrop: { flex: 1, zIndex: 50 },
    actionShade: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: "rgba(0,0,0,0.24)",
    },
    actionCluster: {
      position: "absolute",
      width: 310,
      maxWidth: "88%",
      gap: 9,
    },
    actionClusterMine: { right: 16, alignItems: "flex-end" },
    actionClusterOther: { left: 16, alignItems: "flex-start" },
    reactionBar: {
      minHeight: 56,
      maxWidth: 310,
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: 9,
      paddingVertical: 7,
      borderRadius: 28,
      backgroundColor: theme.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
      shadowColor: "#000000",
      shadowOpacity: 0.18,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 7 },
      elevation: 8,
    },
    reactionButton: {
      flexShrink: 1,
      width: 46,
      height: 42,
      borderRadius: 21,
      alignItems: "center",
      justifyContent: "center",
    },
    reactionButtonSelected: { backgroundColor: theme.surfaceMuted },
    reactionEmoji: { fontSize: 23 },
    focusBubble: {
      maxWidth: 275,
      borderRadius: 18,
      paddingHorizontal: 14,
      paddingVertical: 11,
      gap: 5,
      shadowColor: "#000000",
      shadowOpacity: 0.15,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 7 },
      elevation: 7,
    },
    focusBubbleMine: {
      backgroundColor: theme.deepBrand,
      borderBottomRightRadius: 6,
    },
    focusBubbleOther: {
      backgroundColor: theme.surface,
      borderBottomLeftRadius: 6,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
    },
    focusText: { color: theme.text, fontFamily: theme.font.body, fontSize: 14, lineHeight: 20 },
    focusTextMine: { color: "#FFFFFF" },
    focusOwner: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 10 },
    forwardedLabel: { flexDirection: "row", alignItems: "center", gap: 4 },
    forwardedText: { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 10 },
    forwardedTextMine: { color: "rgba(255,255,255,0.76)" },
    actionMenu: {
      width: 246,
      borderRadius: 17,
      backgroundColor: theme.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.border,
      shadowColor: "#000000",
      shadowOpacity: 0.18,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 8 },
      elevation: 8,
    },
    actionItem: {
      minHeight: 46,
      flexDirection: "row",
      alignItems: "center",
      gap: 13,
      paddingHorizontal: 15,
    },
    actionItemPressed: { backgroundColor: theme.surfaceMuted },
    actionItemText: { color: theme.text, fontFamily: theme.font.medium, fontSize: 15 },
    pressed: { opacity: 0.7 },
  });
