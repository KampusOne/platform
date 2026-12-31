import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect } from "expo-router";
import { useLiveRefresh } from "../lib/live-updates";
import { useAppearance } from "../lib/appearance";
import { api } from "../lib/api";
import { SkeletonBlock } from "./skeleton";
const currency=new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN"});
type Wallet={available_kobo:number|string};
type Wallets={store:Wallet;tutorials:Wallet;deliveries:Wallet};

export function AgentBalance({role}:{role:'VENDOR'|'TUTOR'|'RIDER'}) {
  const {theme}=useAppearance();
  const [hidden,mask]=useState(false),[balance,show]=useState<number>(),[error,fail]=useState(false);
  const [cycle,reload]=useState(0);
  useLiveRefresh("/v1/agents",()=>reload(n=>n+1),60000,true);
  useFocusEffect(useCallback(()=>{
    const ctrl=new AbortController();
    void api<Wallets>("/v1/agents/earnings",{cache:"no-store",signal:ctrl.signal}).then(data=>{
      const kobo=data[role==='VENDOR'?'store':role==='TUTOR'?'tutorials':'deliveries']?.available_kobo;
      if(kobo==null||!Number.isSafeInteger(Number(kobo))) throw Error();
      if(!ctrl.signal.aborted){show(Number(kobo));fail(false);}
    }).catch(()=>{if(!ctrl.signal.aborted){show(undefined);fail(true);}});
    return ()=>ctrl.abort();
  },[role,cycle]));
  return <View style={{borderTopWidth:1,borderColor:"#FFFFFF30",paddingTop:6,marginTop:8}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:4}}>
      <Text style={{color:"#F7E9DE",fontFamily:theme.font.medium,fontSize:13}}>Available balance</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={hidden?"Show balance":"Hide balance"} onPress={()=>mask(v=>!v)}
        style={{height:44,width:44,alignItems:"center",justifyContent:"center"}}>
        <Ionicons name={hidden?"eye-off-outline":"eye-outline"} size={18} color="#fff"/>
      </Pressable>
    </View>
    {hidden||balance!==undefined?<Text style={{fontFamily:theme.font.displayStrong,fontSize:32,color:"#fff",fontVariant:["tabular-nums"]}}
      adjustsFontSizeToFit numberOfLines={1}>{hidden?"****":currency.format(balance!/100)}</Text>
      :error?<Pressable accessibilityRole="button" onPress={()=>reload(n=>n+1)}>
        <Text style={{fontFamily:theme.font.semibold,color:"#fff",paddingBottom:8}}>Balance unavailable · Try again</Text>
      </Pressable>:<SkeletonBlock width="53%" height={32}/>}
  </View>;
}
