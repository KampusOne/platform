import { ChatProfile } from "./chat-profile";
import { SkeletonBlock } from "./skeleton";
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, ScrollView, Animated, Easing, Pressable, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useAppearance } from "@/src/lib/appearance";
import { secureSnapshots } from "@/src/lib/secure-snapshots.native-adapter";
import { VoiceCallAction } from "@/src/components/voice-calls";
import { ProfileAvatar } from "./profile-avatar";
import { ProfileActions } from "./profile-actions";
import { useReducedMotionPreference } from "./visual-system";

type Person = { name: string; imageUrl?: string | null | undefined };

export function DirectHeader({
  name,
  imageUrl,
  userId,
  compact,
  incoming,
  onChanged,
  threadId,
  muted, muteBusy, toggleMute,
  loading,
}: Person & {
  threadId?: string | undefined;
  muted?: boolean; muteBusy?: boolean; toggleMute?: () => void;
  loading?: boolean;
  userId: string | undefined;
  compact: boolean;
  incoming: boolean;
  onChanged: () => void;
}) {
  const { theme } = useAppearance();
  const motion = useRef(new Animated.Value(compact ? 1 : 0)).current;
  const [preview, open] = useState(false);
  const [width, setWidth] = useState(0);
  const reduced = useReducedMotionPreference();
  useEffect(() => {
    const toValue = compact ? 1 : 0;
    if (reduced) {
      motion.setValue(toValue);
      return;
    }
    const slide = Animated.timing(motion, {
      toValue,
      duration: 250,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    slide.start();
    return () => slide.stop();
  }, [motion, compact, reduced]);
  const interpolate = (start: number, end: number) =>
    motion.interpolate({ inputRange: [0, 1], outputRange: [start, end] });
  const title = loading ? <SkeletonBlock width={96} height={14} /> : (
    <>
      <Text numberOfLines={1} style={{ fontFamily: theme.font.bold, fontSize: 16, color: theme.text }}>
        {name}
      </Text>
      {incoming && (
        <Text numberOfLines={1} style={{ fontFamily: theme.font.body, fontSize: 12, color: theme.textMuted }}>
          Message request
        </Text>
      )}
    </>
  );
  return (
    <Animated.View
      style={{
        height: interpolate(incoming ? 116 : 99, 58),
        overflow: "hidden",
        flexDirection: "row",
        gap: 6,
        paddingHorizontal: 10,
        backgroundColor: theme.canvas,
      }}
    >
      <LinearGradient
        pointerEvents="none"
        colors={[theme.surfaceTint, theme.canvas]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, opacity: 0.62 }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back"
        hitSlop={5}
        onPress={() => (router.canGoBack() ? router.back() : router.replace("/messages"))}
        style={{ marginTop: 8, width: 42, height: 42, alignItems: "center", justifyContent: "center" }}
      >
        <Ionicons name="chevron-back" size={26} color={theme.text} />
      </Pressable>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`View ${name}’s profile`}
        disabled={!userId}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onPress={() => {
          if (userId) open(true);
        }}
        style={{ flex: 1, minWidth: 0 }}
      >
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: "50%",
            marginLeft: threadId ? -2 : -26,
            top: 4,
            transform: [{ translateX: interpolate(0, 18 - width / 2 - (threadId ? 24 : 0)) }, { scale: interpolate(1, 0.69) }],
          }}
        >
          {loading ? <SkeletonBlock width={52} height={52} radius={26}/> : <ProfileAvatar name={name} imageUrl={imageUrl} size={52} />}
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 62,
            left: threadId ? 48 : 0,
            right: 0,
            alignItems: "center",
            opacity: motion.interpolate({ inputRange: [0, 0.4, 1], outputRange: [1, 0, 0] }),
          }}
        >
          {title}
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            height: 58,
            left: 46,
            right: 0,
            justifyContent: "center",
            opacity: motion.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0, 0, 1] }),
          }}
        >
          {title}
        </Animated.View>
      </Pressable>
      {preview && userId && <ChatProfile resume key={userId} id={userId} name={name} imageUrl={imageUrl} close={() => open(false)} />}
      {threadId && toggleMute && <Pressable
        accessibilityRole="switch" accessibilityLabel="Chat notifications"
        accessibilityState={{checked: !muted, disabled: !!muteBusy}}
        disabled={muteBusy} onPress={toggleMute}
        style={{marginTop:8,width:40,height:42,alignItems:"center",justifyContent:"center",opacity:muteBusy?0.45:1}}>
        <Ionicons name={muted ? "notifications-off-outline" : "notifications-outline"} color={muted ? theme.textMuted : theme.text} size={20}/>
      </Pressable>}
      {threadId && <View style={{ marginTop: 8, width: 42 }}>
        <VoiceCallAction kind="direct" threadId={threadId} imageUrl={imageUrl} />
      </View>}
      <View style={{ marginTop: 8, width: 42 }}>
        {userId && <ProfileActions userId={userId} name={name} onChanged={onChanged} />}
      </View>
    </Animated.View>
  );
}

export function DirectTyping({ name, imageUrl }: Person) {
  const { theme } = useAppearance();
  const reduced = useReducedMotionPreference();
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(
      Animated.timing(phase, {
        toValue: 1,
        duration: 1080,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, reduced]);
  return (
    <View
      accessible
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${name} is typing`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 7,
        paddingVertical: 4,
        paddingHorizontal: 16,
      }}
    >
      <ProfileAvatar name={name} imageUrl={imageUrl} size={26} />
      <View
        style={{
          flexDirection: "row",
          gap: 4,
          paddingVertical: 11,
          paddingHorizontal: 13,
          borderRadius: 18,
          backgroundColor: "transparent",
        }}
      >
        {[0, 1, 2].map((index) => {
          const step = 0.24 + index * 0.2;
          const range = [0, step - 0.21, step, step + 0.21, 1];
          return (
            <Animated.View
              key={index}
              style={{
                height: 6,
                width: 6,
                borderRadius: 3,
                backgroundColor: theme.textMuted,
                opacity: reduced
                  ? 0.8
                  : phase.interpolate({ inputRange: range, outputRange: [0.4, 0.4, 1, 0.4, 0.4] }),
                transform: [
                  {
                    translateY: reduced
                      ? 0
                      : phase.interpolate({ inputRange: range, outputRange: [0, 0, -4, 0, 0] }),
                  },
                ],
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

// Persist only a boolean, isolated by account + conversation. This acknowledgement
// doesn't bypass the server's content or suspension rules.
type Reminder = { title: string; body: string; accept(): void };
export function AgentNotice({ reminder }: { reminder: Reminder | null }) {
  const {theme} = useAppearance();
  const reduced = useReducedMotionPreference();
  if (!reminder) return null;
  return <Modal transparent visible animationType={reduced ? "none" : "fade"} onRequestClose={()=>{router.canGoBack()?router.back():router.replace("/messages")}}>
    <View style={{flex:1,backgroundColor:"rgba(22,14,11,.45)",alignItems:"center",justifyContent:"center",padding:24}}>
      <View accessibilityViewIsModal style={{width:"100%",maxWidth:400,maxHeight:"88%",backgroundColor:theme.surface,borderRadius:26,overflow:"hidden"}}>
        <ScrollView contentContainerStyle={{gap:14,padding:23}}>
          <View style={{width:48,height:48,borderRadius:16,backgroundColor:theme.surfaceTint,alignItems:"center",justifyContent:"center"}}>
            <Ionicons name="shield-checkmark-outline" size={25} color={theme.accentText}/>
          </View>
          <Text accessibilityRole="header" style={{color:theme.text,fontFamily:theme.font.displayStrong,fontSize:22}}>{reminder.title}</Text>
          <Text style={{color:theme.textMuted,fontFamily:theme.font.body,fontSize:15,lineHeight:23}}>{reminder.body}</Text>
          <Pressable accessibilityRole="button" onPress={reminder.accept} style={({pressed})=>({marginTop:6,minHeight:49,backgroundColor:theme.deepBrand,borderRadius:15,justifyContent:"center",alignItems:"center",opacity:pressed?.75:1})}>
            <Text style={{color:"#fff",fontFamily:theme.font.bold,fontSize:15}}>Got it</Text>
          </Pressable>
        </ScrollView>
      </View>
    </View>
  </Modal>;
}
export function useAgentNotice(userId: string | undefined, threadId: string, restricted: boolean, present: (reminder: Reminder | null) => void) {
  const key = restricted && userId ? `settings.${userId}.agent-notice.${threadId}` : "";
  const [acknowledged, setAcknowledged] = useState("");
  useFocusEffect(
    useCallback(() => {
      if (!key || acknowledged === key) return;
      let live = true;
      void secureSnapshots
        .read<boolean>(key)
        .catch(() => null)
        .then((value) => {
          if (!live) return;
          if (value?.data === true) {
            setAcknowledged(key);
            return;
          }
          present({
            title:"Chatting with an agent",
            body:"Keep payments and contact inside KampusOne. Sharing a phone or bank account number removes the message and pauses this chat for 3 days.",
            accept: () => {
              if (!live) return;
              present(null);
              setAcknowledged(key);
              void secureSnapshots.write(key, true, 365 * 86400_000).catch(() => undefined);
            }
          });
        });
      return () => {
        live = false;
        present(null);
      };
    }, [key, acknowledged, present]),
  );
  return !key || acknowledged === key;
}
