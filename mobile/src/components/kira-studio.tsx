import {CourseTimeline} from "./course-timeline";
import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, NativeModules, Platform, Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { browserSpeaks } from "@/src/lib/browser-speech";
import { type AudioPlan, chapterCount } from "@/src/lib/kira-audio";
import { useReducedMotionPreference } from "./visual-system";
import { useInk, KButton, IconKey, Reveal, Wave, type Glyph } from "./kira-design";
import { StudyAnswer } from "./study-answer";
import { Narration } from "./kira-narration";
import { type Kind, type Output, labels, parseCards } from "@/src/lib/study-notebook";

const tools: Record<Kind, [Glyph, string, string, string]> = {
  audio: ["headset-outline", "Listen to a lesson", "#ffeadc", "#903717"],
  cards: ["albums-outline", "Flip to review", "#ffe5d2", "#9c4322"],
  summary: ["reader-outline", "Key ideas", "#e4eee8", "#255443"],
  report: ["newspaper-outline", "Detailed analysis", "#e5eaf5", "#345076"],
  timeline: ["git-branch-outline", "Your course roadmap", "#FBE7D7","#763816"],
  quiz: ["help-circle-outline", "Test yourself", "#f9edd0", "#714919"],
};
export function Studio({
  outputs,
  create,
  open,
  disabled,
  selected,
  narrationEnabled,
}: {
  outputs: Output[];
  create: (k: Kind, plan?: AudioPlan) => void;
  narrationEnabled: boolean;
  open: (o: Output) => void;
  disabled: boolean;
  selected: number;
}) {
  const { ink, t, d, line, muted, clay } = useInk();
  const [minutes, setMinutes] = useState<AudioPlan["minutes"]>(2);
  const [format, setFormat] = useState<AudioPlan["format"]>("narration");
  const supportsPodcast =
    narrationEnabled || browserSpeaks() || (Platform.OS === "android" && !!NativeModules.KiraStudy?.narratePart);
  const plan: AudioPlan = { minutes, format: supportsPodcast ? format : "narration", coverage: "sequential" };
  return (
    <View style={{ gap: 15 }}>
      <Text style={{ fontFamily: t.font.displayStrong, fontSize: 27, color: ink, letterSpacing: -0.6 }}>
        Create from your sources
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={plan.format === "podcast" ? "Create podcast" : "Create audio lesson"}
        disabled={disabled}
        onPress={() => create("audio", plan)}
        style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
      >
        <LinearGradient
          colors={["#7b281b", "#ba4b27", "#da7043"]}
          start={{ x: 0, y: 0.4 }}
          end={{ x: 1, y: 0 }}
          style={{
            borderRadius: 24,
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 20,
            paddingVertical: 20,
          }}
        >
          <View style={{ flex: 1, gap: 5 }}>
            <Ionicons name="headset-outline" color="#ffdfc3" size={24} />
            <Text style={{ fontFamily: t.font.displayStrong, fontSize: 20, color: "#fff", marginTop: 7 }}>
              {plan.format === "podcast" ? "Create podcast" : "Create audio lesson"}
            </Text>
            <Text style={{ fontFamily: t.font.body, fontSize: 13, color: "#fff6ea" }}>
              {minutes} min target · {chapterCount(plan)} {chapterCount(plan) === 1 ? "chapter" : "chapters"}
            </Text>
          </View>
          <Wave small />
        </LinearGradient>
      </Pressable>
      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: "row", gap: 6 }}>
          {([2, 10, 19, 55] as const).map((value) => (
            <Pressable
              key={value}
              disabled={disabled}
              onPress={() => setMinutes(value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: minutes === value }}
              style={{
                flex: 1,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: minutes === value ? clay : line,
                borderRadius: 12,
                minHeight: 44,
              }}
            >
              <Text
                style={{ fontFamily: t.font.semibold, fontSize: 13, color: value === minutes ? clay : ink }}
              >
                {value} min
              </Text>
            </Pressable>
          ))}
        </View>
        {supportsPodcast && (
          <View style={{ flexDirection: "row", gap: 10 }}>
            {(["narration", "podcast"] as const).map((value) => (
              <Pressable
                key={value}
                disabled={disabled}
                onPress={() => setFormat(value)}
                accessibilityRole="radio"
                accessibilityState={{ checked: format === value }}
                style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 7, minHeight: 44 }}
              >
                <Ionicons
                  name={format === value ? "radio-button-on" : "radio-button-off"}
                  size={18}
                  color={format === value ? clay : muted}
                />
                <Text style={{ fontFamily: t.font.medium, fontSize: 13, color: ink }}>
                  {value === "narration" ? "One narrator" : "Podcast"}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
        <Text style={{ fontFamily: t.font.body, fontSize: 12, color: muted, lineHeight: 18 }}>
          {narrationEnabled
            ? "Studio generates speech as you listen. "
            : Platform.OS === "android"
              ? plan.format === "podcast"
                ? "Uses two installed English voices, or a different pitch if only one is available. "
                : "Uses your Android voice. "
              : browserSpeaks()
                ? "Uses this device’s own voice. "
                : "Creates a script you can read on this device. "}
          Each chapter uses one Kira request. Length varies with the material.
        </Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {(["cards", "summary", "report", "quiz", "timeline"] as const).map((kind, i) => {
          const [icon, description, bg, fg] = tools[kind];
          return (
            <Reveal key={kind} delay={i * 40} style={{ flexBasis: "45%", flexGrow: 1 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={labels[kind]}
                onPress={() => create(kind)}
                disabled={disabled}
                style={({ pressed }) => ({
                  padding: 16,
                  borderRadius: 20,
                  opacity: pressed ? 0.76 : 1,
                  backgroundColor: d ? fg + "60" : bg,
                  flex: 1,
                  gap: 5,
                })}
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 12,
                  }}
                >
                  <Ionicons name={icon} color={d ? bg : fg} size={23} />
                  <Ionicons
                    name="arrow-forward"
                    size={16}
                    color={d ? bg : fg}
                    style={{ transform: [{ rotate: "-40deg" }] }}
                  />
                </View>
                <Text style={{ fontFamily: t.font.bold, fontSize: 16, color: ink }}>{labels[kind]}</Text>
                <Text style={{ fontFamily: t.font.body, fontSize: 12, color: d ? bg : fg }}>
                  {description}
                </Text>
              </Pressable>
            </Reveal>
          );
        })}
      </View>
      <Text style={{ fontFamily: t.font.body, fontSize: 12, lineHeight: 18, color: muted }}>
        {selected
          ? "Uses your Kira allowance. Check key details against the original sources."
          : "Select your study material in Sources to get started."}
      </Text>
      <View style={{ borderTopWidth: 1, borderColor: line, paddingTop: 19, marginTop: 6 }}>
        <Shelf outputs={outputs} disabled={disabled} open={open} />
      </View>
    </View>
  );
}

function Deck({ text }: { text: string }) {
  const all = useMemo(() => parseCards(text), [text]);
  const [cards, setCards] = useState(all);
  const [at, go] = useState(0),
    [back, flip] = useState(false);
  const { ink, clay, pale, muted, t, d } = useInk();
  const anim = useRef(new Animated.Value(0)).current;
  const reduced = useReducedMotionPreference();
  const [known, mark] = useState<number[]>([]);
  const card = cards[at];
  function move(next: number) {
    go(next);
    flip(false);
    anim.setValue(0);
  }
  function turn() {
    if (reduced) {
      flip(!back);
      return;
    }
    Animated.timing(anim, { toValue: 1, duration: 115, useNativeDriver: true }).start(({ finished }) => {
      if (!finished) return;
      flip((b) => !b);
      anim.setValue(-1);
      Animated.timing(anim, { toValue: 0, duration: 135, useNativeDriver: true }).start();
    });
  }
  if (!cards.length)
    return (
      <>
        <Text style={{ fontFamily: t.font.medium, color: clay }}>
          Kira returned study notes without clear question and answer pairs. The response is saved below.
        </Text>
        <StudyAnswer value={text} />
      </>
    );
  if (!card)
    return (
      <View style={{ paddingVertical: 35, gap: 20 }}>
        <Text style={{ fontFamily: t.font.displayStrong, fontSize: 31, color: ink }}>
          {known.length} of {cards.length} mastered
        </Text>
        {known.length < cards.length && (
          <KButton
            label="Review missed cards"
            onPress={() => {
              setCards(cards.filter((_, i) => !known.includes(i)));
              mark([]);
              move(0);
            }}
          />
        )}
        <KButton
          label="Study again"
          secondary
          onPress={() => {
            setCards(all);
            mark([]);
            move(0);
          }}
        />
      </View>
    );
  return (
    <View style={{ gap: 18, paddingTop: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: ink, fontFamily: t.font.semibold }}>
          Card {at + 1} of {cards.length}
        </Text>
        <Text style={{ color: muted, fontFamily: t.font.medium, fontSize: 12 }}>{known.length} mastered</Text>
      </View>
      <View style={{ flexDirection: "row", gap: 4 }}>
        {cards.map((_, i) => (
          <View
            key={i}
            style={{ height: 4, borderRadius: 3, flex: 1, backgroundColor: i <= at ? clay : pale }}
          />
        ))}
      </View>
      <Animated.View
        style={{
          transform: [
            { perspective: 1000 },
            { rotateY: anim.interpolate({ inputRange: [-1, 1], outputRange: ["-88deg", "88deg"] }) },
          ],
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityHint={back ? "Show question" : "Reveal answer"}
          onPress={turn}
        >
          <LinearGradient
            colors={
              back
                ? d
                  ? ["#2d3b31", "#122921"]
                  : ["#eff6ec", "#cde8dc"]
                : d
                  ? ["#582713", "#281813"]
                  : ["#fff1dc", "#f8c4a2"]
            }
            start={{ x: 0.1, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{
              borderRadius: 28,
              padding: 23,
              minHeight: 318,
              gap: 25,
              justifyContent: "space-between",
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={{ fontFamily: t.font.semibold, color: ink, fontSize: 13 }}>
                {back ? "Answer" : "Question"}
              </Text>
              <Ionicons name={back ? "bulb-outline" : "albums-outline"} size={24} color={ink} />
            </View>
            <Text
              style={{
                fontFamily: back ? t.font.medium : t.font.displayStrong,
                color: ink,
                fontSize: back ? 19 : 26,
                lineHeight: back ? 29 : 34,
                letterSpacing: back ? 0 : -0.55,
              }}
            >
              {back ? card.back : card.front}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Ionicons name="sync-outline" size={16} color={ink} />
              <Text style={{ fontFamily: t.font.medium, fontSize: 12, color: ink }}>
                {back ? "See question" : "Tap to reveal"}
              </Text>
            </View>
          </LinearGradient>
        </Pressable>
      </Animated.View>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <IconKey icon="chevron-back" label="Previous card" disabled={at === 0} onPress={() => move(at - 1)} />
        {back ? (
          <>
            <KButton
              label="Review"
              style={{ flex: 1 }}
              secondary
              onPress={() => {
                mark(known.filter((n) => n !== at));
                move(at + 1);
              }}
            />
            <KButton
              label="Got it"
              style={{ flex: 1 }}
              onPress={() => {
                mark([...known.filter((n) => n !== at), at]);
                move(at + 1);
              }}
            />
          </>
        ) : (
          <KButton label="Reveal answer" style={{ flex: 1 }} onPress={turn} />
        )}
        <IconKey icon="chevron-forward" label="Next card" onPress={() => move(at + 1)} />
      </View>
    </View>
  );
}

function Quiz({ text }: { text: string }) {
  const [answers, set] = useState(false);
  const parts = text.split(
    /(?:^|\n)[#*\s]*(?:answer key|answers(?: and explanations)?|solutions)\s*[:*]*\s*\n/i,
  );
  return (
    <View style={{ gap: 18 }}>
      <StudyAnswer value={parts[0] ?? text} />
      {parts.length > 1 && (
        <>
          <KButton
            onPress={() => set(!answers)}
            label={answers ? "Hide answers" : "Show answers"}
            secondary
          />
          {answers && (
            <Reveal>
              <StudyAnswer value={parts.slice(1).join("\n")} />
            </Reveal>
          )}
        </>
      )}
    </View>
  );
}
export function Creation({
  output: o,
  narrationEnabled,
  resume,
}: {
  output: Output;
  narrationEnabled: boolean;
  resume: () => void;
}) {
  const [play, setPlay] = useState<"studio" | "device" | null>(null);
  const [transcript, showTranscript] = useState(false);
  const { t, muted, ink, d, soft, clay, line } = useInk();
  if (o.kind === "cards") return <Deck text={o.text} />;
  if (o.kind === "audio") {
    const written = o.chapters?.length ?? 0;
    const count = o.audioPlan ? chapterCount(o.audioPlan) : 1;
    const ownVoice = Platform.OS === "android" || browserSpeaks(),
      canListen = narrationEnabled || ownVoice;
    const podcast = o.audioPlan?.format === "podcast";
    return (
      <View style={{ gap: 14 }}>
        <Reveal>
          <LinearGradient colors={d ? ["#3b1c15","#632e20","#924829"] : ["#672617","#a94626","#d27040"]} start={{x:0,y:0}} end={{x:1,y:1}}
            style={{padding:20,borderRadius:24,overflow:"hidden",gap:9}}>
            <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
              <Ionicons name={podcast?"mic-outline":"headset-outline"} color="#ffe0c6" size={18}/>
              <Text style={{fontFamily:t.font.semibold,color:"#fff0e3",letterSpacing:1.6,fontSize:11}}>KIRA STUDIO</Text>
            </View>
            <Text style={{fontFamily:t.font.displayStrong,color:"white",fontSize:28}}>{podcast?"Podcast":"Audio lesson"}</Text>
            <Wave />
            <View style={{flexDirection:"row",alignItems:"center",flexWrap:"wrap",gap:10}}>
              <Text style={{fontFamily:t.font.medium,color:"#fff7f2",fontSize:13}}>
                {o.audioPlan ? (written<count ? written+" of "+count+" chapters ready" : count+(count===1?" chapter":" chapters")) : "Audio overview"}
              </Text>
              {o.audioPlan && <Text style={{color:"#fff0e5",fontFamily:t.font.body,fontSize:13}}>·  {o.audioPlan.minutes} min target</Text>}
            </View>
          </LinearGradient>
        </Reveal>
        {o.audioPlan && written < count && (
          <KButton
            secondary
            label="Continue writing lesson"
            onPress={() => {
              setPlay(null);
              resume();
            }}
          />
        )}
        {Boolean(o.text) &&
          canListen &&
          (play ? (
            <Narration
              lessonId={o.id}
              text={o.text}
              chapters={o.chapters}
              available={play === "studio"}
              podcast={podcast}
            />
          ) : (
            <View style={{ gap: 8 }}>
              {narrationEnabled && (
                <KButton label="Play with Studio voice" icon="play" onPress={() => setPlay("studio")} />
              )}
              {ownVoice && (
                <KButton
                  label="Play on device"
                  icon="play"
                  secondary={narrationEnabled}
                  onPress={() => setPlay("device")}
                />
              )}
            </View>
          ))}
        {Boolean(o.text) && canListen && (
          <Pressable accessibilityRole="button" accessibilityState={{expanded:transcript}} onPress={()=>showTranscript(!transcript)}
            style={{backgroundColor:soft,borderColor:line,borderWidth:1,borderRadius:18,padding:16,flexDirection:"row",alignItems:"center",gap:12}}>
            <Ionicons name="reader-outline" size={21} color={clay}/>
            <View style={{flex:1,gap:3}}>
              <Text style={{color:ink,fontFamily:t.font.semibold,fontSize:15}}>{transcript?"Hide transcript":"Read transcript"}</Text>
              <Text style={{color:muted,fontFamily:t.font.body,fontSize:12}}>{o.text.trim().split(/\s+/).length.toLocaleString()} words</Text>
            </View>
            <Ionicons name={transcript?"chevron-up":"chevron-down"} color={muted} size={19}/>
          </Pressable>
        )}
        {Boolean(o.text) && (!canListen || transcript) && <StudyAnswer value={o.text} />}
      </View>
    );
  }
  if (o.kind==="timeline") return <CourseTimeline key={o.id} id={o.id} text={o.text}/>;
  if (o.kind === "quiz") return <Quiz text={o.text} />;
  return <StudyAnswer value={o.text} />;
}

function Shelf({
  outputs,
  disabled,
  open,
}: {
  outputs: Output[];
  disabled: boolean;
  open: (o: Output) => void;
}) {
  const { t, d, ink, soft, clay, line, muted, paper } = useInk();
  const [filter, set] = useState<Kind | "all">("all");
  const kinds = Array.from(new Set(outputs.map((o) => o.kind)));
  const chosen = filter !== "all" && kinds.includes(filter) ? filter : "all";
  const shown = outputs.filter((o) => chosen === "all" || chosen === o.kind);
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ fontFamily: t.font.displayStrong, color: ink, fontSize: 23 }}>Saved work</Text>
        <Text style={{ fontFamily: t.font.semibold, color: muted, fontSize: 14 }}>{outputs.length}</Text>
      </View>
      {!outputs.length ? (
        <View
          style={{
            padding: 18,
            borderRadius: 20,
            backgroundColor: soft,
            flexDirection: "row",
            alignItems: "center",
            gap: 14,
          }}
        >
          <Ionicons name="albums-outline" size={26} color={clay} />
          <Text style={{ color: muted, fontFamily: t.font.body, lineHeight: 20, fontSize: 14, flex: 1 }}>
            Create a lesson or study set above to save it here.
          </Text>
        </View>
      ) : null}
      {kinds.length > 1 && (
        <View style={{ flexWrap: "wrap", flexDirection: "row", gap: 6 }}>
          {(["all", ...kinds] as const).map((k) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: k === chosen }}
              key={k}
              onPress={() => set(k)}
              style={{
                minHeight: 42,
                justifyContent: "center",
                paddingHorizontal: 12,
                backgroundColor: k === chosen ? ink : soft,
                borderRadius: 14,
              }}
            >
              <Text
                style={{ color: k === chosen ? paper : muted, fontFamily: t.font.semibold, fontSize: 12 }}
              >
                {k === "all" ? "All" : k === "audio" ? "Audio" : labels[k]}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {shown.map((o, i) => {
        const [icon, , bg, fg] = tools[o.kind];
        const title = o.name.replace(/^.+? · /, "");
        const audio = o.kind === "audio";
        return (
          <Reveal key={o.id} delay={Math.min(i, 4) * 40}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={"Open " + o.name}
              disabled={disabled}
              onPress={() => open(o)}
              style={({ pressed }) => ({ opacity: pressed ? 0.76 : 1 })}
            >
              <LinearGradient
                start={{ x: 0, y: 0.3 }}
                end={{ x: 1, y: 1 }}
                colors={d ? [fg + "65", soft] : [bg, paper]}
                style={{
                  flexDirection: "row",
                  borderRadius: 21,
                  borderWidth: 1,
                  borderColor: d ? line : bg,
                  gap: 12,
                  padding: 12,
                  alignItems: "center",
                }}
              >
                <LinearGradient
                  colors={[fg + "cc", fg]}
                  style={{
                    height: 78,
                    width: 66,
                    borderRadius: 15,
                    overflow: "hidden",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {audio ? (
                    <View style={{ transform: [{ scale: 0.58 }] }}>
                      <Wave small />
                    </View>
                  ) : (
                    <>
                      <View
                        style={{
                          width: 70,
                          height: 70,
                          borderWidth: 12,
                          borderRadius: 35,
                          borderColor: "#ffffff26",
                          position: "absolute",
                          right: -24,
                          bottom: -35,
                        }}
                      />
                      <Ionicons name={icon} color="#fff" size={30} />
                    </>
                  )}
                </LinearGradient>
                <View style={{ flex: 1, gap: 5 }}>
                  <Text
                    style={{ color: d ? bg : fg, fontFamily: t.font.bold, letterSpacing: 1, fontSize: 10 }}
                  >
                    {o.audioPlan
                      ? (o.audioPlan.format === "podcast" ? "PODCAST" : "LESSON") +
                        " · " +
                        (o.chapters?.length ?? 0) +
                        "/" +
                        chapterCount(o.audioPlan) +
                        " READY"
                      : labels[o.kind].toUpperCase()}
                  </Text>
                  <Text
                    numberOfLines={2}
                    style={{ fontFamily: t.font.displayStrong, fontSize: 17, lineHeight: 20, color: ink }}
                  >
                    {title}
                  </Text>
                  <Text style={{ fontFamily: t.font.medium, fontSize: 11.5, color: muted }}>
                    {new Date(o.created).toLocaleDateString("en-NG", { day: "numeric", month: "short" })} ·{" "}
                    {o.refs.length} {o.refs.length === 1 ? "source" : "sources"}
                  </Text>
                </View>
                <View
                  style={{
                    width: 33,
                    height: 33,
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: 18,
                    backgroundColor: audio ? fg : soft,
                  }}
                >
                  <Ionicons name={audio ? "play" : "arrow-forward"} size={16} color={audio ? "#fff" : ink} />
                </View>
              </LinearGradient>
            </Pressable>
          </Reveal>
        );
      })}
    </View>
  );
}
