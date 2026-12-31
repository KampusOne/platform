import { useState, useRef, useEffect, useMemo } from "react";
import { View, Text, Platform, type DimensionValue } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { api, ApiError } from "@/src/lib/api";
import { useAuth } from "@/src/auth/auth-context";
import { notebookStore } from "@/src/lib/notebook-store";
import { lessonBookmark, releaseLessonAudio, saveLessonAudio } from "@/src/lib/kira-playback";
import { getDeviceCacheRevision, onDeviceCacheReset } from "@/src/lib/device-cache";
import { KButton, useInk, Wave } from "./kira-design";
import { AudiobookPlayer } from "./audiobook-player";

type Job = {
  state: "queued" | "generating" | "assembling" | "ready" | "failed" | "cancelled";
  done: number; total: number; seconds?: number; audio?: string;
};
type Action = "start" | "status" | "play" | "retry" | "cancel";
type Props = { bookId:string; chapter:string; title:string; podcast:boolean; begin:boolean;
  position?:string|undefined;previous?:(()=>void)|undefined;next?:(()=>void)|undefined;completed?:()=>void;
};

export function StudioLesson({ bookId, chapter, title, podcast, begin,position,previous,next,completed }: Props) {
  const { t, ink, muted, clay, line } = useInk();
  const { user } = useAuth();
  const store = useMemo(() => user ? notebookStore(user.id,user.universityId) : undefined,
    [user?.id, user?.universityId]);
  const bookmark = useMemo(() => lessonBookmark(chapter), [chapter,store]);
  const [job,show] = useState<Job>(), [busy,lock] = useState(true), [error,fail] = useState("");
  const [play,setPlay] = useState<{uri:string;seconds:number;speed:number}>();
  const [saveWarning,warn] = useState(false);
  const request = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const attempt = useRef(0), lastPosition = useRef(0);
  const mode = podcast ? "podcast" : "narration";
  const resumeAction = useRef<Action>(begin ? "start":"status");

  useEffect(() => {
    const stop = () => {request.current?.abort(); clearTimeout(timer.current);};
    const reset = onDeviceCacheReset(() => {stop(); setPlay(undefined);});
    if (store) void run(begin ? "start" : "status",true);
    return () => {stop(); reset();};
  }, [store,bookId,chapter,begin]);
  useEffect(() => {
    if (play) return () => releaseLessonAudio(play.uri);
  },[play]);

  async function run(action:Action, localFirst=false) {
    if (!store) return;
    clearTimeout(timer.current);
    request.current?.abort();
    const ctrl = new AbortController(), signal = ctrl.signal, revision = getDeviceCacheRevision();
    request.current = ctrl;
    const active = () => !signal.aborted && revision === getDeviceCacheRevision();
    const send = (next:Action) => api<Job>("/v1/ai/lesson",{
      method:"POST",signal,timeoutMs:34000,
      body:JSON.stringify({action:next,chapter,mode,consent:true})
    });
    lock(true);
    fail("");
    resumeAction.current = action==="cancel" ? "status" : action;
    if (action==="start" || action==="retry") attempt.current=0;
    try {
      let audio = localFirst ? await store.recording(bookId,chapter).catch(()=>undefined) : undefined;
      if (!active()) return;
      if (!audio && action!=="play") {
        const next = await send(action);
        if (!active()) return;
        show(next);
        if (["queued","generating","assembling"].includes(next.state)) {
          resumeAction.current="status";
          if (++attempt.current>=65) {
            attempt.current=0;
            fail("This is taking longer than usual. You can check progress again.");
          } else timer.current=setTimeout(()=>void run("status"),next.state==="queued"?750:3000);
          return;
        }
        if (next.state!=="ready" || action==="cancel") return;
      }
      if (!audio) {
        resumeAction.current="play";
        audio=(await send("play")).audio;
        if (!active()) return;
        if (!audio || audio.length < 128) throw Error("Audio unavailable");
        if (Platform.OS!=="web") {
          await store.recording(bookId, chapter,audio).then(()=>{if(active())warn(false);},
            ()=>{if(active())warn(true);});
        }
      }
      if (!active()) return;
      const saved=await bookmark.read();
      if (!active()) return;
      setPlay({uri:saveLessonAudio(audio),seconds:saved?.seconds??0,speed:saved?.speed??1});
    } catch(e) {
      if (active()) fail(e instanceof ApiError?e.message:"Couldn’t open the recording. Please try again.");
    } finally {
      if (active()) lock(false);
    }
  }

  if (play) return <View style={{gap:12}}>
    <AudiobookPlayer key={play.uri} studio autoPlay title={title} artist={podcast?"Kira Studio · Podcast":"Kira Studio · Lesson"}
      url={play.uri} initialSeconds={play.seconds} initialSpeed={play.speed}
      chapter={position} onPrevious={previous} onNext={next} continueOnEnd={!!next}
      onPlayback={(seconds,_,speed,playing,ended)=>{
        if(ended && !next)completed?.();
        if(!playing||ended||Math.abs(seconds-lastPosition.current)>=5){
          lastPosition.current=seconds;
          bookmark.save({part:0,seconds:ended?0:seconds,speed});
        }
      }}
      onRetry={()=>{setPlay(undefined);void run("play");}}/>
    {saveWarning&&<Text style={{fontFamily:t.font.body,color:muted}}>Couldn’t save an offline copy. Check your storage.</Text>}
  </View>;

  const working=job&&["queued","generating","assembling"].includes(job.state);
  const done=job?.state==="ready", failed=job?.state==="failed";
  const caption=done?"Opening audio…":failed?"Recording interrupted":job?.state==="queued"?"In the queue":
    job?.state==="assembling"?"Joining the sections…":working?"Recording your lesson…":
    job?.state==="cancelled"?"Recording stopped":begin?"Starting your recording…":"Opening your lesson…";
  return <View style={{gap:20,paddingVertical:6}}>
    <LinearGradient colors={podcast?["#163535","#33655F","#648C76"]:["#3A1D18","#85321F","#C05C30"]}
      start={{x:0,y:0}} end={{x:1,y:1}} style={{borderRadius:24,padding:22,gap:20}}>
      <View style={{flexDirection:"row",alignItems:"center",gap:9}}>
        <Ionicons name={podcast?"people-outline":"headset-outline"} size={22} color="#FFE5C9"/>
        <Text style={{fontFamily:t.font.semibold,color:"#FFF1E3",fontSize:12,letterSpacing:1.8}}>
          KIRA {podcast?"PODCAST":"LESSON"}
        </Text>
      </View>
      <Wave small playing={!!working}/>
      <Text numberOfLines={3} style={{fontFamily:t.font.displayStrong,color:"#FFF8EF",fontSize:24}}>{title}</Text>
    </LinearGradient>
    <View style={{gap:10}}>
      <Text accessibilityLiveRegion="polite" style={{fontFamily:t.font.semibold,fontSize:16,color:ink}}>
        {error?"Couldn’t finish":caption}
      </Text>
      {working && job && <View style={{gap:10}}>
        <View accessibilityRole="progressbar" accessibilityValue={{min:0,max:job.total,now:job.done}}
          style={{backgroundColor:line,height:5,borderRadius:6,overflow:"hidden"}}>
          <View style={{backgroundColor:clay,height:5,width:(Math.min(1, job.done/Math.max(1,job.total))*100+'%') as DimensionValue}}/>
        </View>
        <Text style={{fontFamily:t.font.body,fontSize:13,color:muted}}>
          {job.done} of {job.total} sections saved. Return to Saved learning to pick up where you left off.
        </Text>
      </View>}
      {!!error && <Text accessibilityRole="alert" style={{fontFamily:t.font.body,color:t.error}}>{error}</Text>}
    </View>
    {error ? <KButton label="Try again" disabled={busy} onPress={()=>void run(resumeAction.current)}/>
      : working ? <KButton secondary label="Cancel recording" onPress={()=>void run("cancel")}/>
      : failed || job?.state==="cancelled" ? <KButton label="Resume recording" disabled={busy} onPress={()=>void run("retry")}/>
      : done && !busy ? <KButton icon="play" label="Play lesson" onPress={()=>void run("play")}/> : null}
  </View>;
}
