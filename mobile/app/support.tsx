import { ToolButton, ToolPage, ToolField } from "@/src/components/toolkit";
import { useState, useRef, useCallback } from "react";
import { ResponsiveInput as TextInput } from "@/src/components/responsive-input";
import {
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  View,
  type ScrollView,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useFocusEffect, router } from "expo-router";
import { KeyboardScrollView } from "@/src/components/keyboard-viewport";
import { KButton, IconKey, useInk, Reveal, WorkStatus, type Glyph } from "@/src/components/kira-design";
import { ListSkeleton } from "@/src/components/skeleton";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { useAuth } from "@/src/auth/auth-context";
import { api } from "@/src/lib/api";
import { guide, transcript, supportTopic, type Topic, type Line } from "@/src/lib/support-guide";
import { SupportThread, TicketSummary } from "@/src/components/support-thread";
import { supportAttempt, supportRequests, supportTicketId, type SupportRequest } from "@/src/lib/support-requests";

const suggestions: [Glyph, string, string][] = [
  ["person-outline", "Account", "I need help with my account"],
  ["card-outline", "Payments", "I have a payment issue"],
  ["bag-handle-outline", "Orders", "I need help with an order"],
  ["book-outline", "Kira & study", "I need help with Kira"],
  ["calendar-outline", "Timetable", "My timetable isn't right"],
  ["map-outline", "Map", "I found a campus map issue"],
];
const endpoint = "/v1/account/support";
export default function Support() {
  const { user, profile } = useAuth();
  const params = useLocalSearchParams<{ request?: string; ticket?: string; history?: string }>();
  const ticket = supportTicketId(params.request ?? params.ticket);
  return (
    <Conversation
      key={JSON.stringify([user?.id, user?.universityId, ticket, params.history])}
      initial={ticket}
      inbox={!!ticket || params.history === "1" || !!params.request || !!params.ticket}
      name={profile?.first_name || "there"}
    />
  );
}

function Conversation({ name, initial, inbox }: { name: string; initial: string | undefined; inbox: boolean }) {
  const { category } = useLocalSearchParams<{ category?: string }>();
  const preset = supportTopic(category);
  const { t, ink, paper, muted, clay, pale, d, line, soft } = useInk();
  const reduced = useReducedMotionPreference();
  const [subject, setSubject] = useState("");
  const [guided, setGuided] = useState(false);
  const [topic, assign] = useState<Topic | undefined>(preset);
  const [lines, append] = useState<Line[]>([]),
    [text, type] = useState(""),
    [review, request] = useState(false);
  const [history, show] = useState(inbox),
    [error, fail] = useState("");
  const [busy, wait] = useState(false),
    [loading, load] = useState(false),
    [tickets, list] = useState<SupportRequest[]>([]);
  const [readError, warn] = useState(""),
    [opened, expand] = useState(initial ?? "");
  const attempt = useRef<ReturnType<typeof supportAttempt> | null>(null);
  useFocusEffect(useCallback(() => {
    if (!history) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (opened) expand("");
      else show(false);
      return true;
    });
    return () => back.remove();
  }, [history, opened]));
  const sending = useRef(false),
    reading = useRef<AbortController | null>(null);
  const scroller = useRef<ScrollView>(null),
    field = useRef<TextInput>(null);
  const refresh = useCallback(async () => {
    reading.current?.abort();
    const ctl = new AbortController();
    reading.current = ctl;
    load(true);
    warn("");
    try {
      const payload = await api<unknown>(endpoint, { cache: "no-store", signal: ctl.signal });
      if (!ctl.signal.aborted) list(supportRequests(payload));
    } catch (e) {
      if (!ctl.signal.aborted) warn(e instanceof Error ? e.message : "Can’t load tickets right now.");
    } finally {
      if (!ctl.signal.aborted) load(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      if (history && !opened) void refresh();
      return () => reading.current?.abort();
    }, [history, opened, refresh]),
  );
  const [inputHeight, resize] = useState(44);
  const draft: Line[] = text.trim() ? [...lines, { who: "You", text: text.trim() }] : lines;
  const body = transcript(draft);
  function add(value: string) {
    if (sending.current || !value.trim()) return;
    const user = value.trim(),
      { answer, escalate, topic: kind } = guide(user);
    const next: Line[] = [...lines, { who: "You", text: user }];
    if (!review) next.push({ who: "Guide", text: answer });
    if (transcript(next).length > 4000) {
      fail("Tickets can hold 4,000 characters. Shorten this message or send the conversation so far.");
      return;
    }
    if (kind && !preset && (!topic || kind === "SAFETY" || topic === "ACCOUNT")) assign(kind);
    if (escalate || lines.length >= 2) request(true);
    resize(44);
    append(next);
    type("");
    fail("");
    Keyboard.dismiss();
  }
  function reset() {
    if (sending.current) return;
    attempt.current = null;
    resize(44);
    append([]);
    type("");
    assign(preset);
    request(false);
    fail("");
    show(false);
    setGuided(false);
  }
  async function submit() {
    if (sending.current || !review || !draft.length) return;
    if (body.length > 4000) {
      fail("Shorten the last message. A ticket can include 4,000 characters.");
      return;
    }
    const inferred = guide(text).topic;
    const category = preset ?? (inferred === "SAFETY" ? inferred : topic ?? inferred ?? "ACCOUNT");
    sending.current = true;
    wait(true);
    fail("");
    const subject = draft
      .filter((l) => l.who === "You")
      .map((l) => l.text)
      .join(" · ")
      .replace(/\s+/g, " ")
      .slice(0, 120);
    try {
      attempt.current = supportAttempt(attempt.current, body);
      const result = await api<{ id: string }>(endpoint, {
        method: "POST",
        body: JSON.stringify({ category, subject: "App support · " + subject, ...attempt.current }),
      });
      if (!result?.id)
        throw new Error("Check My tickets before trying again. Delivery couldn’t be confirmed.");
      Keyboard.dismiss();
      append([]);
      type("");
      resize(44);
      assign(preset);
      request(false);
      attempt.current = null;
      expand(result.id);
      show(true);
    } catch (e) {
      fail(
        (e instanceof Error ? e.message : "Couldn’t confirm delivery.") +
          " Check My tickets before retrying. Your messages are still here.",
      );
    } finally {
      sending.current = false;
      wait(false);
    }
  }
  const copy = { fontFamily: t.font.body, fontSize: 14, lineHeight: 21, color: ink };
  const small = { fontFamily: t.font.medium, fontSize: 12, lineHeight: 17, color: muted };
  const row = { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 };
  if (!history && !guided) {
    async function sendRequest() {
      if (sending.current || subject.trim().length < 3 || text.trim().length < 5) return;
      sending.current = true;
      wait(true);
      fail("");
      Keyboard.dismiss();
      try {
        attempt.current = supportAttempt(attempt.current, text);
        const result = await api<{id:string}>(endpoint, {
          method:"POST", body:JSON.stringify({category:preset ?? "ACCOUNT",subject:subject.trim(),...attempt.current})
        });
        if (!supportTicketId(result.id)) throw Error("Check My tickets before trying again. Delivery couldn’t be confirmed.");
        type(""); setSubject(""); attempt.current = null;
        expand(result.id); show(true);
      } catch (e) { fail(e instanceof Error ? e.message : "Could not send your request."); }
      finally { sending.current = false; wait(false); }
    }
    return <ToolPage title="Help & support" action={<Pressable accessibilityRole="button" onPress={()=>show(true)} style={{...row,minHeight:44}}>
      <Ionicons name="ticket-outline" color={clay} size={18}/><Text style={{...small,color:clay,fontFamily:t.font.bold}}>My tickets</Text>
    </Pressable>}>
      <ToolField label="Subject" maxLength={160} value={subject} editable={!busy} onChangeText={value=>{setSubject(value);attempt.current=null}}/>
      <ToolField label="How can we help?" maxLength={4000} value={text} editable={!busy} onChangeText={type} multiline/>
      {!!error && <Text accessibilityRole="alert" style={{...copy,color:t.error,marginBottom:10}}>{error}</Text>}
      <ToolButton label={busy ? "Sending…" : "Send request"} disabled={busy || subject.trim().length < 3 || text.trim().length < 5} onPress={()=>void sendRequest()}/>
      <ToolButton secondary label="Ask the support guide" disabled={busy} onPress={()=>{setGuided(true);fail("");attempt.current=null}}/>
    </ToolPage>;
  }
  const hero = !history && !lines.length && !review;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: paper }}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{ width: "100%", alignSelf: "center", maxWidth: 560, flex: 1 }}
      >
        {history && opened ? (
          <SupportThread key={opened} id={opened} initial={tickets.find(t => t.id === opened)} onBack={() => expand("")} />
        ) : <>
        <View style={{ ...row, paddingHorizontal: 12, paddingVertical: 6 }}>
          <IconKey
            icon="arrow-back"
            label="Go back"
            onPress={() =>
              history ? show(false) : router.canGoBack() ? router.back() : router.replace("/settings")
            }
          />
          <Text style={{ flex: 1, color: ink, fontFamily: t.font.displayStrong, fontSize: 20 }}>
            {history ? "My tickets" : "Help & support"}
          </Text>
          {history ? (
            <IconKey
              icon="refresh"
              label="Refresh tickets"
              disabled={loading}
              onPress={() => void refresh()}
            />
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                Keyboard.dismiss();
                show(true);
              }}
              style={{ ...row, minHeight: 44, paddingHorizontal: 10 }}
            >
              <Ionicons name="ticket-outline" color={clay} size={20} />
              <Text style={{ ...small, color: clay, fontFamily: t.font.semibold }}>My tickets</Text>
            </Pressable>
          )}
        </View>
        <LinearGradient
          colors={[paper, history ? paper : soft]}
          style={{ flex: 1 }}
        >
          <KeyboardScrollView
            key={String(history)}
            ref={scroller}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            style={{ flex: 1 }}
            contentContainerStyle={{ flexGrow: 1, padding: 18, gap: history ? 0 : 14 }}
            onContentSizeChange={() => {
              if (!history && !hero) scroller.current?.scrollToEnd({ animated: !reduced });
            }}
          >
            {history ? (
              <>
                <View style={{ ...row, justifyContent:"space-between", marginBottom:8 }}>
                  <Text style={{ ...small, flex:1 }}>Tap a ticket to read and reply.</Text>
                  <Pressable accessibilityRole="button" onPress={reset} style={{ ...row, paddingHorizontal:13, minHeight:44, backgroundColor:pale, borderRadius:14 }}>
                    <Ionicons name="add" color={clay} size={18}/>
                    <Text style={{ ...small, color:clay, fontFamily:t.font.bold }}>New ticket</Text>
                  </Pressable>
                </View>
                {loading && !tickets.length && <ListSkeleton count={5} />}
                {!!readError && (
                  <Text accessibilityRole="alert" style={{ ...copy, color: t.error }}>
                    {readError}
                  </Text>
                )}
                {!loading && !readError && !tickets.length && (
                  <View style={{ gap: 16, alignItems: "center", marginTop: 80 }}>
                    <Ionicons name="ticket-outline" size={36} color={clay} />
                    <Text style={{ ...copy, color: muted }}>No support tickets yet.</Text>
                    <KButton secondary label="Ask for help" onPress={() => show(false)} />
                  </View>
                )}
                {tickets.map(item => <TicketSummary key={item.id} ticket={item} open={() => expand(item.id)} />)}
              </>
            ) : hero ? (
              <>
                <Reveal style={{ marginTop: 4 }}>
                  <LinearGradient
                    start={{x: 0, y: .35}} end={{x: 1, y: .9}}
                    colors={d ? ["#231815", "#3c2119", "#592918"] : ["#fff4ea", "#ffe8d8", "#ffd4bb"]}
                    style={{ borderRadius: 24, padding: 22, gap: 9 }}
                  >
                    <Text numberOfLines={1} style={{ ...copy, fontFamily: t.font.semibold, color: clay }}>Hi, {name}</Text>
                    <Text style={{ color: ink, fontFamily: t.font.displayStrong, fontSize: 30, lineHeight: 38, letterSpacing: -.9 }}>
                      How can we <Text style={{ color: clay, fontFamily: t.font.calligraphy }}>help?</Text>
                    </Text>
                    <Text style={{ ...copy, maxWidth: 320 }}>Choose a topic for quick answers or send a ticket to the support team.</Text>
                    <Pressable accessibilityRole="button" onPress={() => { request(true); field.current?.focus(); }}
                      style={({ pressed }) => ({ ...row, marginTop: 6, alignSelf: "flex-start", minHeight: 46,
                        paddingHorizontal: 16, borderRadius: 23, backgroundColor: ink, opacity: pressed ? .7 : 1 })}>
                      <Ionicons name="headset-outline" size={17} color={paper} />
                      <Text style={{...copy, color: paper, fontFamily: t.font.semibold}}>Talk to a person</Text>
                    </Pressable>
                  </LinearGradient>
                </Reveal>
                <Reveal delay={60} style={{ gap: 12, marginTop: 8 }}>
                  <Text style={{ ...copy, fontFamily: t.font.bold, fontSize: 16 }}>Quick answers</Text>
                  <View style={{ ...row, flexWrap: "wrap" }}>
                    {suggestions.map(([icon, label, q]) => (
                      <Pressable key={label} accessibilityRole="button" onPress={() => add(q)}
                        style={({ pressed }) => ({
                          ...row, flexGrow: 1, flexBasis: "46%", padding: 14, minHeight: 60, borderRadius: 16,
                          backgroundColor: pressed ? pale : paper, borderWidth: 1, borderColor: line,
                        })}>
                        <Ionicons name={icon} size={20} color={clay} />
                        <Text style={{ ...copy, flex: 1, fontFamily: t.font.semibold, fontSize: 13 }}>{label}</Text>
                      </Pressable>
                    ))}
                  </View>
                </Reveal>
              </>
            ) : (
              <>
                {lines.map((msg, i) => (
                  <Reveal
                    key={i}
                    style={{ alignSelf: msg.who === "You" ? "flex-end" : "flex-start", maxWidth: "92%" }}
                  >
                    <View
                      style={{
                        padding: 14,
                        borderRadius: 18,
                        borderBottomLeftRadius: msg.who === "You" ? 18 : 5,
                        borderBottomRightRadius: msg.who === "You" ? 5 : 18,
                        borderWidth: 1, borderColor: msg.who === "You" ? pale : line,
                        backgroundColor: msg.who === "You" ? pale : paper,
                        gap: 5,
                      }}
                    >
                      <Text style={{ ...small, color: clay }}>
                        {msg.who === "You" ? "You" : "KampusOne guide"}
                      </Text>
                      <Text style={copy} selectable>
                        {msg.text}
                      </Text>
                    </View>
                  </Reveal>
                ))}
                {busy ? (
                  <WorkStatus label="Sending your conversation…" />
                ) : review ? (
                  <Reveal style={{ padding: 18, gap: 10, backgroundColor: pale, borderRadius: 20 }}>
                    <View style={row}>
                      <Ionicons name="headset-outline" size={20} color={clay} />
                      <Text style={{ ...copy, fontFamily: t.font.bold, fontSize: 16 }}>Talk to the support team</Text>
                    </View>
                    <Text style={copy}>{lines.length
                      ? "Send this conversation with any final details below. You can reply in My tickets."
                      : "Describe what happened. Your conversation with the team will appear in My tickets."}</Text>
                    <Pressable accessibilityRole="button" onPress={() => { request(false); fail(""); }} style={{ ...row, minHeight: 44 }}>
                      <Ionicons name="arrow-back" size={17} color={clay} />
                      <Text style={{ ...copy, fontFamily: t.font.semibold, color: clay }}>Back to guide</Text>
                    </Pressable>
                  </Reveal>
                ) : null}
              </>
            )}
          </KeyboardScrollView>
          {!history && (
            <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 8 }}>
              {!review && !hero && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    request(true);
                    if (!lines.length) field.current?.focus();
                  }}
                  style={{ ...row, minHeight: 44, justifyContent: "center" }}
                >
                  <Ionicons name="headset-outline" color={ink} size={18} />
                  <Text style={{ ...copy, fontFamily: t.font.semibold, fontSize: 13 }}>Talk to a person</Text>
                </Pressable>
              )}
              {!!error && (
                <Text accessibilityRole="alert" style={{ ...small, color: t.error }}>
                  {error}
                </Text>
              )}
              <View
                style={{
                  ...row,
                  borderRadius: 24,
                  padding: 7,
                  paddingLeft: 15,
                  borderWidth: 1,
                  borderColor: line,
                  backgroundColor: d ? soft : paper,
                }}
              >
                <TextInput
                  ref={field}
                  accessibilityLabel="Describe your issue"
                  value={text}
                  multiline
                  maxLength={review ? 3995 : 2800}
                  editable={!busy}
                  onChangeText={(value) => {
                    type(value);
                    if (!value) resize(44);
                    fail("");
                  }}
                  placeholder="What went wrong?"
                  placeholderTextColor={muted}
                  onContentSizeChange={e => resize(Math.max(44, Math.ceil(e.nativeEvent.contentSize.height)))}
                  scrollEnabled={inputHeight >= 128}
                  textAlignVertical="top"
                  style={{ ...copy, flex: 1, height: Math.min(inputHeight, 128), paddingVertical: 10 }}
                />
                {review ? (
                  <KButton label="Send ticket" disabled={!draft.length || busy} onPress={() => void submit()} />
                ) : <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Add message"
                  disabled={busy || !text.trim()}
                  onPress={() => add(text)}
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 19,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: text.trim() ? t.deepBrand : pale,
                  }}
                >
                  <Ionicons name="arrow-up" size={23} color={text.trim() ? "#fff" : clay} />
                </Pressable>}
              </View>
              <Text style={{ ...small, textAlign: "center", color: muted, fontSize: 11 }}>
                Keep passwords, PINs and verification codes private.
              </Text>
            </View>
          )}
        </LinearGradient>
        </>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
