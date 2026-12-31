import {useCallback,useEffect,useState} from "react";
import {KeyboardAvoidingView,Modal,Platform,Pressable,ScrollView,Text,TextInput,View} from "react-native";
import {useFocusEffect} from "expo-router";
import {useAuth} from "@/src/auth/auth-context";
import {useInk,KButton,IconKey} from "./kira-design";
import {breakAt,breakKey,calendarBreaks,validDay,type ClassBreak} from "@/src/lib/class-breaks";
import {readCache,writeCache,isDeviceCacheOwner} from "@/src/lib/device-cache";
import {api} from "@/src/lib/api";
import {syncAlarms,type Alarm} from "@/src/lib/alarms";
import {refreshScreenRead} from "@/src/lib/screen-read";
import type {CalendarDate} from "@/src/lib/calendar-recovery";
export function useBreaks(){
 const {user}=useAuth(),id=user?.id;
 const [mine,set]=useState<ClassBreak[]>([]),[school,load]=useState<ClassBreak[]>([]);
 useFocusEffect(useCallback(()=>{
  if(!id)return;
  let live=true;
  void readCache<ClassBreak[]>(breakKey(id)).then(r=>{if(live)set(r??[])});
  void refreshScreenRead<{events:CalendarDate[]}>("/v1/calendar",res=>{
    if(live&&Array.isArray(res.events))load(calendarBreaks(res.events));
  },()=>{if(live)load([])}).catch(()=>{});
  return ()=>{live=false};
 },[id]));
 return [...mine,...school];
}
export function BreakEditor({events}:{events:CalendarDate[]}){
 const {user}=useAuth(),id=user?.id;
 const {clay,ink,t,line,paper,muted}=useInk();
 const [opened,open]=useState(false),[items,set]=useState<ClassBreak[]>([]),[busy,wait]=useState(false),[hint,note]=useState("");
 const [title,name]=useState(""),[start,from]=useState(""),[finish,to]=useState("");
 useEffect(()=>{if(!id||!opened)return;let live=true;wait(true);void readCache<ClassBreak[]>(breakKey(id)).then(r=>{if(live){set(r??[]);wait(false)}});return ()=>{live=false}},[id,opened]);
 async function save(next:ClassBreak[]){
   if(!id||busy)return;
   wait(true);note("");
   try{
    await writeCache(breakKey(id),next);
    if(!isDeviceCacheOwner(id))return;
    set(next);name("");from("");to("");
    try{
      const data=await api<{alarms:Alarm[]}>("/v1/learning/alarms",{cache:"no-store"});
      const ok=Array.isArray(data.alarms)&&isDeviceCacheOwner(id)&&await syncAlarms(data.alarms,false,undefined,()=>isDeviceCacheOwner(id));
      note(ok?"Class reminders updated. Personal alarms are unchanged.":"Dates saved. Check alarm access in Settings.");
    }catch{note("Dates saved. Reconnect and refresh Alarms to update scheduled reminders.")}
   }catch{note("Couldn’t save these dates. Please retry.")}
   finally{wait(false)}
 }
 const label={fontFamily:t.font.semibold,fontSize:15,color:ink};
 const field={color:ink,fontFamily:t.font.body,borderWidth:1,borderColor:line,borderRadius:14,padding:13,fontSize:16};
 return <><Pressable disabled={!id} onPress={()=>open(true)} accessibilityRole="button" style={{padding:12}}><Text style={{...label,color:clay}}>Holidays</Text></Pressable>
 <Modal visible={opened} transparent animationType="slide" onRequestClose={()=>open(false)}>
  <KeyboardAvoidingView style={{backgroundColor:"#160D0780",flex:1,justifyContent:"flex-end"}} behavior={Platform.OS==="ios"?"padding":"height"}>
   <Pressable accessibilityLabel="Close" onPress={()=>open(false)} style={{flex:1}}/>
   <View style={{backgroundColor:paper,width:"100%",maxWidth:590,alignSelf:"center",borderTopLeftRadius:26,borderTopRightRadius:26,maxHeight:"88%"}}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:22,paddingBottom:45,gap:14}}>
     <View style={{flexDirection:"row",alignItems:"center"}}><Text style={{...label,fontSize:24,fontFamily:t.font.displayStrong,flex:1}}>Holidays</Text><IconKey icon="close" label="Close" onPress={()=>open(false)}/></View>
     <Text style={{color:muted,fontFamily:t.font.body,lineHeight:21}}>Pause class alarms on this device. Your personal alarms stay on.</Text>
     <TextInput style={field} value={title} onChangeText={name} placeholderTextColor={muted} placeholder="Holiday name" maxLength={70}/>
     <View style={{flexDirection:"row",gap:12}}>
     {[{text:"From",value:start,change:from},{text:"Through",value:finish,change:to}].map(d=><View key={d.text} style={{flex:1,gap:6}}><Text style={label}>{d.text}</Text><TextInput accessibilityLabel={d.text} style={field} value={d.value} onChangeText={d.change} placeholderTextColor={muted} placeholder="YYYY-MM-DD" maxLength={10}/></View>)}
     </View>
     <KButton disabled={busy} label={busy?"Updating…":"Add holiday"} onPress={()=>{
       if(!title.trim()||!validDay(start)||!validDay(finish)||start>finish)return note("Enter a name and valid dates in YYYY-MM-DD order.");
       void save([...items.filter(x=>x.start!==start||x.finish!==finish),{title:title.trim(),start,finish}]);
     }}/>
     {!!hint&&<Text accessibilityLiveRegion="polite" style={{...label,color:clay}}>{hint}</Text>}
     {[...items,...calendarBreaks(events)].map((item,i)=><View key={i} style={{borderTopWidth:1,borderTopColor:line,paddingTop:11,flexDirection:"row",alignItems:"center"}}>
       <View style={{flex:1,gap:4}}><Text style={label}>{item.title}</Text><Text style={{color:muted}}>{item.start} – {item.finish}</Text></View>
       {i<items.length?<IconKey disabled={busy} label="Remove holiday" icon="trash-outline" onPress={()=>void save(items.filter(x=>x!==item))}/>:<Text style={{color:clay}}>Calendar</Text>}
     </View>)}
    </ScrollView>
   </View>
  </KeyboardAvoidingView>
 </Modal></>
}
export function HolidayNotice({ranges,date,reduced}:{ranges:ClassBreak[];date:string;reduced:boolean}){
 const active=breakAt(ranges,date),{ink,t,clay,paper,muted}=useInk();
 const [closed,dismiss]=useState("");
 useFocusEffect(useCallback(()=>{dismiss("")},[]));
 if(!active||closed===date)return null;
 return <Modal visible transparent animationType={reduced?"none":"fade"} onRequestClose={()=>dismiss(date)}>
 <View style={{backgroundColor:"#170D0977",justifyContent:"center",alignItems:"center",padding:25,flex:1}}>
 <View style={{padding:26,width:"100%",maxWidth:410,gap:13,borderRadius:28,backgroundColor:paper}}>
   <View style={{height:46,justifyContent:"center",alignItems:"center"}}>
    {Array.from({length:18},(_,i)=><View key={i} style={{position:"absolute",left:(i*5.6+"%") as `${number}%`,top:(i*17)%38,width:5,height:10,borderRadius:2,transform:[{rotate:i*53+"deg"}],backgroundColor:[clay,"#EBAC37","#32816A","#EE8056"][i%4]!}}/>)}
   </View>
   <Text style={{color:clay,textAlign:"center",fontFamily:t.font.semibold}}>You’re on holiday</Text>
   <Text style={{color:ink,fontFamily:t.font.displayStrong,fontSize:25,textAlign:"center"}}>{active.title}</Text>
   <Text style={{color:muted,textAlign:"center",fontFamily:t.font.body,lineHeight:21}}>Class alarms are paused through {new Date(active.finish+"T12:00:00Z").toLocaleDateString("en-NG",{day:"numeric",month:"long",year:"numeric"})}. Your personal alarms stay on.</Text>
   <KButton label="View timetable" onPress={()=>dismiss(date)}/>
 </View></View></Modal>
}
