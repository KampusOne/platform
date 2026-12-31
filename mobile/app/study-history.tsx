import { HeaderMenu } from "@/src/components/header-menu";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Modal, Pressable, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { usePreventRemove } from "expo-router/react-navigation";
import { Stack, router, usePathname, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { randomUUID } from "expo-crypto";
import { useAuth } from "@/src/auth/auth-context";
import { useActiveScreen } from "@/src/lib/use-active-screen";
import { api } from "@/src/lib/api";
import { validSharedId } from "@/src/lib/shared-links";
import {
  groupBase,
  studyClock,
  elapsedStudy,
  duration,
  type Insights,
  type ActiveSession,
} from "@/src/lib/group-study";
import { useCampus, row, Action, Hint, useAction } from "@/src/components/campus-ui";
import { ToolPage } from "@/src/components/toolkit";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { StatusBar } from "expo-status-bar";
import { LinearGradient } from "expo-linear-gradient";
import { StudyFloat } from "@/src/components/study-float";
import { KeyboardScrollView } from "@/src/components/keyboard-viewport";
import { StudyInsights } from "@/src/components/study-insights";

export default function StudyHistory() {
  const { id, name, circle } = useLocalSearchParams<{ id?: string; name?: string; circle?: string }>();
  const { user } = useAuth(),
    { copy } = useCampus();
  if (!validSharedId(id))
    return (
      <ToolPage title="Study time">
        <View style={{ gap: 14 }}>
          <Text style={copy}>Open a study group to track your time and see group insights.</Text>
          <Action text="Open study groups" onPress={() => router.push("/communities")} />
          <Action
            variant="link"
            text="Kira conversation history"
            onPress={() => router.push("/ai?history=1")}
          />
        </View>
      </ToolPage>
    );
  return (
    <Timer
      key={[id, circle, user?.id, user?.universityId].join(":")}
      base={groupBase(id, circle !== "1")}
      name={name || "Study group"}
    />
  );
}
function Timer({ base, name }: { base: string; name: string }) {
  const { title, label, clay, t, line, pale, sub, copy, ink } = useCampus(),
    focused = useActiveScreen(),
    { run, busy, error, fail } = useAction(),
    { width } = useWindowDimensions();
  const [data, set] = useState<Insights>(),
    [goal, choose] = useState(25),
    [now, tick] = useState(Date.now()),
    [done, save] = useState<number>(),
    [ask, confirm] = useState(false);
  const session = data?.active,
    version = useRef(0),
    synced = useRef(now),
    request = useRef(randomUUID());
  function received(value: Insights) {
    synced.current = Date.now();
    tick(synced.current);
    set(value);
    if (value.active) choose(value.active.goal_minutes || 25);
    else {
      request.current = randomUUID();
      confirm(false);
    }
  }
  const load = useCallback(async () => {
    const turn = ++version.current;
    try {
      const next = await api<Insights>(base + "/study", { cache: "no-store" });
      if (turn === version.current) {
        received(next);
        fail("");
      }
    } catch (e) {
      if (turn === version.current) fail(e instanceof Error ? e.message : "Couldn’t load study time.");
    }
  }, [base, fail]);
  useEffect(() => {
    if (!focused) return;
    void load();
    return () => {
      version.current++;
    };
  }, [focused, load]);
  const pathname = usePathname();
  const [disconnected, setDisconnected] = useState(false);
  const foreground = pathname === "/study-history" || pathname === "/ai" || pathname === "/calculator";
  // Back and swipe stay silent during reading. Only an explicit menu
  // action may stop the session. Kira and Calculator open over the timer.
  usePreventRemove(!!session || busy, () => {});
  useEffect(() => {
    if (!session || foreground || pathname === "/restricted" || pathname === "/alarm-ring") return;
    if (router.canGoBack()) router.back();
  }, [session, foreground, pathname]);
  const sessionId = session?.id;
  useEffect(() => {
    if (!sessionId || !foreground) return;
    let inFlight = false;
    const controller = new AbortController();
    const pulse = async () => {
      if (AppState.currentState !== "active" || inFlight || controller.signal.aborted) return;
      inFlight = true;
      try {
        const status = await api<{ active: boolean }>(base + "/study/pulse", {
          method: "POST", body: JSON.stringify({ sessionId }), timeoutMs: 10000, signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setDisconnected(false);
        if (status.active === false && pathname === "/study-history") {
          request.current = randomUUID();
          await load();
        }
      } catch {
        if (!controller.signal.aborted) setDisconnected(true);
      } finally {
        inFlight = false;
      }
    };
    void pulse();
    const timer = setInterval(() => void pulse(), 25000);
    const change = AppState.addEventListener("change", state => { if (state === "active") void pulse(); });
    return () => {
      change.remove();
      clearInterval(timer);
      controller.abort();
    };
  }, [sessionId, base, foreground, pathname, load]);
  const elapsed = session ? elapsedStudy(session, now, synced.current) : 0;
  useEffect(() => {
    if (!session || !focused) return;
    tick(Date.now());
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [session, focused]);
  useEffect(() => {
    if (elapsed >= 43200 && focused) void load();
  }, [elapsed >= 43200, focused, load]);
  async function start() {
    const turn = ++version.current;
    const r = await api<{ active: ActiveSession }>(base + "/study/start?presence=1", {
      method: "POST",
      body: JSON.stringify({ requestId: request.current, goalMinutes: goal }),
    });
    if (turn === version.current) {
      save(undefined);
      received({ members: data?.members ?? [], days: data?.days ?? [], active: r.active });
    }
  }
  async function stop() {
    if (!session) return;
    const turn = ++version.current;
    const r = await api<{ session: { seconds: number } }>(base + "/study/stop", {
      method: "POST",
      body: JSON.stringify({ sessionId: session.id }),
    });
    if (turn !== version.current) return;
    confirm(false);
    save(r.session.seconds);
    request.current = randomUUID();
    set(undefined);
    await load();
  }
  const exit = () => (router.canGoBack() ? router.back() : router.replace("/communities"));
  const close = () => {
    if (!busy) confirm(false);
  };
  if (done !== undefined && data && !session)
    return (
      <ToolPage title={name} onBack={exit} onRefresh={() => void load()}>
        <View style={{ gap: 18 }}>
          <Text style={title}>{duration(done)} studied</Text>
          <Text style={copy}>Session saved to your group profile.</Text>
          <StudyInsights base={base} saved={data} open={() => save(undefined)} />
        </View>
      </ToolPage>
    );
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.canvas }}>
      <Stack.Screen options={{ gestureEnabled: !session && !busy }} />
      <View style={{ flex: 1, width: "100%", maxWidth: session ? undefined : 610, alignSelf: "center" }}>
        {session ? (
          <LinearGradient
            colors={[t.canvas, pale, t.canvas]}
            style={{ flex: 1, justifyContent: "center", alignItems: "center", paddingHorizontal: 18 }}
          >
            {focused && <StatusBar hidden />}
            <Text
              adjustsFontSizeToFit
              numberOfLines={1}
              accessibilityLiveRegion="none"
              style={{
                fontSize: Math.min(150, width * 0.205),
                fontFamily: t.font.displayStrong,
                fontVariant: ["tabular-nums"],
                color: ink,
                letterSpacing: -1,
              }}
            >
              {studyClock(elapsed)}
            </Text>
            <View style={{ position: "absolute", right: 16, top: 12 }}>
              <HeaderMenu
                label="Study session options"
                dropdown
                disabled={busy}
                trigger={<Ionicons name="ellipsis-horizontal" size={25} color={ink} />}
                items={[{
                  label: "End study session",
                  icon: "stop-circle-outline",
                  onPress: () => { fail(""); confirm(true); },
                }]}
              />
            </View>
            {disconnected && !ask && <Hint retry={() => void load()}>Reconnecting. Only time confirmed by the server will be saved.</Hint>}
            {!!error && !ask && <Hint retry={() => void load()}>{error}</Hint>}
            <StudyFloat key={session.id} />
            <StudyFloat calculator key={session.id+"-calculator"} />
          </LinearGradient>
        ) : (
          <>
            <View style={{ ...row, padding: 8, borderBottomColor: line, borderBottomWidth: 1 }}>
              <Action icon="arrow-back" hint="Back to group" variant="link" onPress={exit} />
              <Text style={{ ...label, fontSize: 16, flex: 1 }} numberOfLines={1}>
                {name}
              </Text>
            </View>
            <KeyboardScrollView
              contentContainerStyle={{
                paddingHorizontal: 20,
                paddingBottom: 82,
                flexGrow: 1,
                gap: 15,
                justifyContent: "center",
                alignItems: "center",
              }}
            >
              {disconnected && !ask && <Hint retry={() => void load()}>Reconnecting. Only time confirmed by the server will be saved.</Hint>}
            {!!error && !ask && <Hint retry={() => void load()}>{error}</Hint>}
              {!data ? (
                !error ? (
                  <ScreenSkeleton />
                ) : null
              ) : (
                <>
                  <View style={{ backgroundColor: pale, borderRadius: 32, padding: 15 }}>
                    <Ionicons name={"timer-outline"} size={29} color={clay} />
                  </View>
                  <Text style={{ ...label, color: clay, letterSpacing: 1.2, fontSize: 12 }}>FOCUS TIME</Text>
                  <Text
                    accessibilityLiveRegion="none"
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    style={{
                      fontSize: Math.min(86, width * 0.175),
                      fontFamily: t.font.displayStrong,
                      fontVariant: ["tabular-nums"],
                      color: ink,
                    }}
                  >
                    {studyClock(elapsed)}
                  </Text>
                  <Text style={copy}>Choose a focus goal</Text>
                  <View style={{ ...row, flexWrap: "wrap", justifyContent: "center" }}>
                    {[25, 50, 90].map((n) => (
                      <Pressable
                        key={n}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: goal === n }}
                        disabled={busy}
                        onPress={() => choose(n)}
                        style={{
                          minHeight: 45,
                          borderRadius: 12,
                          borderWidth: 1,
                          borderColor: goal === n ? clay : line,
                          backgroundColor: goal === n ? pale : t.surface,
                          justifyContent: "center",
                          paddingHorizontal: 12,
                        }}
                      >
                        <Text style={{ ...label, color: goal === n ? clay : ink }}>{n} min</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Action
                    text={busy ? "Starting…" : "Start studying"}
                    icon="play"
                    onPress={() => void run(start)}
                    disabled={busy}
                  />
                  <Text style={{ ...sub, textAlign: "center", maxWidth: 280 }}>
                    Stay on the timer, Kira or Calculator while reading. After 90 seconds away, only your last synced time is saved.
                  </Text>
                </>
              )}
            </KeyboardScrollView>
          </>
        )}
        <Modal transparent visible={ask && !!session} onRequestClose={close}>
          <View style={{ flex: 1, backgroundColor: "#0008", justifyContent: "center", padding: 22 }}>
            <View
              accessibilityViewIsModal
              style={{
                gap: 14,
                padding: 24,
                width: "100%",
                maxWidth: 410,
                alignSelf: "center",
                borderRadius: 26,
                backgroundColor: t.surface,
              }}
            >
              <View style={{ ...row, gap: 9 }}>
                <Ionicons name="time-outline" size={21} color={clay} />
                <Text style={{ ...label, color: clay, fontVariant: ["tabular-nums"] }}>{studyClock(elapsed)}</Text>
              </View>
              <Text style={title}>End study session?</Text>
              <Text style={copy}>
                Your reading time will be saved to {name} and added to your study stats.
              </Text>
              {!!error && <Hint>{error}</Hint>}
              <View style={{ ...row, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <Action text="Keep reading" variant="link" disabled={busy} onPress={close} />
                <Action
                  text={busy ? "Saving…" : "End and save"}
                  disabled={busy}
                  onPress={() => void run(stop)}
                />
              </View>
            </View>
          </View>
        </Modal>
      </View>
    </SafeAreaView>
  );
}
