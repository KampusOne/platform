import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  AppState,
  DeviceEventEmitter,
  Modal,
  NativeModules,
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
import { requestRecordingPermissionsAsync } from "expo-audio";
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
  type Frame,
  type NativeVoice,
  type VoiceKind,
  type Command,
  type Reply,
  type VoiceRoom,
} from "@/src/lib/voice-engine";
import { useToast } from "./toast";
import { ProfileAvatar } from "./profile-avatar";
import { useReducedMotionPreference } from "./visual-system";

type Pilot = { engine: VoiceEngine; groups: boolean; send: (command: Command) => Promise<Reply> };
const Calls = createContext<Pilot | null>(null);
const native: NativeVoice | undefined = Platform.OS === "android" ? NativeModules.KampusVoice : undefined;

async function requestMic() {
  return (await requestRecordingPermissionsAsync()).granted;
}

export function VoiceCalls({ children }: { children: ReactNode }) {
  const { user, state } = useAuth();
  const toast = useToast();
  const uid = state === "authenticated" ? user?.id : undefined;
  const [pilot, setPilot] = useState<Pilot | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  useEffect(() => {
    setPilot(null);
    setFrame(null);
    if (!native) return;
    if (!uid) {
      if (state !== "loading") native.account("");
      return;
    }
    let current = true;
    const session = randomUUID();
    const send = (cmd: Command) =>
      api<Reply>("/v1/voice/action", {
        method: "POST",
        body: JSON.stringify({ ...cmd, session }),
        cache: "no-store",
        timeoutMs: 7500,
      });
    const engine = new VoiceEngine({
      user: uid,
      native,
      send,
      requestMic,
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
        const stored = await native!.pending();
        if (!current) return;
        const event = stored
          ? (JSON.parse(stored) as { room: string; thread: string; action: string; recipient: string })
          : null;
        if (event && event.recipient === uid) {
          if (event.action === "return" && engine.room?.id === event.room) {
            engine.minimize(false);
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
    let resolving = false,
      lastAttempt = 0;
    async function checkPilot() {
      if (!current || active || resolving || Date.now() - lastAttempt < 60_000) return;
      lastAttempt = Date.now();
      resolving = true;
      try {
        const policy = await api<{ enabled: boolean; groups?: boolean }>("/v1/voice/pilot", {
          cache: "no-store",
          timeoutMs: 5500,
        });
        if (!current) return;
        if (!policy.enabled) {
          native!.account("");
          return;
        }
        native!.account(uid!);
        active = true;
        unsubscribe = liveReads.subscribe("/v1/messages/inbox", reconcile, 30_000);
        setPilot({ engine, groups: !!policy.groups, send });
        void reconcile();
      } catch {
        /* Older Workers do not expose the pilot. Keep their chat experience intact. */
      } finally {
        resolving = false;
      }
    }
    const changes = DeviceEventEmitter.addListener("KampusVoice", (event: string) => {
      if (!active || !current) return;
      if (event === "pulse") void engine.pulse();
      else if (event === "reconnecting" || event === "connected") engine.connection(event === "connected");
      else if (event === "lost" || event === "failed") void engine.leave("Call disconnected.");
      else void reconcile();
    });
    const focus = AppState.addEventListener("change", (s) => {
      if (s === "active") void (active ? reconcile() : checkPilot());
    });
    void checkPilot();
    return () => {
      current = false;
      changes.remove();
      focus.remove();
      unsubscribe?.();
      engine.dispose();
    };
  }, [uid, state, toast]);

  useEffect(() => {
    if (!frame?.incoming || !pilot) return;
    const timer = setInterval(() => void pilot.engine.pulse(), 2400);
    return () => clearInterval(timer);
  }, [frame?.incoming, pilot]);
  return (
    <Calls.Provider value={pilot}>
      {/* Reserve space for a minimized call so header actions remain reachable. */}
      {frame && pilot && uid ? <CallSurface me={uid} frame={frame} engine={pilot.engine} /> : null}
      {children}
    </Calls.Provider>
  );
}

export function VoiceCallAction({ kind, threadId }: { kind: VoiceKind; threadId?: string | undefined }) {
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
          /* Keep the previous banner until a successful refresh. */
        } finally {
          loading = false;
        }
      }
      void peek();
      const timer = kind === "group" ? setInterval(() => void peek(), 10000) : undefined;
      return () => {
        focused = false;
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
    void controller.engine.start(kind, threadId, randomUUID()).finally(() => setWorking(false));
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

function CallSurface({ frame, me, engine }: { frame: Frame; me: string; engine: VoiceEngine }) {
  const { theme: t, isDark } = useAppearance();
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const quiet = useReducedMotionPreference();
  const [now, setNow] = useState(Date.now);
  const { room, muted, speaker, minimized, incoming, connected } = frame;
  useEffect(() => {
    if (!connected) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [connected]);
  const own = room.participants.find((p) => p.id === me);
  const peer = room.participants.find((p) => p.id !== me);
  const group = room.kind === "group";
  const label = callLabel(frame, now);
  const colors = useMemo<readonly [string, string, string]>(
    () => (isDark ? ["#402720", "#281D1A", "#201715"] : ["#FFFBF4", "#F5D3BB", "#EAA77E"]),
    [isDark],
  );
  const small = height < 665;
  const end = () => void engine.leave();
  const speakerToggle = () => void engine.toggle("speaker");
  const muteToggle = () => void engine.toggle("muted");
  if (minimized && !incoming)
    return (
      <View
        style={{
          backgroundColor: t.canvas,
          paddingHorizontal: 12,
          paddingTop: Math.max(10, insets.top + 6),
          paddingBottom: 8,
        }}
      >
        <View style={s.mini}>
          <Pressable
            style={s.open}
            accessibilityRole="button"
            onPress={() => engine.minimize(false)}
            accessibilityLabel="Return to voice call"
          >
            {group ? (
              <Ionicons name="people" size={27} color="#fff" />
            ) : (
              <ProfileAvatar name={room.title} size={38} imageUrl={peer?.imageUrl} />
            )}
            <View style={{ flex: 1, gap: 2 }}>
              <Text numberOfLines={1} style={{ fontFamily: t.font.semibold, color: "#FFF" }}>
                {room.title}
              </Text>
              <Text style={[s.time, { fontSize: 13, color: "#F3CDB2" }]}>{label}</Text>
            </View>
          </Pressable>
          {connected ? (
            <Button
              icon={speaker ? "volume-high" : "volume-medium-outline"}
              active={speaker}
              label="Speaker"
              onPress={speakerToggle}
              mini
            />
          ) : null}
          <Button icon="call" danger label="Hang up" onPress={end} mini />
        </View>
      </View>
    );
  return (
    <Modal
      animationType={quiet ? "none" : "fade"}
      statusBarTranslucent
      navigationBarTranslucent
      visible
      onRequestClose={() => {
        if (!incoming) engine.minimize(true);
      }}
    >
      <LinearGradient
        colors={colors}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ flex: 1, paddingTop: insets.top + 10, paddingBottom: insets.bottom + 25 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", marginHorizontal: 16 }}>
          {incoming ? (
            <View style={{ width: 44 }} />
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Minimize call"
              onPress={() => engine.minimize(true)}
              style={[s.round, { width: 44, height: 44, backgroundColor: t.surfaceGlassStrong }]}
            >
              <Ionicons name="chevron-down" color={t.text} size={25} />
            </Pressable>
          )}
          <Text
            style={{
              flex: 1,
              textAlign: "center",
              color: t.textMuted,
              fontSize: 14,
              fontFamily: t.font.medium,
            }}
          >
            {group ? "Group voice call" : "KampusOne voice call"}
          </Text>
          <View style={{ width: 44 }} />
        </View>
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center", padding: 16 }}
        >
          {!group ? (
            <View style={s.halo}>
              <ProfileAvatar name={room.title} imageUrl={peer?.imageUrl} size={small ? 90 : 126} />
            </View>
          ) : null}
          <Text
            numberOfLines={2}
            style={{
              color: t.text,
              textAlign: "center",
              fontFamily: t.font.displayStrong,
              fontSize: small ? 25 : 30,
              marginTop: 16,
            }}
          >
            {room.title}
          </Text>
          <Text style={[s.time, { color: t.textMuted, marginTop: 8, marginBottom: 18 }]}>{label}</Text>
          {group ? (
            <View style={s.people}>
              {room.participants.map((p) => (
                <View
                  key={p.id}
                  style={{
                    alignItems: "center",
                    paddingVertical: 10,
                    paddingHorizontal: 3,
                    width: Math.max(86, (width - 42) / 3),
                    gap: 7,
                  }}
                >
                  <ProfileAvatar name={p.name} imageUrl={p.imageUrl} size={small ? 52 : 68} />
                  <Text numberOfLines={1} style={{ fontFamily: t.font.semibold, color: t.text, fontSize: 13 }}>
                    {p.id === me ? "You" : p.name}
                  </Text>
                  <Ionicons
                    name={(p.id === me ? muted : p.muted) ? "mic-off" : "mic"}
                    color={t.textMuted}
                    size={15}
                  />
                </View>
              ))}
            </View>
          ) : null}
          {group ? (
            <Text style={{ color: t.textMuted, fontFamily: t.font.medium }}>
              {room.participants.length} of 6{room.full ? "  ·  Full" : ""}
            </Text>
          ) : null}
        </ScrollView>
        {!incoming && !group && own ? (
          <View style={[s.self, { backgroundColor: t.surfaceGlassStrong, marginBottom: small ? 14 : 30 }]}>
            <ProfileAvatar name={own.name} imageUrl={own.imageUrl} size={small ? 42 : 55} />
            <Text style={{ fontFamily: t.font.medium, color: t.text, fontSize: 12 }}>
              You {muted ? " · Muted" : ""}
            </Text>
          </View>
        ) : null}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-evenly",
            gap: 8,
            marginHorizontal: 24,
          }}
        >
          {incoming ? (
            <>
              <Button icon="call" label="Decline" danger onPress={end} />
              <Button icon="call" label="Accept" positive onPress={() => void engine.accept()} />
            </>
          ) : (
            <>
              <Button
                icon={speaker ? "volume-high" : "volume-medium-outline"}
                disabled={!connected}
                active={speaker}
                label="Speaker"
                onPress={speakerToggle}
              />
              <Button icon="call" danger label={group ? "Leave" : "End"} onPress={end} />
              <Button
                icon={muted ? "mic-off" : "mic-outline"}
                active={muted}
                disabled={!connected}
                label={muted ? "Unmute" : "Mute"}
                onPress={muteToggle}
              />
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
  const { theme: t, isDark } = useAppearance();
  return (
    <Pressable
      disabled={disabled}
      accessibilityLabel={label}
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
            height: mini ? 44 : 62,
            width: mini ? 44 : 62,
            backgroundColor: danger
              ? "#C7352E"
              : positive
                ? "#236D4B"
                : active
                  ? "#FFF"
                  : mini
                    ? "#554741"
                    : isDark
                      ? "rgba(255,255,255,0.16)"
                      : "rgba(66,36,19,0.23)",
          },
        ]}
      >
        <Ionicons
          name={icon}
          color={active ? "#231B16" : danger || positive || mini ? "#FFF" : t.text}
          size={mini ? 20 : 26}
          style={danger ? { transform: [{ rotate: "135deg" }] } : undefined}
        />
      </View>
      {!mini ? <Text style={{ fontFamily: t.font.semibold, color: t.text, fontSize: 13 }}>{label}</Text> : null}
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
    backgroundColor: "#261F1C",
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    padding: 8,
    paddingLeft: 14,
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
  people: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", maxWidth: "100%" },
  time: { fontSize: 18, fontFamily: "Inter_500Medium", fontVariant: ["tabular-nums"] },
  self: {
    alignSelf: "flex-end",
    marginRight: 26,
    paddingHorizontal: 14,
    paddingVertical: 19,
    gap: 12,
    borderRadius: 23,
    alignItems: "center",
  },
  round: { borderRadius: 40, alignItems: "center", justifyContent: "center" },
});
