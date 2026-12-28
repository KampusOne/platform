import { useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { randomUUID } from "expo-crypto";
import { api } from "@/src/lib/api";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { notebookStore } from "@/src/lib/notebook-store";
import { chooseFiles, importSource, askNotebook } from "@/src/lib/notebook-input";
import { calculate, displayNumber } from "@/src/lib/calculator";
import { notebookLimits, currentPlan, type PlanId, type SubscriptionAccess } from "@/src/lib/plan-cards";
import type { Book, Source } from "@/src/lib/study-notebook";
import { latestLessonNote, linkedNotebook, mergeLessonNote, tutorialQuestion, type Lesson } from "@/src/lib/tutorial-study";
import { NoteEditor, NotePage } from "./kira-notes";
import { CalculatorTools, calculatorModes, type CalculatorMode } from "./calculator-tools";
import { plainNote } from "@/src/lib/notebook-document";
type Props=Lesson & { title:string };
const tabs = ["Kira","Calculator","Notes"] as const;
type Tab=typeof tabs[number];
type Draft={bookId:string;newBook:boolean;id:string;name:string;text:string};
const message=(e:unknown)=>e instanceof Error?e.message:"Please try again.";
export function TutorialStudyWorkspace(props:Props){
  const {user}=useAuth();
  if(!user)return null;
  return <Workspace key={user.id+":"+user.universityId+":"+props.lessonId} owner={user.id} campus={user.universityId} {...props}/>;
}
function Workspace({resourceId,lessonId,title,owner,campus}:Props & {owner:string;campus:string|null}){
  const lesson=useMemo(()=>({resourceId,lessonId}),[resourceId,lessonId]);
  const store=useMemo(()=>notebookStore(owner,campus),[owner,campus]);
  const {theme:t}=useAppearance();
  const [tab,setTab]=useState<Tab>("Kira");
  const [books,setBooks]=useState<Book[]>([]),[bookId,setBookId]=useState(""),[draft,setDraft]=useState<Draft>(),[reading,setReading]=useState<Source>();
  const [loading,setLoading]=useState(true),[error,setError]=useState(""),[saveError,setSaveError]=useState(""),[saving,setSaving]=useState(""),[importing,setImporting]=useState(false);
  const pending=useRef<Draft | undefined>(undefined), timer=useRef<ReturnType<typeof setTimeout> | undefined>(undefined), writing=useRef<Promise<void> | undefined>(undefined), alive=useRef(true), operation=useRef<AbortController | undefined>(undefined);
  const [question,setQuestion]=useState(""),[includeNotes,setIncludeNotes]=useState(false),[answers,setAnswers]=useState<{question:string;text:string}[]>([]),[stage,setStage]=useState("");
  const retry=useRef<{fingerprint:string;id:string} | undefined>(undefined);
  const [expression,setExpression]=useState(""),[answer,setAnswer]=useState(""),[calcError,setCalcError]=useState(""),[angle,setAngle]=useState<"DEG"|"RAD">("DEG"),[mode,setMode]=useState<CalculatorMode>("Standard");
  const activeBook=books.find(b=>b.id===bookId);
  const [plan,setPlan]=useState<PlanId>("free");
  useEffect(()=>{const controller=new AbortController();void api<{subscription:SubscriptionAccess}>("/v1/ai/subscription",{cache:"no-store",signal:controller.signal}).then(r=>{if(!controller.signal.aborted)setPlan(currentPlan(r.subscription,Date.now()));}).catch(()=>{});return()=>controller.abort();},[owner,campus]);
  const maximum=notebookLimits[plan];
  const tier=plan==="pro"||plan==="premium"?"pro":"standard";
  const input={borderWidth:1,borderColor:t.border,borderRadius:10,padding:12,color:t.text,fontFamily:t.font.body};
  const label={fontFamily:t.font.semibold,color:t.text,fontSize:14};
  const muted={fontFamily:t.font.body,color:t.textMuted,fontSize:13,lineHeight:19};
  function publishBook(b:Book){if(alive.current)setBooks(all=>[b,...all.filter(x=>x.id!==b.id)]);}
  function startNote(b?:Book,s?:Source){
    const selected=b?.id??randomUUID();
    setBookId(selected);setReading(undefined);
    setDraft({bookId:selected,newBook:!b,id:s?.id??randomUUID(),name:s?.name??title.slice(0,120),text:s?.text??""});
    setSaving(s?"Saved":"Start writing");setSaveError("");
  }
  async function load(){
    setLoading(true);setError("");
    try{const all=await store.list();if(!alive.current)return;setBooks(all);const b=linkedNotebook(all,lesson);startNote(b,latestLessonNote(b,lesson));}
    catch(e){if(alive.current)setError(message(e));}finally{if(alive.current)setLoading(false);}
  }
  // Serial drain, with a fresh notebook read before every merge. No save overwrites a
  // different source merely because the editor opened before that source was added.
  function flush():Promise<void>{
    clearTimeout(timer.current);
    if(writing.current)return writing.current;
    writing.current=(async()=>{
      while(pending.current){
        const entry=pending.current;
        if(alive.current){setSaving("Saving…");setSaveError("");}
        try{
          const all=await store.list();
          const found=all.find(b=>b.id===entry.bookId);
          if(!found&&!entry.newBook)throw Error("This notebook was removed. Choose another notebook.");
          if(!found&&!plainNote(entry.text).trim()){if(pending.current===entry)pending.current=undefined;continue;}
          const book=found??{id:entry.bookId,title:title.slice(0,100),updated:Date.now(),sources:[],chat:[],outputs:[],tutorialLesson:lesson};
          const next=mergeLessonNote(book,lesson,entry,Date.now());
          if(next!==book)await store.save(next,maximum);
          if(next!==book)publishBook(next);
          if(pending.current===entry)pending.current=undefined;
          if(alive.current)setSaving("Saved on this device");
        }catch(e){if(alive.current){setSaving("Not saved");setSaveError(message(e));}throw e;}
      }
    })().finally(()=>{writing.current=undefined;});
    return writing.current;
  }
  function edit(patch:Partial<Pick<Draft,"name"|"text">>){
    if(!draft)return;
    const prior=pending.current?.id===draft.id?pending.current:draft;
    const next={...prior,...patch};setDraft(next);pending.current=next;setSaving("Editing");clearTimeout(timer.current);
    timer.current=setTimeout(()=>void flush().catch(()=>{}),400);
  }
  useEffect(()=>{
    alive.current=true;void load();
    const listener=AppState.addEventListener("change",state=>{if(state!=="active")void flush().catch(()=>{});});
    return()=>{alive.current=false;operation.current?.abort();listener.remove();void flush().catch(()=>{});};
  },[store,lesson]); // owner-scoped component remounts at lesson changes.
  async function changeNote(b?:Book,s?:Source){
    try{await flush();startNote(b,s);}catch{/* Keep the unsaved draft visible and retryable. */}
  }
  async function viewSource(b:Book,s:Source){
    try{await flush();if(s.kind==="note")startNote(b,s);else setReading(s);}catch{/* Keep unsaved draft. */}
  }
  async function importFiles(){
    if(importing||operation.current)return;
    try{await flush();const b=(await store.list()).find(x=>x.id===bookId);
      if(!b)throw Error("Write a note first to create this notebook, or choose an existing notebook.");
      const picks=await chooseFiles();if(!picks.length)return;
      const ctrl=new AbortController();operation.current=ctrl;setImporting(true);setError("");
      for(const pick of picks){
        // Explicitly use on-device reading, not a hidden upload of a student's files.
        const source=await importSource(pick,owner,tier,ctrl.signal,setStage,false);
        const latest=(await store.list()).find(x=>x.id===b.id);if(!latest)throw Error("Notebook was removed.");
        const next={...latest,updated:Date.now(),sources:[{...source,tutorialLesson:lesson},...latest.sources]};
        await store.save(next,maximum);publishBook(next);
      }
    }catch(e){if(alive.current)setError(message(e));}
    finally{operation.current=undefined;if(alive.current){setImporting(false);setStage("");}}
  }
  async function ask(){
    const q=question.trim();if(!q||operation.current)return;
    const ctrl=new AbortController();operation.current=ctrl;setError("");setStage("Asking Kira…");
    const prompt=tutorialQuestion(title,q,includeNotes?draft?.text:undefined);
    const fingerprint=JSON.stringify([prompt,tier]);
    const id=retry.current?.fingerprint===fingerprint?retry.current.id:randomUUID();retry.current={fingerprint,id};
    try{const text=await askNotebook({mode:"study",tier,prompt},id,ctrl.signal,setStage);
      if(ctrl.signal.aborted||!alive.current)return;
      setAnswers(a=>[...a,{question:q,text}]);setQuestion("");retry.current=undefined;
    }catch(e){if(alive.current)setError(message(e));}
    finally{operation.current=undefined;if(alive.current)setStage("");}
  }
  const button=(text:string,action:()=>void,active=false,disabled=false)=><Pressable accessibilityRole="button" accessibilityState={{selected:active,disabled}} disabled={disabled} onPress={action} style={{borderWidth:1,borderColor:active?t.deepBrand:t.border,backgroundColor:active?t.surfaceMuted:t.surface,borderRadius:10,paddingHorizontal:13,paddingVertical:10,opacity:disabled?.5:1}}><Text style={{...label,color:active?t.accentText:t.text}}>{text}</Text></Pressable>;
  return <View style={{gap:12,borderTopWidth:1,borderColor:t.border,paddingTop:16}}>
    <View style={{flexDirection:"row",gap:8}}>{tabs.map(x=><Pressable key={x} accessibilityRole="tab" accessibilityState={{selected:tab===x}} onPress={()=>{void flush().catch(()=>{});setError("");setTab(x);}} style={{flex:1,alignItems:"center",padding:12,borderBottomWidth:tab===x?2:0,borderColor:t.deepBrand}}><Text style={{...label,color:tab===x?t.accentText:t.textMuted}}>{x}</Text></Pressable>)}</View>
    {!!error&&<Text accessibilityRole="alert" style={muted}>{error}</Text>}
    {/* Keep all three panels mounted so calculations, chats and editing survive switching. */}
    <View style={{display:tab==="Kira"?"flex":"none",gap:10}}>
      <Text style={label}>Ask Kira about this topic</Text>
      <Text style={muted}>Kira has the lesson title, not its video transcript. You can include your written notes.</Text>
      {answers.map((a,n)=><View key={n} style={{gap:6,padding:12,borderRadius:12,backgroundColor:t.surfaceMuted}}><Text style={label}>{a.question}</Text><Text selectable style={{...muted,color:t.text}}>{a.text}</Text></View>)}
      <TextInput accessibilityLabel="Question for Kira" value={question} onChangeText={setQuestion} placeholder="Ask a question" placeholderTextColor={t.textMuted} multiline maxLength={3000} style={{...input,minHeight:64}}/>
      {!!plainNote(draft?.text??"").trim()&&button(includeNotes?"Include current notes ✓":"Include current notes",()=>setIncludeNotes(x=>!x),includeNotes)}
      {button(stage&&!importing?stage:"Ask Kira",()=>void ask(),false,!!operation.current||!question.trim())}
    </View>
    <View style={{display:tab==="Calculator"?"flex":"none",gap:10}}>
      <View style={{flexDirection:"row",flexWrap:"wrap",gap:6}}>{calculatorModes.map(x=><View key={x}>{button(x,()=>setMode(x),mode===x)}</View>)}</View>
      <View style={{flexDirection:"row",gap:6}}>{button("DEG",()=>setAngle("DEG"),angle==="DEG")}{button("RAD",()=>setAngle("RAD"),angle==="RAD")}</View>
      {mode==="Standard"?<><TextInput accessibilityLabel="Calculator expression" style={input} value={expression} onChangeText={setExpression} placeholder="e.g. 2*(3+4)" placeholderTextColor={t.textMuted}/>{button("Calculate",()=>{try{setAnswer(displayNumber(calculate(expression,{angle,values:{}})));setCalcError("");}catch(e){setAnswer("");setCalcError(message(e));}})}{!!answer&&<Text selectable style={label}>{answer}</Text>}{!!calcError&&<Text accessibilityRole="alert" style={muted}>{calcError}</Text>}</>:<CalculatorTools mode={mode} scope={{angle,values:{}}} fraction={false} notation="Auto"/>}
    </View>
    <View style={{display:tab==="Notes"?"flex":"none",gap:10}}>
      <View style={{flexDirection:"row",alignItems:"center",gap:8}}><Ionicons name="book-outline" size={19} color={t.accentText}/><Text style={label}>{activeBook?.title??"New lesson notebook"}</Text></View>
      {loading?<Text style={muted}>Opening your notebooks…</Text>:!draft?button("Retry opening notebooks",()=>void load()):<>
        <Text style={muted}>Choose a notebook or start one for this lesson. Notes are kept on this device as you write.</Text>
        {button("New lesson notebook",()=>void changeNote(),!activeBook)}
        {books.map(b=><View key={b.id}>{button(b.title+" · "+b.sources.length+" sources",()=>void changeNote(b,latestLessonNote(b,lesson)),b.id===bookId)}</View>)}
        {activeBook&&<View style={{gap:7}}>{button("New note",()=>void changeNote(activeBook))}{button(importing?stage:"Add a source file",()=>void importFiles(),false,importing||!!operation.current)}
          {activeBook.sources.map(s=><Pressable key={s.id} onPress={()=>void viewSource(activeBook,s)} accessibilityRole="button" style={{padding:9,borderBottomWidth:1,borderColor:t.border}}><Text style={label}>{s.name}</Text><Text style={muted}>{s.kind==="note"?"Note":s.kind.toUpperCase()}</Text></Pressable>)}</View>}
        {reading?<><Text style={label}>{reading.name}</Text><NotePage value={reading.text.slice(0,50000)}/>{button("Back to note",()=>setReading(undefined))}</>:<>
          <TextInput accessibilityLabel="Note title" value={draft.name} onChangeText={name=>edit({name})} maxLength={120} style={input}/>
          <NoteEditor key={draft.id} value={draft.text} onChange={text=>edit({text})} disabled={importing}/>
          <Text accessibilityLiveRegion="polite" style={muted}>{saving}</Text>
          {!!saveError&&<Text accessibilityRole="alert" style={muted}>{saveError}</Text>}
          {button("Save now",()=>void flush().catch(()=>{}))}
        </>}
      </>}
    </View>
  </View>;
}
