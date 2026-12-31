import { useCallback, useRef, useState } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import { View, Text, Pressable, type ScrollView } from "react-native";
import { useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { api, ApiError } from "@/src/lib/api";
import { useLiveRefresh } from "@/src/lib/live-updates";
import {
  supportAttempt, supportRequests, supportStatusLabel, ticketTitle, ticketTurns,
  type SupportRequest, type SupportTurn,
} from "@/src/lib/support-requests";
import { KeyboardScrollView } from "./keyboard-viewport";
import { useReducedMotionPreference } from "./visual-system";
import { SkeletonBlock } from "./skeleton";
import { IconKey, KButton, useInk } from "./kira-design";

const endpoint = "/v1/account/support";
const row = { flexDirection: "row" as const, alignItems: "center" as const, gap: 10 };

function stamp(date: string | null) {
  if (!date || !Number.isFinite(Date.parse(date))) return "";
  return new Date(date).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function Bubble({ turn }: { turn: SupportTurn }) {
  const { t, ink, paper, muted, pale, line, clay } = useInk();
  const mine = turn.author === "you";
  const meta = { color: muted, fontFamily: t.font.medium, fontSize: 11, lineHeight: 17 };
  if (turn.author === "system") return <Text style={{ ...meta, textAlign: "center", paddingVertical: 6 }}>{turn.body}</Text>;
  return (
    <View style={{ maxWidth: "88%", alignSelf: mine ? "flex-end" : "flex-start", gap: 5 }}>
      <View style={{
        borderRadius: 19, borderBottomLeftRadius: mine ? 19 : 5, borderBottomRightRadius: mine ? 5 : 19,
        paddingVertical: 11, paddingHorizontal: 15, backgroundColor: mine ? pale : paper,
        borderColor: mine ? pale : line, borderWidth: 1, gap: 4,
      }}>
        {!mine && <Text style={{ ...meta, fontFamily: t.font.semibold, color: turn.author === "guide" ? muted : clay }}>{turn.authorName}</Text>}
        <Text selectable style={{ fontFamily: t.font.body, color: ink, fontSize: 15, lineHeight: 22 }}>{turn.body}</Text>
      </View>
      {!!turn.createdAt && <Text style={{ ...meta, marginHorizontal: 4, textAlign: mine ? "right" : "left" }}>{stamp(turn.createdAt)}</Text>}
    </View>
  );
}

export function TicketSummary({ ticket, open }: { ticket: SupportRequest; open(): void }) {
  const { t, ink, muted, soft, line, clay, pale } = useInk();
  const latest = ticketTurns(ticket).at(-1);
  const waiting = ticket.status === "WAITING_ON_STUDENT";
  const resolved = ticket.status === "RESOLVED";
  const sub = { color: muted, fontFamily: t.font.medium, fontSize: 12, lineHeight: 17 };
  return (
    <Pressable accessibilityRole="button" onPress={open}
      style={({ pressed }) => ({ ...row, borderBottomWidth: 1, borderColor: line, gap: 13, paddingVertical: 17, opacity: pressed ? .65 : 1 })}>
      <View style={{ backgroundColor: waiting ? pale : soft, width: 44, height: 44, borderRadius: 16, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name={resolved ? "checkmark-done" : waiting ? "chatbubbles" : "headset-outline"} size={21} color={waiting ? clay : ink} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={row}>
          <Text style={{ ...sub, flex: 1, color: waiting ? clay : muted, fontFamily: t.font.semibold }}>{supportStatusLabel(ticket.status)}</Text>
          <Text style={sub}>#{ticket.id.slice(0,8).toUpperCase()}</Text>
        </View>
        <Text numberOfLines={2} style={{ color: ink, fontFamily: t.font.bold, fontSize: 16, lineHeight: 22 }}>{ticketTitle(ticket.subject)}</Text>
        <Text numberOfLines={2} style={{ ...sub, fontSize: 13, lineHeight: 19 }}>{latest ? (latest.author === "you" ? "You · " : "") + latest.body : "View conversation"}</Text>
      </View>
      <Ionicons name="chevron-forward" size={17} color={muted} />
    </Pressable>
  );
}

/** Mounted per ticket so drafts and stale requests cannot move between threads. */
export function SupportThread({ id, initial, onBack }: { id: string; initial: SupportRequest | undefined; onBack(): void }) {
  const { t, ink, muted, paper, line, pale, soft, clay, d } = useInk();
  const reduced = useReducedMotionPreference();
  const [ticket, setTicket] = useState(initial);
  const [text, setText] = useState("");
  const [readError, setReadError] = useState("");
  const [sendError, setSendError] = useState("");
  const [busy, setBusy] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const [height, setHeight] = useState(42);
  const [unseen, setUnseen] = useState(false);
  const scroller = useRef<ScrollView>(null);
  const stick = useRef(true);
  const arrived = useRef(false);
  const request = useRef<AbortController | null>(null);
  const pending = useRef<ReturnType<typeof supportAttempt> | null>(null);
  const sending = useRef(false);
  const active = useRef(false);
  const path = endpoint + "/" + id;
  const refresh = useCallback(async () => {
    if (!active.current || sending.current || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const options = { signal: controller.signal, cache: "no-store" as const };
    try {
      let result: SupportRequest | undefined;
      let previousVersion = false;
      try {
        const payload = await api<{ request: unknown }>(path, options);
        result = supportRequests({ requests: [payload.request] })[0];
      } catch (error) {
        if (!(error instanceof ApiError) || ![404, 503].includes(error.status)) throw error;
        const payload = await api<{ threaded?: boolean; requests: unknown[] }>(endpoint, options);
        result = supportRequests(payload).find(item => item.id === id);
        if (!result || payload.threaded) throw error;
        previousVersion = true;
      }
      if (!result || result.id !== id) throw new Error("This ticket is unavailable.");
      if (controller.signal.aborted) return;
      setTicket(result);
      setLegacy(previousVersion);
      setReadError("");
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) setTicket(undefined);
      setReadError(error instanceof Error ? error.message : "Couldn’t load this ticket.");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [path, id]);
  useFocusEffect(useCallback(() => {
    active.current = true;
    void refresh();
    return () => {
      active.current = false;
      request.current?.abort();
      request.current = null;
    };
  }, [refresh]));
  // Support push events use the same account notification stream as the inbox.
  useLiveRefresh("/v1/notifications/inbox", refresh, 30_000, !!ticket && !legacy);
  function scroll(animated: boolean) {
    stick.current = true;
    setUnseen(false);
    scroller.current?.scrollToEnd({ animated: animated && !reduced });
  }
  async function submit() {
    if (!ticket || legacy || !text.trim() || sending.current) return;
    const draft = supportAttempt(pending.current, text);
    pending.current = draft;
    sending.current = true;
    request.current?.abort();
    request.current = null;
    setBusy(true);
    setSendError("");
    let sent = false;
    try {
      const result = await api<{ messageId: string; status: string }>(path + "/messages", {
        method: "POST", body: JSON.stringify(draft),
      });
      if (!result?.messageId) throw new Error("Delivery is unconfirmed. Retry to check your reply.");
      sent = true;
      pending.current = null;
      stick.current = true;
      setText("");
      setHeight(42);
      setTicket(current => !current || !current.messages.length || current.messages.some(m => m.id === result.messageId) ? current : ({
        ...current, status: result.status ?? "OPEN",
        messages: [...current.messages, { id: result.messageId, author: "you", authorName: "You", body: draft.body, createdAt: new Date().toISOString() }],
      }));
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "Delivery is unconfirmed. Retry your reply.");
    } finally {
      sending.current = false;
      setBusy(false);
      if (sent) void refresh();
    }
  }
  const turns = ticket ? ticketTurns(ticket) : [];
  const small = { color: muted, fontFamily: t.font.medium, fontSize: 12, lineHeight: 18 };
  const agent = turns.find(turn => turn.author === "support");
  const latestAgent = [...turns].reverse().find(turn => turn.author === "support");
  return (
    <View style={{ flex: 1 }}>
      <View style={{ ...row, paddingHorizontal: 8, paddingVertical: 10, borderBottomWidth: 1, borderColor: line }}>
        <IconKey icon="arrow-back" label="My tickets" onPress={onBack} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: t.font.bold, color: ink, fontSize: 16 }} numberOfLines={1}>{ticket ? ticketTitle(ticket.subject) : "Support"}</Text>
          <Text style={small}>#{id.slice(0,8).toUpperCase()}{ticket ? "  ·  " + supportStatusLabel(ticket.status) : ""}</Text>
        </View>
        <IconKey icon="refresh" label="Refresh conversation" onPress={() => void refresh()} disabled={busy} />
      </View>
      <LinearGradient colors={d ? ["#321E18",paper,soft] : ["#FFEDDF",paper,"#FFF6EF"]} start={{x:1,y:0}} end={{x:0,y:1}} style={{ flex: 1 }}>
        {!!latestAgent && ticket?.status !== "RESOLVED" && !legacy &&
          <View accessibilityLiveRegion="polite" style={{...row,paddingHorizontal:18,paddingVertical:13}}>
            <Ionicons name="headset-outline" size={19} color={clay}/>
            <Text style={{ ...small, color:ink,flex:1 }}>Connected with <Text style={{fontFamily:t.font.semibold}}>{latestAgent.authorName}</Text></Text>
          </View>}
        {!!readError && <View style={{ ...row, backgroundColor: pale, paddingHorizontal: 16 }}>
          <Text accessibilityRole="alert" style={{ ...small, flex: 1 }}>{readError}</Text>
          <Pressable accessibilityRole="button" onPress={() => void refresh()} style={{ paddingVertical: 14 }}><Text style={{ ...small, color: clay }}>Retry</Text></Pressable>
        </View>}
        {ticket ? (
          <KeyboardScrollView ref={scroller} style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, justifyContent: "flex-end", padding: 17, gap: 12 }}
            keyboardDismissMode="on-drag" scrollEventThrottle={48}
            onScroll={({ nativeEvent: e }) => {
              stick.current = e.contentSize.height - e.layoutMeasurement.height - e.contentOffset.y < 88;
              if (stick.current && unseen) setUnseen(false);
            }}
            onLayout={() => { if (stick.current) scroll(false); }}
            onContentSizeChange={() => {
              if (stick.current) scroll(arrived.current);
              else setUnseen(true);
              arrived.current = true;
            }}>
            {turns.map((turn, index) => (
              <View key={turn.id} style={{ gap: 12 }}>
                {!!agent && agent.id === turn.id && turns[index - 1]?.author !== "system" &&
                  <Text style={{ ...small, textAlign: "center", paddingVertical: 6 }}>{agent.authorName} joined the conversation</Text>}
                <Bubble turn={turn} />
              </View>
            ))}
            {!agent && <Text style={{ ...small, textAlign: "center", marginVertical: 10 }}>Sent to the support team</Text>}
          </KeyboardScrollView>
        ) : !readError ? (
          <View accessibilityLabel="Loading ticket" accessibilityState={{busy:true}} style={{ flex:1, justifyContent:"flex-end", padding:18, gap:16 }}>
            {[1,2,3,4].map(n => <SkeletonBlock key={n} radius={18} height={n%2 ? 62 : 94} width={n%2 ? "56%" : "78%"} style={{ alignSelf:n%2 ? "flex-end":"flex-start" }} />)}
          </View>
        ) : null}
        {unseen && <Pressable accessibilityRole="button" style={{ alignSelf: "center", padding: 10, backgroundColor: paper, borderRadius: 12 }} onPress={() => scroll(true)}>
          <Text style={{ ...small, color: clay }}>Latest messages ↓</Text>
        </Pressable>}
      </LinearGradient>
      {legacy ? <Text style={{ ...small, padding: 18 }}>This ticket is read only while support is being updated.</Text> : ticket ? (
        <View style={{ paddingHorizontal: 15, paddingVertical: 10, backgroundColor: soft, gap: 8 }}>
          {ticket.status === "RESOLVED" && <Text style={{ ...small, textAlign: "center" }}>Reply to reopen this ticket.</Text>}
          {!!sendError && <View style={row}>
            <Text style={{ ...small, flex: 1, color: t.error }} accessibilityRole="alert">{sendError}</Text>
            <KButton secondary label="Retry" onPress={() => void submit()} disabled={busy} />
          </View>}
          <View style={{ ...row, alignItems: "flex-end", borderRadius: 24, borderColor: line, borderWidth: 1, padding: 5, paddingLeft: 16, backgroundColor: paper }}>
            <TextInput accessibilityLabel="Reply to support" multiline maxLength={4000} value={text} editable={!busy}
              placeholder="Reply to support…" placeholderTextColor={muted}
              onChangeText={value => { setText(value); setSendError(""); if (!value) setHeight(42); }}
              onContentSizeChange={e => setHeight(Math.max(42, Math.ceil(e.nativeEvent.contentSize.height)))}
              scrollEnabled={height >= 128} textAlignVertical="top"
              style={{ color: ink, fontFamily: t.font.body, fontSize: 15, lineHeight: 22, flex: 1, paddingVertical: 10, height: Math.min(height,128) }} />
            <Pressable accessibilityLabel={busy ? "Sending reply" : "Send reply"} accessibilityRole="button"
              disabled={busy || !text.trim()} onPress={() => void submit()}
              style={{ width:44, height:44, alignItems:"center", justifyContent:"center", borderRadius:22, backgroundColor: text.trim() ? clay : pale }}>
              <Ionicons name={busy ? "time-outline" : "arrow-up"} size={22} color={text.trim() ? d ? "#2a140b" : "#fff" : clay} />
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}
