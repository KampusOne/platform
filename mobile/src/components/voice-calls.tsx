import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  AppState,
  Easing,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { randomUUID } from "expo-crypto";
import { useFocusEffect } from "expo-router";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { api } from "@/src/lib/api";
import { liveReads } from "@/src/lib/live-updates";
import { selectionAsync } from "@/src/lib/haptics";
import {
  VoiceEngine,
  callLabel,
  callPortrait,
  type Frame,
  type VoiceKind,
  type Command,
  type Reply,
  type VoiceRoom,
} from "@/src/lib/voice-engine";
import { lookForCalls, nativeVoice, requestMic, voiceSupported } from "@/src/lib/voice-native";
import { useToast } from "./toast";
import { ProfileAvatar } from "./profile-avatar";
import { useReducedMotionPreference } from "./visual-system";

type Pilot = { engine: VoiceEngine; groups: boolean; speakers: boolean; send: (command: Command) => Promise<Reply> };
const Calls = createContext<Pilot | null>(null);

export function VoiceCalls({ children }: { children: ReactNode }) {
  const { user, state } = useAuth();
  const toast = useToast();
  const uid = state === "authenticated" ? user?.id : undefined;
  const [pilot, setPilot] = useState<Pilot | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  useEffect(() => {
    setPilot(null);
    setFrame(null);
    if (!voiceSupported) return;
    if (!uid) {
      if (state !== "loading") {
        const signedOut = nativeVoice({ signal: () => {}, link: () => {}, quality: () => {}, other: () => {} });
        signedOut.voice.account("");
        signedOut.close();
      }
      return;
    }
    let current = true;
    const session = randomUUID();
    const post = (path: string, body: object) =>
      api<Reply>("/v1/voice/" + path, {
        method: "POST",
        body: JSON.stringify({ ...body, session }),
        cache: "no-store",
        timeoutMs: 7500,
      });
    const send = (cmd: Command) => post("action", { ...cmd, engine: "direct" });
    const { voice: native, close } = nativeVoice({
      signal: (id, kind, data) => void engine.signal(id, kind, data),
      link: (id, linked) => engine.linked(id, linked),
      quality: (id, level) => engine.quality(id, level),
      other: (event) => {
        if (!active || !current) return;
        if (event.startsWith("control:")) {
          const [, action, id] = event.split(":");
          if (action && id) void engine.notificationControl(action, id);
        } else if (event === "pulse") void engine.pulse();
        else if (event === "lost" || event === "failed") void engine.leave("Call disconnected.");
        else void reconcile();
      },
    });
    const engine = new VoiceEngine({
      user: uid,
      native,
      send,
      signal: (room, kind, data) => post("signal", { roomId: room.id, threadId: room.threadId, kind, data }),
      requestMic,
      live: () => liveReads.live,
      update: (next) => {
        if (current) setFrame(next);
      },
      toast: (label) => {
        if (current) toast(label, "info");
      },
      refresh: (threadId) => liveReads.event(["/v1/messages/inbox", "/v1/messages/threads/" + threadId]),
    });
    let checking = false,
      active = false,
      again = false;
    async function reconcile() {
      if (!current || !active || AppState.currentState !== "active") return;
      if (checking) {
        again = true;
        return;
      }
      checking = true;
      try {
        // Notification actions originate only from the app-private Android activity.
        const stored = await native.pending();
        if (!current) return;
        const event = stored
          ? (JSON.parse(stored) as { room: string; thread: string; action: string; recipient: string })
          : null;
        if (event && event.recipient === uid) {
          if (event.action === "return" && engine.room?.id === event.room) {
            await engine.notificationControl("return", event.room);
            return;
          }
          if (event.action === "leave" && engine.room?.id === event.room) {
            await engine.leave();
            return;
          }
          if (event.action === "decline") {
            if (engine.room?.id === event.room) await engine.leave();
            else await send({ op: "decline", roomId: event.room, threadId: event.thread, kind: "direct" });
            return;
          }
          if (event.action === "accept") {
            if (!engine.room) await engine.incoming(event.thread, event.room);
            if (engine.room?.id === event.room) await engine.accept();
            return;
          }
        }
        if (engine.room) {
          await engine.pulse(true);
          return;
        }
        const { incoming } = await api<{ incoming: { id: string; threadId: string } | null }>(
          "/v1/voice/incoming",
          { cache: "no-store", timeoutMs: 5500 },
        );
        if (current && incoming) await engine.incoming(incoming.threadId, incoming.id);
      } catch {
        /* Reconcile on the next authenticated foreground event. */
      } finally {
        checking = false;
        if (again) {
          again = false;
          void reconcile();
        }
      }
    }
    let unsubscribe: (() => void) | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let resolving = false,
      lastAttempt = 0;
    async function checkPilot(retry = false) {
      if (!current || active || resolving || (!retry && Date.now() - lastAttempt < 60_000)) return;
      clearTimeout(retryTimer);
      if (!retry) failures = 0;
      lastAttempt = Date.now();
      resolving = true;
      try {
        const policy = await api<{ enabled: boolean; groups?: boolean; engine?: string }>("/v1/voice/pilot?engine=direct", {
          cache: "no-store",
          timeoutMs: 5500,
        });
        if (!current) return;
        // A server from before direct calls answers without naming the engine.
        if (!policy.enabled || policy.engine !== "direct") {
          native.account("");
          return;
        }
        native.account(uid!);
        active = true;
        // The server says "look at the call" on its own path. The slow look behind it covers a lost event.
        unsubscribe = liveReads.subscribe("/v1/voice", reconcile, 30_000);
        setPilot({ engine, groups: !!policy.groups, speakers: native.speakers, send });
        void reconcile();
      } catch {
        // A network handoff during launch should not hide calls until restart.
        // Never override a successful "disabled" response or a denied account.
        const delay = [3000, 9000, 24000][failures++];
        if (current && delay) retryTimer = setTimeout(() => {
          if (AppState.currentState === "active") void checkPilot(true);
          else lastAttempt = 0;
        }, delay);
      } finally {
        resolving = false;
      }
    }
    // Android wakes the app for a call. A web page has to look for one while it is open.
    // The live channel tells about a call by itself, so this is only for networks that block it.
    const looking = lookForCalls ? setInterval(() => { if (active && !engine.room && !liveReads.live && AppState.currentState === "active") void reconcile(); }, lookForCalls) : undefined;
    const focus = AppState.addEventListener("change", (s) => {
      if (s === "active") void (active ? reconcile() : checkPilot());
    });
    // Android may restore focus from the notification shade without an AppState transition.
    // Only Android has this event: a browser refuses to subscribe to it.
    const restored = Platform.OS === "android" ? AppState.addEventListener("focus", () => {
      if (active && engine.room) void reconcile();
    }) : undefined;
    void checkPilot();
    return () => {
      current = false;
      clearTimeout(retryTimer);
      clearInterval(looking);
      focus.remove();
      restored?.remove();
      unsubscribe?.();
      engine.dispose();
      close();
    };
  }, [uid, state, toast]);

  // The engine decides how often it really asks: quickly while connecting, slowly once both speak.
  const connecting = !!frame && !frame.incoming && (!frame.connected || frame.reconnecting);
  const inCall = !!frame;
  useEffect(() => {
    if (!inCall || !pilot) return;
    const timer = setInterval(() => void pilot.engine.pulse(), connecting ? 350 : 2400);
    return () => clearInterval(timer);
  }, [inCall, connecting, pilot]);
  return (
    <Calls.Provider value={pilot}>
      {/* Reserve space for a minimized call so header actions remain reachable. */}
      {frame && pilot && uid ? <CallSurface me={uid} frame={frame} engine={pilot.engine} speakers={pilot.speakers} /> : null}
      {children}
    </Calls.Provider>
  );
}

export function VoiceCallAction({ kind, threadId, imageUrl }: {
  kind: VoiceKind;
  threadId?: string | undefined;
  imageUrl?: string | null | undefined;
}) {
  const controller = useContext(Calls);
  const { theme: t } = useAppearance();
  const [allowed, show] = useState(false);
  const [ongoing, setOngoing] = useState<VoiceRoom>();
  const [working, setWorking] = useState(false);
  const [history, viewHistory] = useState(false);
  const { user } = useAuth();
  useFocusEffect(
    useCallback(() => {
      show(false);
      setOngoing(undefined);
      viewHistory(false);
      if (!controller || !threadId || (kind === "group" && !controller.groups)) return;
      let focused = true,
        loading = false;
      let retry: ReturnType<typeof setTimeout> | undefined;
      let failures = 0;
      async function peek() {
        if (!focused || loading || AppState.currentState !== "active") return;
        loading = true;
        try {
          const out = await controller!.send({ op: "peek", kind, threadId: threadId! });
          if (focused) {
            show(!!out.available);
            setOngoing(out.room);
          }
        } catch {
          if (focused && kind === "direct" && failures < 3) {
            clearTimeout(retry);
            retry = setTimeout(() => void peek(), 3000 * ++failures);
          }
        } finally {
          loading = false;
        }
      }
      void peek();
      const focus = AppState.addEventListener("change", value => {
        if (value === "active") { failures = 0; clearTimeout(retry); void peek(); }
      });
      const timer = kind === "group" ? setInterval(() => void peek(), 10000) : undefined;
      return () => {
        focused = false;
        clearTimeout(retry);
        focus.remove();
        if (timer) clearInterval(timer);
      };
    }, [kind, threadId, controller]),
  );
  if (!controller || !threadId || !allowed) return null;
  const full = !!ongoing?.full && !ongoing.participants.some((p) => p.id === user?.id);
  const press = () => {
    if (working || full) return;
    void selectionAsync();
    setWorking(true);
    void controller.engine.start(kind, threadId, randomUUID(), imageUrl ?? null).finally(() => setWorking(false));
  };
  const openHistory = () => {
    void selectionAsync();
    viewHistory(true);
  };
  const sheet = history ? (
    <CallHistory threadId={threadId} kind={kind} close={() => viewHistory(false)} />
  ) : null;
  if (kind === "direct")
    return (
      <>
        <Pressable
          accessibilityLabel="Voice call"
          accessibilityHint="Long press for call history"
          accessibilityRole="button"
          disabled={working}
          onLongPress={openHistory}
          onPress={press}
          style={({ pressed }) => ({
            alignItems: "center",
            justifyContent: "center",
            height: 44,
            width: 42,
            opacity: pressed || working ? 0.5 : 1,
          })}
        >
          <Ionicons name="call-outline" size={21} color={t.text} />
        </Pressable>
        {sheet}
      </>
    );
  return (
    <>
      <Pressable
        onPress={press}
        accessibilityHint="Long press for call history"
        onLongPress={openHistory}
        accessibilityRole="button"
        disabled={full || working}
        style={({ pressed }) => [
          s.banner,
          { backgroundColor: t.surface, borderColor: t.border, opacity: pressed || working ? 0.64 : 1 },
        ]}
      >
        <Ionicons
          name={ongoing ? "call" : "call-outline"}
          color={ongoing ? t.success : t.accentText}
          size={18}
        />
        <Text style={{ flex: 1, color: t.text, fontFamily: t.font.semibold, fontSize: 14 }}>
          {ongoing ? "Ongoing voice call" : "Start voice call"}
        </Text>
        {ongoing ? (
          <>
            <Text style={{ color: t.textMuted, fontFamily: t.font.body }}>{ongoing.participants.length}/6</Text>
            <Text style={{ color: full ? t.textMuted : t.accentText, fontFamily: t.font.bold }}>
              {full ? "Full" : controller.engine.room?.id === ongoing.id ? "Return" : "Join"}
            </Text>
          </>
        ) : (
          <Ionicons name="chevron-forward" size={15} color={t.textSubtle} />
        )}
      </Pressable>
      {sheet}
    </>
  );
}

type LogEntry = { id: string; created_at: string; outgoing: boolean; result: string; seconds: number };
function CallHistory({ kind, threadId, close }: { kind: VoiceKind; threadId: string; close: () => void }) {
  const { theme: t } = useAppearance();
  const reduce = useReducedMotionPreference();
  const insets = useSafeAreaInsets();
  const [log, setLog] = useState<LogEntry[]>();
  const [failed, fail] = useState(false);
  const [retry, increment] = useState(0);
  useEffect(() => {
    let mounted = true;
    fail(false);
    void api<{ calls: LogEntry[] }>("/v1/voice/history/" + kind + "/" + threadId, {
      cache: "no-store",
      timeoutMs: 6000,
    })
      .then((result) => {
        if (mounted) setLog(result.calls);
      })
      .catch(() => {
        if (mounted) fail(true);
      });
    return () => {
      mounted = false;
    };
  }, [kind, threadId, retry]);
  return (
    <Modal visible transparent onRequestClose={close} animationType={reduce ? "none" : "fade"}>
      <View style={{ flex: 1, justifyContent: "flex-end" }}>
        <Pressable
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel="Close history"
          style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(19,15,13,0.35)" }]}
        />
        <View
          style={{
            backgroundColor: t.surface,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            maxHeight: "75%",
            padding: 20,
            paddingBottom: insets.bottom + 24,
            gap: 12,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <Text style={{ color: t.text, fontFamily: t.font.displayStrong, fontSize: 22 }}>Voice calls</Text>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              onPress={close}
              style={[s.round, { backgroundColor: t.surfaceMuted, width: 44, height: 44 }]}
            >
              <Ionicons name="close" color={t.text} size={22} />
            </Pressable>
          </View>
          {failed ? (
            <Pressable accessibilityRole="button" onPress={() => increment((value) => value + 1)}>
              <Text style={{ fontFamily: t.font.semibold, color: t.accentText, paddingVertical: 16 }}>
                Could not load calls. Tap to retry.
              </Text>
            </Pressable>
          ) : !log ? (
            [0, 1, 2].map((n) => (
              <View key={n} style={{ height: 50, borderRadius: 12, backgroundColor: t.surfaceMuted }} />
            ))
          ) : !log.length ? (
            <Text style={{ color: t.textMuted, fontFamily: t.font.body, paddingVertical: 16 }}>
              No calls in this chat yet.
            </Text>
          ) : (
            <ScrollView>
              {log.map((row) => {
                const missed = row.result === "missed" || row.result === "declined";
                const direction = kind === "group" ? "Group call" : row.outgoing ? "Outgoing" : "Incoming";
                return (
                  <View
                    key={row.id}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 14,
                      paddingVertical: 12,
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderColor: t.border,
                    }}
                  >
                    <Ionicons
                      name={row.outgoing ? "arrow-up" : "arrow-down"}
                      color={missed ? t.error : t.success}
                      style={{ transform: [{ rotate: "45deg" }] }}
                      size={21}
                    />
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text style={{ fontFamily: t.font.semibold, color: t.text }}>
                        {direction}
                        {missed
                          ? " · " + (row.result === "missed" && row.outgoing ? "No answer" : row.result)
                          : ""}
                      </Text>
                      <Text style={{ fontFamily: t.font.body, fontSize: 13, color: t.textMuted }}>
                        {new Date(row.created_at).toLocaleString()}
                      </Text>
                    </View>
                    {row.seconds > 0 ? (
                      <Text style={{ color: t.textMuted, fontFamily: t.font.medium }}>
                        {Math.floor(row.seconds / 60)}:{String(row.seconds % 60).padStart(2, "0")}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

function CallPortrait({ name, imageUrl, size, animate }: {
  name: string;
  imageUrl: string | null;
  size: number;
  animate: boolean;
}) {
  const motion = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!animate) return;
    const pulse = Animated.loop(Animated.timing(motion, {
      toValue: 1, duration: 1900, easing: Easing.out(Easing.quad), isInteraction: false, useNativeDriver: true,
    }));
    pulse.start();
    return () => { pulse.stop(); motion.setValue(0); };
  }, [motion, animate]);
  return (
    <View style={s.halo}>
      {animate && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, s.pulse, {
        transform: [{ scale: motion.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45] }) }],
        opacity: motion.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 0.45, 0] }),
      }]} />}
      <ProfileAvatar name={name} imageUrl={imageUrl} size={size} />
    </View>
  );
}

/** Three bars, like the signal of a phone. Words stand beside them when the call is suffering. */
function CallSignalBars({ level }: { level: Frame["quality"] }) {
  const { theme: t } = useAppearance();
  const bars = level === "good" ? 3 : level === "weak" ? 2 : 1;
  return (
    <View accessible accessibilityLabel={"Call quality " + level} style={s.quality}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 3 }}>
        {[1, 2, 3].map((bar) => (
          <View key={bar} style={{ width: 4, height: 4 + bar * 4, borderRadius: 2, backgroundColor: bar <= bars ? "#FFF" : "#FFFFFF4D" }} />
        ))}
      </View>
      {level !== "good" && (
        <Text style={{ color: "#FFECE1", fontFamily: t.font.medium, fontSize: 13 }}>
          {level === "weak" ? "Weak network" : "Poor network"}
        </Text>
      )}
    </View>
  );
}

function CallSurface({ frame, me, engine, speakers }: { frame: Frame; me: string; engine: VoiceEngine; speakers: boolean }) {
  const { theme: t, isDark } = useAppearance();
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const quiet = useReducedMotionPreference();
  const [now, setNow] = useState(Date.now);
  const { room, muted, speaker, minimized, incoming, connected, reconnecting } = frame;
  useEffect(() => {
    if (!connected) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const resume = AppState.addEventListener("change", (state) => {
      if (state === "active") setNow(Date.now());
    });
    return () => { clearInterval(timer); resume.remove(); };
  }, [connected]);
  const own = room.participants.find((p) => p.id === me);
  const portrait = callPortrait(frame, me);
  const group = room.kind === "group";
  const label = callLabel(frame, now);
  const colors = useMemo<readonly [string, string, string]>(
    () => (isDark ? ["#623623", "#442119", "#1B1312"] : ["#A64C28", "#983211", "#68221D"]),
    [isDark],
  );
  const small = height - insets.top - insets.bottom < 630;
  const end = () => void engine.leave();
  const speakerToggle = () => void engine.toggle("speaker");
  const muteToggle = () => void engine.toggle("muted");
  const status = reconnecting || !connected ? label : muted ? label + "  ·  Muted" : label;
  if (minimized && !incoming)
    return (
      <View style={{
        backgroundColor: t.canvas, paddingHorizontal: 10,
        paddingTop: Math.max(8, insets.top + 4), paddingBottom: 4,
      }}>
        <View style={s.mini}>
          <Pressable
            style={s.open}
            accessibilityRole="button"
            onPress={() => engine.minimize(false)}
            accessibilityLabel={"Return to voice call with " + room.title}
          >
            {group ? <Ionicons name="people" size={27} color="#fff" /> : (
              <ProfileAvatar name={room.title} size={42} imageUrl={portrait} />
            )}
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Text numberOfLines={1} style={{ fontFamily: t.font.bold, color: "#FFF", fontSize: 14 }}>
                {room.title}
              </Text>
              <Text numberOfLines={1} style={[s.time, { fontSize: 13, color: "#FFE4D5" }]}>{status}</Text>
            </View>
          </Pressable>
          {connected && width >= 360 && (
            <Button icon={muted ? "mic-off" : "mic-outline"} active={muted}
              label={muted ? "Unmute" : "Mute"} onPress={muteToggle} mini />
          )}
          {connected && speakers && (
            <Button icon={speaker ? "volume-high" : "volume-medium-outline"} active={speaker}
              label="Speaker" onPress={speakerToggle} mini />
          )}
          <Button icon="call" danger label={group ? "Leave call" : "Hang up"} onPress={end} mini />
        </View>
      </View>
    );

  return (
    <Modal
      animationType={quiet ? "none" : "fade"}
      statusBarTranslucent
      navigationBarTranslucent
      visible
      onRequestClose={() => { if (!incoming) engine.minimize(true); }}
    >
      <LinearGradient
        colors={colors} start={{ x: 0, y: 0 }} end={{ x: 0.8, y: 1 }}
        style={{ flex: 1, paddingTop: insets.top + 10, paddingBottom: insets.bottom + (small ? 14 : 32) }}
      >
        <LinearGradient
          pointerEvents="none" style={StyleSheet.absoluteFill}
          colors={["rgba(255,230,201,0.22)", "transparent", "rgba(82,19,12,0.18)"]}
          start={{ x: 0.08, y: 0.88 }} end={{ x: 0.72, y: 0.55 }}
        />
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16 }}>
          {incoming ? <View style={{ width: 44 }} /> : (
            <Pressable accessibilityRole="button" accessibilityLabel="Minimize call"
              onPress={() => engine.minimize(true)}
              style={[s.round, { width: 44, height: 44, backgroundColor: "#FFFFFF28" }]}>
              <Ionicons name="contract-outline" color="#FFF" size={23} />
            </Pressable>
          )}
          <Text numberOfLines={1} style={{ flex: 1, textAlign: "center", color: "#FFECE1", fontSize: 14, fontFamily: t.font.medium }}>
            {group ? "Group voice call" : "KampusOne"}
          </Text>
          <View style={{ width: 44 }} />
        </View>
        <ScrollView style={{ flex: 1 }}
          contentContainerStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 16 }}
        >
          {!group && <CallPortrait name={room.title} imageUrl={portrait} size={small ? 92 : 128}
            animate={!quiet && (!connected || reconnecting)} />}
          <Text numberOfLines={2} style={{
            color: "#FFF", textAlign: "center", fontFamily: t.font.displayStrong,
            fontSize: small ? 24 : 29, marginTop: 22,
          }}>{room.title}</Text>
          <Text style={[s.time, { fontFamily: t.font.semibold, fontSize: connected && !reconnecting ? 30 : 18,
            marginTop: 10, marginBottom: connected && !reconnecting ? 8 : 18 }]}>{label}</Text>
          {connected && !reconnecting && <CallSignalBars level={frame.quality} />}
          {connected && !group && room.participants.some((p) => p.id !== me && p.muted) && (
            <Text style={{ color: "#FFECE1", fontFamily: t.font.medium, fontSize: 14 }}>{room.title.split(" ")[0]} is muted</Text>
          )}
          {group && (
            <>
              <View style={s.people}>
                {room.participants.map((p) => {
                  const quietMic = p.id === me ? muted : p.muted;
                  return (
                    <View key={p.id} style={[s.participant, { width: Math.max(84, Math.min(135, (width - 40) / 3)) }]}>
                      <View>
                        <ProfileAvatar name={p.name} imageUrl={p.imageUrl} size={small ? 52 : 68} />
                        <View style={[s.mic, { backgroundColor: quietMic ? "#B72720" : "#2E5647" }]}>
                          <Ionicons name={quietMic ? "mic-off" : "mic"} color="#FFF" size={13}
                            accessibilityLabel={quietMic ? "Muted" : "Microphone on"} />
                        </View>
                      </View>
                      <Text numberOfLines={1} style={{ fontFamily: t.font.semibold, color: "#FFF", fontSize: 13 }}>
                        {p.id === me ? "You" : p.name}
                      </Text>
                    </View>
                  );
                })}
              </View>
              <Text style={{ color: "#FFECE1", fontFamily: t.font.medium, marginTop: 10 }}>
                {room.participants.length} of 6{room.full ? "  ·  Full" : ""}
              </Text>
            </>
          )}
        </ScrollView>
        {!incoming && !group && own && (
          <View style={[s.self, { marginBottom: small ? 14 : 32, paddingVertical: small ? 11 : 18 }]}>
            <ProfileAvatar name={own.name} imageUrl={own.imageUrl} size={small ? 40 : 54} />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              {muted && <Ionicons name="mic-off" size={13} color="#FFF" />}
              <Text style={{ fontFamily: t.font.semibold, color: "#FFF", fontSize: 12 }}>You</Text>
            </View>
          </View>
        )}
        <View style={s.controls}>
          {incoming ? (
            <>
              <Button icon="call" label="Decline" danger onPress={end} />
              <Button icon="call" label="Accept" positive onPress={() => void engine.accept()} />
            </>
          ) : (
            <>
              {speakers && <Button icon={speaker ? "volume-high" : "volume-medium-outline"}
                disabled={!connected} active={speaker} label="Speaker" onPress={speakerToggle} />}
              <Button icon="call" danger label={group ? "Leave" : "End"} onPress={end} />
              <Button icon={muted ? "mic-off" : "mic-outline"} active={muted}
                disabled={!connected} label={muted ? "Unmute" : "Mute"} onPress={muteToggle} />
            </>
          )}
        </View>
      </LinearGradient>
    </Modal>
  );
}
type ButtonProps = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  danger?: boolean;
  positive?: boolean;
  active?: boolean;
  disabled?: boolean;
  mini?: boolean;
  onPress: () => void;
};
function Button({ label, icon, danger, positive, active, disabled, mini, onPress }: ButtonProps) {
  const { theme: t } = useAppearance();
  return (
    <Pressable
      disabled={disabled}
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected: !!active }}
      accessibilityRole="button"
      onPress={() => {
        void selectionAsync();
        onPress();
      }}
      style={({ pressed }) => ({ opacity: disabled ? 0.46 : pressed ? 0.68 : 1, alignItems: "center", gap: 8 })}
    >
      <View
        style={[
          s.round,
          {
            height: mini ? 44 : 68,
            width: mini ? 44 : 68,
            backgroundColor: danger
              ? "#DC332E"
              : positive
                ? "#168552"
                : active
                  ? "#FFF"
                  : mini
                    ? "#554741"
                    : "rgba(255,255,255,0.17)",
          },
        ]}
      >
        <Ionicons
          name={icon}
          color={active ? "#231B16" : "#FFF"}
          size={mini ? 20 : 26}
          style={danger ? { transform: [{ rotate: "135deg" }] } : undefined}
        />
      </View>
      {!mini ? <Text style={{ fontFamily: t.font.semibold, color: "#FFF", fontSize: 13 }}>{label}</Text> : null}
    </Pressable>
  );
}
const s = StyleSheet.create({
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 14,
    marginVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 16,
    minHeight: 48,
  },
  mini: {
    borderRadius: 32,
    backgroundColor: "#24211F",
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    padding: 8,
    paddingLeft: 10,
    elevation: 3,
  },
  open: { flexDirection: "row", gap: 12, alignItems: "center", flex: 1, minHeight: 44 },
  halo: {
    borderRadius: 90,
    borderColor: "rgba(255,255,255,0.6)",
    borderWidth: 1,
    padding: 9,
    backgroundColor: "rgba(255,255,255,0.28)",
  },
  pulse: { borderRadius: 90, borderColor: "#FFE7CB", borderWidth: 2 },
  participant: { alignItems: "center", paddingVertical: 12, paddingHorizontal: 4, gap: 9 },
  mic: { position: "absolute", bottom: -2, right: -2, padding: 4, borderRadius: 12, borderColor: "#FFFFFF80", borderWidth: 1 },
  controls: { flexDirection: "row", alignItems: "center", justifyContent: "space-evenly", gap: 6, marginHorizontal: 14 },
  people: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", maxWidth: "100%" },
  time: { color: "#FFF", fontSize: 18, fontFamily: "Inter_500Medium", fontVariant: ["tabular-nums"] },
  self: {
    alignSelf: "flex-end",
    marginRight: 26,
    paddingHorizontal: 14,
    backgroundColor: "#421C17AA",
    borderColor: "#FFFFFF44", borderWidth: StyleSheet.hairlineWidth,
    gap: 12,
    borderRadius: 23,
    alignItems: "center",
  },
  round: { borderRadius: 40, alignItems: "center", justifyContent: "center" },
  quality: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 20, marginBottom: 12 },
});
