import { Ionicons } from "@expo/vector-icons";
import { useRef, useState, type ReactNode } from "react";
import { Pressable, Text, TextInput, View, type GestureResponderEvent } from "react-native";
import { randomUUID } from "expo-crypto";
import { Action, Field, Hint, row, useCampus } from "./campus-ui";

export type Ballot = {
  options?: string[] | undefined;
  quiz?: boolean | undefined;
  correct?: number | null | undefined;
  votes?: Record<number,number> | null | undefined;
  my_vote?: number | null | undefined;
};

export function readBallot(value: unknown):Ballot|undefined {
  if (!value || typeof value!=="object") return;
  const b=value as Ballot;
  if (!Array.isArray(b.options) || b.options.length<2 || b.options.length>6 ||
      !b.options.every(v=>typeof v==="string" && v.length>0 && v.length<=120)) return;
  return b;
}

export function BallotResults({item,disabled,vote,hold}: {
  item:Ballot; disabled:boolean; vote:(choice:number)=>void;
  hold?:(event:GestureResponderEvent)=>void;
}) {
  const {t,d,ink,copy,sub,clay,soft,line}=useCampus();
  const total=Object.values(item.votes||{}).reduce((sum,n)=>sum+Number(n),0);
  const answered=item.my_vote!=null;
  const reveal=!!item.quiz && answered && item.correct!=null;
  const locked=disabled || (!!item.quiz && answered);
  return <View style={{gap:7,alignSelf:"stretch"}}>
    {item.options?.map((text,index)=>{
      const picked=item.my_vote===index, correct=item.correct===index;
      const pct=total ? Math.round(100*Number(item.votes?.[index]||0)/total) : 0;
      const color=reveal ? (correct ? (d?"#7AE2A0":"#14663D") : (d?"#FFA499":"#A02929")) : clay;
      const score=reveal ? (correct ? "Correct" : "Incorrect") : "";
      return <Pressable key={index} accessibilityRole="radio" accessibilityState={{checked:picked,disabled:locked}}
        accessibilityLabel={[text,score,picked?"Your choice":"",answered || !item.quiz ? pct+" percent":""].filter(Boolean).join(", ")}
        onLongPress={hold} onPress={()=>{if(!locked)vote(index);}} disabled={locked&&!hold}
        style={({pressed})=>({...row,position:"relative",overflow:"hidden",borderWidth:1.2,borderRadius:14,
          borderColor:picked ? color : reveal ? color+"47" : line, backgroundColor:soft,minHeight:46,
          paddingHorizontal:10,paddingVertical:9,gap:8,opacity: pressed && !locked ? 0.73 : 1})}>
        {(answered || !item.quiz) && <View pointerEvents="none" style={{position:"absolute",top:0,left:0,bottom:0,
          width:(pct+"%") as `${number}%`,backgroundColor:color+(d?"26":"14")}}/>}
        <Ionicons size={19} color={reveal||picked?color:ink}
          name={reveal ? (correct?"checkmark-circle":"close-circle") : (picked?"radio-button-on":"radio-button-off")}/>
        <Text style={{...copy,flex:1,color:reveal?color:ink,fontFamily:picked?t.font.semibold:t.font.body}}>{text}</Text>
        {(answered || !item.quiz) && <Text style={{...sub,fontFamily:t.font.semibold,color:reveal?color:ink,fontVariant:["tabular-nums"]}}>{pct}%</Text>}
      </Pressable>;
    })}
    <Text accessibilityLiveRegion="polite" style={sub}>
      {item.quiz ? reveal ? (item.correct===item.my_vote ? "Correct  ·  " : "You chose "+String.fromCharCode(65+item.my_vote!)+"  ·  ") : answered ? "Answer saved  ·  " : "One attempt  ·  " : answered ? "Tap to change  ·  " : ""}
      {total} {item.quiz ? total===1?"answer":"answers" : total===1?"vote":"votes"}
    </Text>
  </View>;
}

export function ChoiceFields({options,correct,quiz,busy,change}:{
  options:string[];correct:number|null;quiz:boolean;busy:boolean;
  change:(next:string[],correct:number|null)=>void;
}) {
  const {t,sub,clay,ink,line,muted,d}=useCampus();
  const ok=d?"#7AE2A0":"#14663D";
  return <View style={{gap:10}}>
    <Text style={sub}>{quiz ? "Mark one correct answer. Results appear after each person answers." : "Everyone can pick one option and change their vote."}</Text>
    {options.map((value,i)=>{
      const chosen=quiz&&correct===i;
      return <View key={i} style={{...row,gap:4,borderColor:chosen?ok:line,borderWidth:1,borderRadius:16,
        backgroundColor:chosen?ok+"10":t.surface,paddingLeft:quiz?1:14,paddingRight:4}}>
        {quiz && <Pressable accessibilityRole="radio" accessibilityLabel={"Mark choice "+(i+1)+" correct"}
          accessibilityState={{checked:chosen}} disabled={busy} onPress={()=>change(options,i)}
          style={{width:44,height:48,alignItems:"center",justifyContent:"center"}}>
          <Ionicons name={chosen?"checkmark-circle":"ellipse-outline"} color={chosen?ok:muted} size={23}/>
        </Pressable>}
        <TextInput accessibilityLabel={"Option "+(i+1)} placeholder={"Option "+(i+1)}
          value={value} editable={!busy} maxLength={120} placeholderTextColor={muted}
          onChangeText={v=>change(options.map((old,j)=>i===j?v:old),correct)}
          style={{flex:1,fontFamily:t.font.body,color:ink,fontSize:15,minHeight:50,paddingVertical:12}}/>
        {options.length>2 && <Action icon="close" hint={"Remove option "+(i+1)} variant="link" disabled={busy}
          onPress={()=>change(options.filter((_,j)=>j!==i),correct==null||correct===i?null:correct>i?correct-1:correct)}/>}
      </View>;
    })}
    {options.length<6&&<Pressable accessibilityRole="button" disabled={busy}
      onPress={()=>change([...options,""],correct)} style={{...row,minHeight:44,paddingLeft:8}}>
      <Ionicons name="add-circle-outline" size={22} color={clay}/>
      <Text style={{...sub,color:clay,fontFamily:t.font.semibold,fontSize:14}}>Add option</Text>
    </Pressable>}
  </View>;
}

export function DirectBallotDraft({quiz,send,panel}:{
  quiz:boolean; send:(payload:{id:string;body:string;ballot:{options:string[];correct?:number}})=>Promise<void>;
  panel:(body:ReactNode,busy:boolean)=>ReactNode;
}) {
  const [body,type]=useState(""),[options,set]=useState(["",""]),[correct,mark]=useState<number|null>(null);
  const [busy,wait]=useState(false),[error,fail]=useState("");
  const key=useRef(""),saving=useRef(false);
  const choices=options.map(v=>v.trim());
  const duplicate=new Set(choices.filter(Boolean).map(v=>v.toLowerCase())).size!==choices.filter(Boolean).length;
  const blocked=busy||!body.trim()||choices.some(v=>!v)||duplicate||(quiz&&correct==null);
  function edit(){ key.current=""; fail(""); }
  async function submit() {
    if (saving.current||blocked)return;
    saving.current=true;wait(true);fail("");
    key.current ||= randomUUID();
    try {
      await send({id:key.current,body:body.trim(),ballot:{options:choices,...(quiz&&correct!=null?{correct}:{})}});
    } catch (e){fail(e instanceof Error?e.message:"Couldn’t send. Your choices are here to retry.");}
    finally{saving.current=false;wait(false);}
  }
  return <>{panel(<>
    <Field title="Question" placeholder="What would you like to ask?" autoFocus multiline maxLength={1000}
      value={body} editable={!busy} onChangeText={v=>{edit();type(v);}}/>
    <ChoiceFields options={options} correct={correct} busy={busy} quiz={quiz}
      change={(next,answer)=>{edit();set(next);mark(answer);}}/>
    {duplicate&&<Hint>Use different text for each option.</Hint>}
    {!!error&&<Hint>{error}</Hint>}
    <Action text={busy?"Sending…":quiz?"Send quiz":"Send poll"} icon="send" disabled={blocked} onPress={()=>void submit()}/>
  </>,busy)}</>;
}
