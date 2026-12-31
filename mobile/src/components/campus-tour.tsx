import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useRef, useState } from "react";
import { Image, Modal, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useCampus } from "./campus-ui";
import { useReducedMotionPreference } from "./visual-system";

const steps=[
  {title:"Start with your week",body:"Import a timetable photo or PDF, then check your classes before saving.",action:"Import timetable",icon:"cloud-upload-outline",href:"/timetable-import"},
  {title:"See the semester ahead",body:"Check when teaching starts, where breaks fall and when exams begin.",action:"Academic calendar",icon:"calendar-outline",href:"/academic-calendar"},
  {title:"Study with Kira",body:"Ask about a course or bring a chapter to work through together. You can replay this tour from the side menu.",action:"Open Kira",icon:"sparkles-outline",href:"/ai"},
] as const;
type Stage="start"|"import"|"calendar"|"kira"|"done";
export function CampusTour({owner,active,joined,empty}:{owner:string;active:boolean;joined:string|null;empty:boolean}){
  const key="kampus.tour.1."+owner;
  const {tour}=useLocalSearchParams<{tour?:string}>();
  const handled=useRef<string|undefined>(undefined);
  const [index,set]=useState(-1);
  const {height}=useWindowDimensions(),safe=useSafeAreaInsets();
  const {t,clay}=useCampus();
  const reduced=useReducedMotionPreference();
  const queued=useRef<Promise<void>>(Promise.resolve());
  function persist(stage:Stage){
    queued.current=queued.current.then(()=>AsyncStorage.setItem(key,stage)).catch(()=>undefined);
  }
  useEffect(()=>{
    if(!active){set(-1);return;}
    let current=true;
    void queued.current.then(()=>AsyncStorage.getItem(key)).then(saved=>{
      if(!current)return;
      if(tour&&tour!==handled.current){
        handled.current=tour;
        router.setParams({tour:""});
        persist("start");set(0);return;
      }
      if(saved==="done")return;
      if(saved==="start"){set(0);return;}
      if(saved==="import"){set(empty?-1:1);return;}
      if(saved==="calendar"){set(1);return;}
      if(saved==="kira"){set(2);return;}
      if(empty&&joined&&Date.now()-Date.parse(joined)<7*86400000){persist("start");set(0);}
    }).catch(()=>undefined);
    return ()=>{current=false;};
  },[key,joined,active,empty,tour]);
  const step=steps[index];
  if(!active||!step)return null;
  const cancel=()=>{persist("done");set(-1);};
  const open=()=>{
    persist(index===0?"import":index===1?"kira":"done");set(-1);
    router.push(step.href);
  };
  return <Modal transparent animationType={reduced?"none":"fade"} visible onRequestClose={cancel}>
    <View accessibilityViewIsModal style={{flex:1,backgroundColor:"rgba(21,14,11,.82)",paddingTop:safe.top+6,paddingBottom:safe.bottom+12}}>
      <Pressable accessibilityRole="button" onPress={cancel} style={{alignSelf:"flex-end",padding:16,marginRight:8}}>
        <Text style={{fontFamily:t.font.semibold,color:"#fff",fontSize:16}}>Cancel</Text>
      </Pressable>
      <ScrollView contentContainerStyle={{paddingHorizontal:20,paddingBottom:24,width:"100%",maxWidth:510,alignSelf:"center"}}>
        <Pressable accessibilityRole="button" onPress={open} style={{flexDirection:"row",alignItems:"center",gap:14,backgroundColor:t.surface,padding:18,borderRadius:20,borderWidth:2,borderColor:"#f6a77b"}}>
          <Ionicons name={step.icon} size={25} color={clay}/>
          <Text style={{flex:1,color:t.text,fontFamily:t.font.displayStrong,fontSize:20}}>{step.action}</Text>
          <Ionicons name="arrow-forward" size={20} color={t.text}/>
        </Pressable>
        <View style={{paddingLeft:24,paddingVertical:9}}><Ionicons name="arrow-up" size={31} color="#ffb98b"/></View>
        <View style={{padding:22,gap:10,borderRadius:20,backgroundColor:t.surface}}>
          {index===0&&height>570&&<Image accessible={false} source={require("../../assets/illustrations/carousel-timetable-v3.webp")} resizeMode="contain" style={{width:"100%",height:Math.min(145,height*.17)}}/>}
          <Text style={{color:clay,fontFamily:t.font.semibold}}>KampusOne tour   ·   {index+1} / 3</Text>
          <Text style={{fontFamily:t.font.displayStrong,fontSize:24,color:t.text}}>{step.title}</Text>
          <Text style={{fontFamily:t.font.body,fontSize:15,lineHeight:22,color:t.textMuted}}>{step.body}</Text>
          {index<2&&<Pressable accessibilityRole="button" onPress={()=>{persist(index===0?"calendar":"kira");set(index+1);}} style={{alignSelf:"flex-end",paddingVertical:12}}>
            <Text style={{color:clay,fontFamily:t.font.semibold}}>Next tip  →</Text>
          </Pressable>}
        </View>
      </ScrollView>
    </View>
  </Modal>;
}
