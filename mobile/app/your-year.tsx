import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Easing, Image, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useAuth } from "@/src/auth/auth-context";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { useToast } from "@/src/components/toast";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { api } from "@/src/lib/api";
import { attachmentUri, downloadPrivateFile } from "@/src/lib/private-media-download";
import { chooseYear, readYear, yearPages, yearPicture, type YearAnswer, type YearPage } from "@/src/lib/year";
import { theme } from "@/src/theme";

const tones: Record<YearPage["tone"], { back: string; ink: string; soft: string; mark: string }> = {
  clay: { back: "#B4512F", ink: "#FFF8F0", soft: "#F6D9C8", mark: "#8B3A24" }, leaf: { back: "#143A2F", ink: "#F8FBF5", soft: "#B7CBBF", mark: "#2B6252" }, dusk: { back: "#28324F", ink: "#FDEEDB", soft: "#C3CAE0", mark: "#4C5880" },
  gold: { back: "#F2C14E", ink: "#2A1D05", soft: "#5E430C", mark: "#DBA62A" }, plum: { back: "#5D2C63", ink: "#FFF6FB", soft: "#E6C9E4", mark: "#8A4A86" }, night: { back: "#171411", ink: "#FBF7F2", soft: "#CBBEB3", mark: "#C35D38" },
};
/** The summary of the year, page by page. A tap on the right goes on, a tap on the left goes back. */
export default function YourYear() {
  const { user, profile } = useAuth(), [answer, setAnswer] = useState<YearAnswer | null>(null), [error, setError] = useState(""), [at, setAt] = useState(0), [busy, setBusy] = useState(false), toast = useToast();
  const load = useCallback(async () => { setError(""); try { setAnswer(await readYear()); } catch (failed) { setError(failed instanceof Error ? failed.message : "Your year could not load."); } }, []);
  useEffect(() => { void load(); }, [load, user?.id]);
  const pages = answer ? yearPages(answer, profile?.first_name || profile?.display_name?.split(" ")[0] || "") : [], page = pages[Math.min(at, pages.length - 1)], tone = tones[page?.tone ?? "leaf"];
  const last = at >= pages.length - 1, go = useCallback((step: number) => setAt((now) => Math.max(0, Math.min(pages.length - 1, now + step))), [pages.length]);
  const seen = useRef(false);
  useEffect(() => { if (last && pages.length > 1 && !seen.current) { seen.current = true; void api("/v1/account/year/opened", { method: "POST", body: "{}" }).catch(() => undefined); } }, [last, pages.length]);
  useEffect(() => {
    if (Platform.OS !== "web" || !pages.length) return;
    const keys = (event: KeyboardEvent) => { if (event.key === "ArrowRight" || event.key === " ") go(1); else if (event.key === "ArrowLeft") go(-1); };
    window.addEventListener("keydown", keys); return () => window.removeEventListener("keydown", keys);
  }, [go, pages.length]);
  const close = () => (router.canGoBack() ? router.back() : router.replace("/"));
  async function turnOn() { setBusy(true); try { await chooseYear(false); await load(); } catch (failed) { toast(failed instanceof Error ? failed.message : "That did not save. Try again.", "error"); } finally { setBusy(false); } }
  return <View style={[styles.fill, { backgroundColor: tone.back }]}><StatusBar style={page?.tone === "gold" ? "dark" : "light"} /><SafeAreaView edges={["top", "bottom"]} style={styles.fill}><View style={styles.column}>
    <View style={styles.top}><View style={styles.bars} accessibilityLabel={pages.length ? `Page ${at + 1} of ${pages.length}` : undefined}>{pages.map((item, index) => <View key={item.key} style={[styles.bar, { backgroundColor: index <= at ? tone.ink : tone.mark }]} />)}</View>
      <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={12} onPress={close} style={styles.close}><Ionicons name="close" size={26} color={tone.ink} /></Pressable></View>
    {page ? <><Turn key={page.key} page={page} tone={tone} />
        {page.card ? null : <View style={styles.taps} pointerEvents="box-none"><Pressable accessibilityRole="button" accessibilityLabel="Previous page" disabled={!at} onPress={() => go(-1)} style={styles.left} /><Pressable accessibilityRole="button" accessibilityLabel="Next page" onPress={() => go(1)} style={styles.right} /></View>}
        <View style={styles.foot}>{at ? <Pressable accessibilityRole="button" onPress={() => go(-1)} style={styles.quiet}><Text style={[styles.quietText, { color: tone.ink }]}>Back</Text></Pressable> : <View />}{last ? <Pressable accessibilityRole="button" onPress={close} style={styles.quiet}><Text style={[styles.quietText, { color: tone.ink }]}>Done</Text></Pressable> : <Pressable accessibilityRole="button" onPress={() => go(1)} style={[styles.next, { backgroundColor: tone.ink }]}><Text style={[styles.nextText, { color: tone.back }]}>{at ? "Next" : "Start"}</Text></Pressable>}</View></>
      : <View style={styles.middle}>{error ? <><Text accessibilityRole="alert" style={[styles.before, { color: tone.ink }]}>{error}</Text><Pressable accessibilityRole="button" onPress={() => void load()} style={[styles.next, { backgroundColor: tone.ink, alignSelf: "flex-start", marginTop: 22 }]}><Text style={[styles.nextText, { color: tone.back }]}>Try again</Text></Pressable></>
        : answer?.off ? <><Text style={[styles.title, { color: tone.ink }]}>Your yearly summary is off</Text><Text style={[styles.note, { color: tone.soft }]}>Nothing is counted for it. When you turn it on, it starts with what the app still knows.</Text><Pressable accessibilityRole="button" disabled={busy} onPress={() => void turnOn()} style={[styles.next, { backgroundColor: tone.ink, alignSelf: "flex-start", marginTop: 24, opacity: busy ? .6 : 1 }]}><Text style={[styles.nextText, { color: tone.back }]}>Turn it on</Text></Pressable></>
        : <Text accessibilityLiveRegion="polite" style={[styles.before, { color: tone.soft }]}>Counting your year</Text>}</View>}
  </View></SafeAreaView></View>;
}
function Turn({ page, tone }: { page: YearPage; tone: (typeof tones)["clay"] }) {
  const reduced = useReducedMotionPreference(), [come] = useState(() => new Animated.Value(0)), { width, fontScale } = useWindowDimensions(), wide = Math.min(width, 520), figure = page.figure ?? "";
  useEffect(() => { if (reduced) { come.setValue(1); return; } const move = Animated.timing(come, { toValue: 1, duration: 520, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== "web" }); move.start(); return () => move.stop(); }, [come, reduced]);
  const rise = (from: number) => ({ opacity: come.interpolate({ inputRange: [0, from, 1], outputRange: [0, 0, 1] }), transform: [{ translateY: come.interpolate({ inputRange: [0, from, 1], outputRange: [26, 26, 0] }) }] });
  const size = Math.min(150, Math.max(46, (wide - 60) / Math.max(2.6, figure.length * .6))) / Math.max(1, Math.min(1.25, fontScale));
  if (page.card) return <Picture tone={tone} />;
  return <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
    <Animated.Text style={[styles.before, { color: tone.ink }, rise(0)]}>{page.before}</Animated.Text>
    {figure ? <Animated.Text accessibilityRole="header" style={[styles.figure, { color: tone.ink, fontSize: size, lineHeight: size * 1.06 }, rise(.15)]}>{figure}</Animated.Text> : null}
    {page.person ? <Animated.View style={[styles.person, rise(.15)]}><ProfileAvatar name={page.person.name} imageUrl={page.person.photo} size={92} /><Text style={[styles.title, { color: tone.ink }]}>{page.person.name}</Text>{page.person.username ? <Text style={[styles.note, { color: tone.soft, marginTop: 0 }]}>@{page.person.username}</Text> : null}</Animated.View> : null}
    {page.after ? <Animated.Text style={[styles.before, { color: tone.ink }, rise(.25)]}>{page.after}</Animated.Text> : null}
    {page.quote ? <Animated.View style={[styles.quote, { borderColor: tone.mark }, rise(.35)]}>{page.quoteOf ? <Text style={[styles.quoteOf, { color: tone.soft }]}>{page.quoteOf}</Text> : null}<Text style={[styles.quoteText, { color: tone.ink }]}>{page.quote}</Text></Animated.View> : null}
    {page.bars ? <Animated.View style={[styles.topics, rise(.35)]}>{page.bars.map((bar) => <View key={bar.name}><View style={styles.topicRow}><Text style={[styles.topic, { color: tone.ink }]}>{bar.name}</Text><Text style={[styles.topic, { color: tone.soft }]}>{bar.value}</Text></View><View style={[styles.track, { backgroundColor: tone.mark }]}><View style={{ height: 8, borderRadius: 4, backgroundColor: tone.ink, width: `${Math.max(4, Math.round(bar.value / Math.max(1, page.bars![0]!.value) * 100))}%` }} /></View></View>)}</Animated.View> : null}
    {page.note ? <Animated.Text style={[styles.note, { color: tone.soft }, rise(.4)]}>{page.note}</Animated.Text> : null}
  </ScrollView>;
}
function Picture({ tone }: { tone: (typeof tones)["clay"] }) {
  const toast = useToast(), [media, setMedia] = useState(""), [uri, setUri] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false), { height } = useWindowDimensions(), tall = Math.max(260, Math.min(560, height - 330));
  const make = useCallback(async () => { setError(""); try { const { mediaId } = await yearPicture(); setMedia(mediaId); setUri(await attachmentUri(mediaId, "image/jpeg")); } catch (failed) { setError(failed instanceof Error ? failed.message : "The picture could not be made."); } }, []);
  useEffect(() => { void make(); }, [make]);
  async function save(gallery: boolean) { setBusy(true); try { await downloadPrivateFile(media, "My year on Campus One.jpg", "image/jpeg", gallery); if (gallery && Platform.OS !== "web") toast("Saved to your photos."); } catch (failed) { toast(failed instanceof Error ? failed.message : "That did not work. Try again.", "error"); } finally { setBusy(false); } }
  return <ScrollView contentContainerStyle={[styles.page, { alignItems: "center" }]} showsVerticalScrollIndicator={false}>
    <View style={{ width: tall * 9 / 16, height: tall, borderRadius: 18, overflow: "hidden", backgroundColor: tone.mark, alignItems: "center", justifyContent: "center" }}>{uri ? <Image source={{ uri }} accessibilityLabel="Your year in one picture" style={{ width: "100%", height: "100%" }} resizeMode="cover" /> : <Text style={[styles.topic, { color: tone.ink, padding: 18, textAlign: "center" }]}>{error || "Drawing your picture"}</Text>}</View>
    <View style={{ flexDirection: "row", gap: 12, marginTop: 20 }}>{error ? <Pressable accessibilityRole="button" onPress={() => void make()} style={[styles.next, { backgroundColor: tone.ink }]}><Text style={[styles.nextText, { color: tone.back }]}>Try again</Text></Pressable> : <><Pressable accessibilityRole="button" disabled={!uri || busy} onPress={() => void save(false)} style={[styles.next, { backgroundColor: tone.ink, opacity: !uri || busy ? .5 : 1 }]}><Text style={[styles.nextText, { color: tone.back }]}>{Platform.OS === "web" ? "Download" : "Share"}</Text></Pressable>{Platform.OS === "web" ? null : <Pressable accessibilityRole="button" disabled={!uri || busy} onPress={() => void save(true)} style={[styles.quiet, { opacity: !uri || busy ? .5 : 1 }]}><Text style={[styles.quietText, { color: tone.ink }]}>Save</Text></Pressable>}</>}</View>
    <Text style={[styles.note, { color: tone.soft, textAlign: "center" }]}>Only you can see this summary. You can switch it off in Settings, under Privacy and safety.</Text>
  </ScrollView>;
}
const styles = StyleSheet.create({
  fill: { flex: 1 }, column: { flex: 1, width: "100%", maxWidth: 540, alignSelf: "center" }, top: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 22, paddingTop: 12, zIndex: 3 }, bars: { flex: 1, flexDirection: "row", gap: 5 }, bar: { flex: 1, height: 4, borderRadius: 2 }, close: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  page: { flexGrow: 1, justifyContent: "center", paddingHorizontal: 28, paddingVertical: 26 }, middle: { flex: 1, justifyContent: "center", paddingHorizontal: 28 },
  before: { fontFamily: theme.font.semibold, fontSize: 23, lineHeight: 31 }, figure: { fontFamily: theme.font.displayStrong, letterSpacing: -2, marginVertical: 8 }, title: { fontFamily: theme.font.displayStrong, fontSize: 34, lineHeight: 40, letterSpacing: -.6 },
  note: { fontFamily: theme.font.body, fontSize: 16.5, lineHeight: 25, marginTop: 22 }, quote: { marginTop: 26, paddingLeft: 16, borderLeftWidth: 3 }, quoteOf: { fontFamily: theme.font.body, fontSize: 14.5, lineHeight: 21, marginBottom: 3 }, quoteText: { fontFamily: theme.font.semibold, fontSize: 21, lineHeight: 30 }, person: { gap: 12, marginTop: 20 },
  topics: { gap: 14, marginTop: 28 }, topicRow: { flexDirection: "row", justifyContent: "space-between", marginBottom: 7 }, topic: { fontFamily: theme.font.semibold, fontSize: 15.5 }, track: { height: 8, borderRadius: 4, overflow: "hidden" },
  taps: { position: "absolute", left: 0, right: 0, top: 60, bottom: 90, flexDirection: "row" }, left: { width: "32%", height: "100%" }, right: { flex: 1, height: "100%" },
  foot: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 22, paddingBottom: 18, paddingTop: 8 }, next: { minHeight: 48, paddingHorizontal: 26, borderRadius: 14, alignItems: "center", justifyContent: "center" }, nextText: { fontFamily: theme.font.bold, fontSize: 16 }, quiet: { minHeight: 48, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" }, quietText: { fontFamily: theme.font.semibold, fontSize: 16 },
});
