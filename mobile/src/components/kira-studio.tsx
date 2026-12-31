import {lessonBookmark} from "@/src/lib/kira-playback";
import {StudioLesson} from "./studio-lesson";
import {CourseTimeline} from "./course-timeline";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, TextInput, KeyboardAvoidingView, ScrollView, Animated, type DimensionValue, Platform, Pressable, Text, View } from "react-native";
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
  jobs,
  price,
  remaining,
  checking,
  retry,
}: {
  remaining:number;
  price:number;
  checking:boolean;
  retry:()=>void;
  outputs: Output[];
  create: (k: Kind, plan?: AudioPlan, focus?:string) => void;
  jobs: boolean;
  open: (o: Output) => void;
  disabled: boolean;
  selected: number;
}) {
  const { ink, t, d, line, muted, clay,paper,pale } = useInk();
  const [tool,setTool]=useState<Kind>();
  const [focus,write]=useState("");
  const [tags,setTags]=useState<string[]>([]);
  const [style,selectStyle]=useState("Overview");
  const approaches:Record<string,string>={
    "Overview":"Connect the key ideas and finish with a short recap.",
    "Debate":"Have the two hosts test competing views against evidence. State where they agree and avoid false balance.",
    "Q&A":"One host asks realistic student questions, the other answers with examples and corrects misunderstandings."
  };
  const hints:Record<string,string>={
    "Step by step":"Build from prerequisites and show the reasoning behind each step.",
    "Examples":"Include practical worked examples with units or concrete details.",
    "Exam prep":"Prioritize likely concepts to practise and common mistakes. Do not predict exam questions.",
    "Analogies":"Compare with a familiar situation and describe where the analogy breaks down.",
    "Gist":"Explain like a friend telling a memorable story. Keep technical details accurate."
  };
  const launch=(kind:Kind)=>{setTags([]);write("");selectStyle("Overview");setTool(kind)};
  const pill=(name:string,active:boolean,tap:()=>void)=><Pressable key={name} accessibilityRole="button" accessibilityState={{selected:active}} onPress={tap} style={{paddingHorizontal:14,paddingVertical:11,borderRadius:22,backgroundColor:active?clay:pale}}>
    <Text style={{color:active?"white":ink,fontFamily:t.font.semibold}}>{name}</Text></Pressable>;
  const submit=()=>{
    if(!tool)return;
    const direction=[tool==="audio"&&format==="podcast"?approaches[style]:"",...tags.map(k=>hints[k]),focus.trim()].filter(Boolean).join(" ");
    setTool(undefined);
    create(tool,tool==="audio"?{...plan,direction}:undefined,direction);
  };
  const [format, setFormat] = useState<AudioPlan["format"]>("narration");
  const [target,setTarget]=useState(2);
  const max=Math.min(90,2*Math.floor(remaining/2));
  const minutes=Math.min(target,max);
  const plan:AudioPlan={minutes,format,coverage:"sequential",partMinutes:2};
  const cost=price ? (minutes*price).toLocaleString("en-NG")+" tokens" :
    chapterCount(plan)+(minutes===2?" study generation":" study generations");
  return (
    <View style={{ gap: 15 }}>
      <Text style={{ fontFamily: t.font.displayStrong, fontSize: 27, color: ink, letterSpacing: -0.6 }}>
        Create from your sources
      </Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Audio Studio" onPress={()=>launch("audio")} disabled={disabled} style={{gap:14,padding:15,borderRadius:22,borderWidth:1,borderColor:line}}>
        <View style={{ flexDirection:"row", alignItems:"center", gap:12 }}>
          <LinearGradient colors={["#57241B","#B4492A","#E18A50"]} start={{x:0,y:0}} end={{x:1,y:1}}
            style={{width:60,height:60,borderRadius:20,alignItems:"center",justifyContent:"center"}}>
            <Ionicons name={format==="podcast" ? "people-outline" : "headset-outline"} size={29} color="#FFF4E0"/>
          </LinearGradient>
          <View style={{flex:1,gap:4}}>
            <Text style={{color:ink,fontFamily:t.font.displayStrong,fontSize:20}}>Audio Studio</Text>
            <Text style={{color:muted,fontFamily:t.font.body,fontSize:13}}>Lesson or two-voice podcast</Text>
          </View>
          <Ionicons name="arrow-forward" size={21} color={clay}/>
        </View>
      </Pressable>
      <Modal transparent animationType="slide" visible={!!tool} onRequestClose={()=>setTool(undefined)}>
        <KeyboardAvoidingView behavior={Platform.OS==="ios"?"padding":"height"} style={{flex:1,justifyContent:"flex-end",backgroundColor:"#190D0980"}}>
          <Pressable accessibilityLabel="Close" style={{flex:1}} onPress={()=>setTool(undefined)}/>
          <View style={{backgroundColor:paper,borderTopLeftRadius:28,borderTopRightRadius:28,paddingBottom:30,maxHeight:"92%",width:"100%",maxWidth:640,alignSelf:"center"}}>
            <View style={{flexDirection:"row",alignItems:"center",paddingHorizontal:22,paddingTop:18}}>
              <View style={{flex:1,gap:4}}>
                <Text style={{fontFamily:t.font.displayStrong,color:ink,fontSize:23}}>{tool==="audio"?"Audio Studio":tool?labels[tool]:""}</Text>
                <Text style={{fontFamily:t.font.body,color:muted}}>{selected} {selected===1?"source":"sources"} selected{tool==="audio"?" · "+remaining+" min left":""}</Text>
              </View>
              <IconKey label="Close" icon="close" onPress={()=>setTool(undefined)}/>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:22,gap:14}}>
              {tool==="audio"&&<>
        {!jobs || max<2 ? <Text style={{color:muted,fontFamily:t.font.body,fontSize:14,lineHeight:20}}>
          {max<2?"This notebook is full. Finish a recording below or start another notebook.":
            checking?"Checking audio availability…":"Audio generation is unavailable. Tap refresh to check again. Saved audio stays available below."}
        </Text> : <>
        <View style={{flexDirection:"row",gap:8}}>
          {(["narration","podcast"] as const).map(value => (
            <Pressable key={value} accessibilityRole="radio" accessibilityState={{checked:value===format}}
              disabled={disabled} onPress={()=>setFormat(value)}
              style={{flex:1,gap:4,padding:12,borderWidth:1.5,borderColor:value===format?clay:line,
                backgroundColor:value===format?(d?"#361D15":"#FFF3EA"):"transparent",borderRadius:16}}>
              <Ionicons name={value===format?"radio-button-on":"radio-button-off"} size={18} color={value===format?clay:muted}/>
              <Text style={{color:ink,fontSize:15,fontFamily:t.font.semibold}}>{value==="podcast"?"Podcast":"Lesson"}</Text>
              <Text style={{color:muted,fontSize:13,fontFamily:t.font.body}}>{value==="podcast"?"Two voices":"One narrator"}</Text>
            </Pressable>
          ))}
        </View>
        <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:6}}>
          <IconKey icon="remove" label="Two minutes shorter" disabled={disabled||minutes<=2} onPress={()=>setTarget(minutes-2)}/>
          <View style={{alignItems:"center",flex:1,gap:2}}>
            <Text style={{fontFamily:t.font.displayStrong,fontSize:19,color:ink}}>{minutes} min</Text>
            <Text style={{fontFamily:t.font.body,fontSize:12,color:muted}}>{cost}</Text>
          </View>
          <IconKey icon="add" label="Two minutes longer" disabled={disabled||minutes>=max} onPress={()=>setTarget(minutes+2)}/>
        </View>
        <View accessibilityRole="radiogroup" style={{flexDirection:"row",gap:5,flexWrap:"wrap"}}>
          {[2,10,30,60,90].filter(n=>n<=max).map(n=>
            <Pressable key={n} disabled={disabled} onPress={()=>setTarget(n)}
              accessibilityRole="radio" accessibilityLabel={n+" minutes"} accessibilityState={{checked:n===minutes}}
              style={{flexGrow:1,minWidth:40,minHeight:42,borderRadius:13,alignItems:"center",justifyContent:"center",
                backgroundColor:n===minutes?ink:d?"#352A26":"#F5EEE7"}}>
              <Text style={{fontFamily:t.font.semibold,fontSize:14,color:n===minutes?(d?"#251A17":"#FFF"):ink}}>{n}</Text>
            </Pressable>)}
        </View>
        {format==="podcast"&&<View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>{Object.keys(approaches).map(k=>pill(k,style===k,()=>selectStyle(k)))}</View>}
        </>}
        {!jobs&&!checking&&<KButton label="Check audio availability" onPress={retry}/>}
        </>}
        <Text style={{color:ink,fontFamily:t.font.semibold,fontSize:16}}>What should Kira focus on?</Text>
        <TextInput multiline maxLength={420} placeholder="A chapter, topic or specific question (optional)" placeholderTextColor={muted} value={focus} onChangeText={write} style={{textAlignVertical:"top",borderWidth:1,borderColor:line,borderRadius:16,color:ink,padding:14,minHeight:92,fontFamily:t.font.body,fontSize:16}}/>
        <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
          {Object.keys(hints).map(k=>pill(k,tags.includes(k),()=>setTags(prev=>prev.includes(k)?prev.filter(q=>q!==k):[...prev,k])))}
        </View>
        {(tool!=="audio"||jobs&&max>=2)&&<KButton disabled={disabled||!selected} onPress={submit} label={!selected?"Select sources first":tool==="audio"?(format==="podcast"?"Create podcast":"Create audio lesson"):tool==="timeline"?labels.timeline:tool?"Create "+labels[tool].toLowerCase():"Create"}/>}
        </ScrollView></View></KeyboardAvoidingView>
      </Modal>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {(["cards", "summary", "report", "quiz", "timeline"] as const).map((kind, i) => {
          const [icon, description, bg, fg] = tools[kind];
          return (
            <Reveal key={kind} delay={i * 40} style={{ flexBasis: "45%", flexGrow: 1 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={labels[kind]}
                onPress={() => launch(kind)}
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
                  {description}{!price ? "" : kind==="cards" || kind==="summary" ? " · 200 tokens" : kind==="report" ? " · 150 tokens" : ""}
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
function SavedRecording({output,bookId,available}:{
  output:Output;bookId:string;available:number;
}){
  const bookmark=useMemo(()=>lessonBookmark(output.id),[output.id]);
  const [index,setIndex]=useState<number|undefined>(available===1?0:undefined);
  const {t,muted}=useInk();
  useEffect(()=>{
    if(available<=1)return;
    let active=true;
    void bookmark.read().then(state=>{
      if(active)setIndex(state && state.part>=0 && state.part<available ? state.part : 0);
    });
    return ()=>{active=false;};
  },[available,bookmark]);
  if(index===undefined)return <Text style={{color:muted,fontFamily:t.font.body}}>Opening recording…</Text>;
  const chapter=output.chapterKeys?.[index];
  if(!chapter)return <Text style={{color:muted,fontFamily:t.font.body}}>Couldn’t find this part.</Text>;
  const move=(next:number)=>{
    bookmark.save({part:next,seconds:0,speed:1});
    setIndex(next);
  };
  return <StudioLesson key={chapter} bookId={bookId} chapter={chapter} begin={false}
    title={output.name.replace(/^.+? · /,"")} podcast={output.audioPlan?.format==="podcast"}
    position={available>1?"Part "+(index+1)+" of "+available:undefined}
    previous={index>0?()=>move(index-1):undefined}
    next={index+1<available?()=>move(index+1):undefined}
    completed={()=>bookmark.save({part:0,seconds:0,speed:1})}
  />;
}

export function Creation({
  output: o,
  busy,
  bookId,
  jobs,
  narrationEnabled,
  resume,
}: {
  output: Output;
  busy:boolean;
  bookId:string;
  jobs?:boolean;
  narrationEnabled: boolean;
  resume: () => void;
}) {
  const { t, muted, ink } = useInk();
  if (o.kind === "cards") return <Deck text={o.text} />;
  if (o.kind === "audio") {
    const count = o.audioPlan ? chapterCount(o.audioPlan) : 1;
    const podcast = o.audioPlan?.format === "podcast";
    const available=o.readyParts??o.chapters?.length??0;
    const incomplete=!!o.audioPlan&&available<count;
    if(o.serverAudio) return <View style={{gap:12}}>
      {incomplete && <>
        <LinearGradient colors={podcast?["#163535","#33655F","#648C76"]:["#3A1D18","#85321F","#C05C30"]}
          start={{x:0,y:0}} end={{x:1,y:1}} style={{borderRadius:24,padding:22,gap:18}}>
          <View style={{flexDirection:"row",alignItems:"center",gap:9}}>
            <Ionicons name={podcast?"people-outline":"headset-outline"} size={22} color="#FFE5C9"/>
            <Text style={{fontFamily:t.font.semibold,color:"#FFF1E3",fontSize:12,letterSpacing:1.8}}>
              {podcast?"PODCAST":"LESSON"} · {o.audioPlan?.minutes} MIN
            </Text>
          </View>
          <Text numberOfLines={3} style={{fontFamily:t.font.displayStrong,color:"#FFF8EF",fontSize:23}}>
            {o.name.replace(/^.+? · /,"")}
          </Text>
          <Wave small playing={busy}/>
          <View accessibilityRole="progressbar" accessibilityValue={{min:0,max:count,now:available}}
            style={{height:5,borderRadius:4,backgroundColor:"#FFFFFF45",overflow:"hidden"}}>
            <View style={{height:5,borderRadius:4,backgroundColor:"#FFF5E9",width:(available*100/count+"%") as DimensionValue}}/>
          </View>
          <Text style={{fontFamily:t.font.medium,color:"#FFF4EA"}}>{busy?"Creating audio":"Recording paused"} · {available}/{count} saved</Text>
        </LinearGradient>
        {busy ? <Text style={{color:muted,fontFamily:t.font.body,lineHeight:20}}>
          Kira saves each completed part. Stop and continue later from Saved work.
        </Text> : jobs ? <KButton icon="refresh" label="Continue recording" onPress={resume}/> :
          <Text style={{color:muted,fontFamily:t.font.body}}>Check audio availability in Studio to continue.</Text>}
      </>}
      {!busy && available>0 && <SavedRecording output={o} bookId={bookId} available={available}/>}
    </View>;
    // Historical lessons contain a private script in the encrypted notebook.
    // Keep them playable without ever rendering it or creating a new paid job.
    if(o.text && (narrationEnabled || Platform.OS==="android" || browserSpeaks())) return (
      <Narration lessonId={o.id} text={o.text} chapters={o.chapters} available={narrationEnabled} podcast={podcast}/>
    );
    return <Text style={{fontFamily:t.font.body,color:muted}}>Audio is unavailable for this lesson.</Text>;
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
              accessibilityLabel={(audio?"Play ":"Open ") + o.name}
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
                        " · "+o.audioPlan.minutes+" MIN"+
                        ((o.readyParts??o.chapters?.length ?? 0) < chapterCount(o.audioPlan) ? " · PAUSED" : "")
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
                    {audio?new Date(o.created).toLocaleTimeString("en-NG",{hour:"2-digit",minute:"2-digit"}) :
                      o.refs.length+(o.refs.length === 1 ? " source" : " sources")}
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
