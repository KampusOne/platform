import {useMemo,useState,useEffect} from "react";
import {Text,View,Pressable} from "react-native";
import {Ionicons} from "@expo/vector-icons";
import {useAuth} from "../auth/auth-context";
import {readCache,writeCache} from "../lib/device-cache";
import {courseStages} from "../lib/course-timeline";
import {useInk} from "./kira-design";
import {StudyAnswer} from "./study-answer";

export function CourseTimeline({id,text}:{id:string;text:string}){
  const {user}=useAuth();
  const key="timeline."+user?.id+"."+id;
  const stages=useMemo(()=>courseStages(text),[text]);
  const count=stages.reduce((total,s)=>total+s.steps.length,0);
  const [done,set]=useState<string[]>();
  const {t,ink,line,clay,muted}=useInk();
  useEffect(()=>{
    let active=true;set(undefined);
    void readCache<string[]>(key).then(list=>{if(active)set(Array.isArray(list)?list:[])},()=>{if(active)set([])});
    return ()=>{active=false};
  },[key]);
  if(!stages.length)return <StudyAnswer value={text}/>;
  const complete=done?.length??0;
  return <View style={{gap:12}}>
    <Text style={{fontFamily:t.font.semibold,color:clay}}>{complete} of {count} steps completed</Text>
    <View style={{height:5,borderRadius:3,backgroundColor:line}}><View style={{height:5,borderRadius:3,width:(100*complete/count+"%") as `${number}%`,backgroundColor:clay}}/></View>
    {stages.map((s,i)=><View key={i}>
      <View style={{flexDirection:"row",gap:12,alignItems:"center"}}>
        <View style={{borderRadius:18,backgroundColor:clay,width:32,height:32,alignItems:"center",justifyContent:"center"}}>
          <Text style={{color:t.surface,fontFamily:t.font.semibold}}>{i+1}</Text>
        </View>
        <Text style={{flex:1,fontFamily:t.font.semibold,fontSize:18,color:ink}}>{s.title}</Text>
      </View>
      <View style={{marginLeft:15,borderLeftWidth:2,borderColor:line}}>
        {s.steps.map((step,j)=>{
          const row=i+"."+j,checked=!!done?.includes(row);
          return <Pressable key={row} disabled={!done} accessibilityRole="checkbox" accessibilityState={{checked}}
            onPress={()=>{if(!done)return;const items=checked?done.filter(k=>k!==row):[...done,row];set(items);void writeCache(key,items).catch(()=>undefined)}}
            style={{minHeight:48,flexDirection:"row",alignItems:"center",gap:9,paddingVertical:5}}>
            <View style={{width:14,height:2,backgroundColor:line}}/>
            <Ionicons name={checked?"checkmark-circle":"ellipse-outline"} color={checked?clay:muted} size={21}/>
            <Text style={{flex:1,color:checked?muted:ink,fontFamily:t.font.body,lineHeight:22}}>{step}</Text>
          </Pressable>
        })}
      </View>
    </View>)}
  </View>
}
