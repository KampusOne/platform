import { useCallback, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { randomUUID } from "expo-crypto";
import { Ionicons } from "@expo/vector-icons";
import { Action, Hint, campus, row, useCampus, useAction } from "./campus-ui";
import { SkeletonBlock } from "./skeleton";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";

type Balance = {
  paid: number;
  collected_kobo: number | string;
  available_kobo: number | string;
  reserved_kobo: number | string;
  review_id: string | null;
  reviewEnabled: boolean;
  week: number[];
  destinations: {id: string; bank: string | null; last4: string}[];
};
const currency = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const money = (kobo: string | number) => currency.format(Number(kobo)/100);

export function OrganiserBalance({collection, tickets = false}: {collection: string; tickets?: boolean}) {
  const {card, label, title, sub, pale, clay, line, t} = useCampus();
  const {busy, run, status, fail} = useAction();
  const [hidden,mask]=useState(false);
  const [balance, setBalance] = useState<Balance>();
  const [error, setError] = useState("");
  const [selection, select] = useState("");
  const [confirming, confirm] = useState(false);
  const [revision, refresh] = useState(0);
  const pending = useRef({key:"",requestId:""});
  const path = "collections/"+collection;
  useFocusEffect(useCallback(()=>{
    let active=true;
    const scope = getDeviceCacheRevision();
    setError(""); confirm(false);
    void campus<Balance>(path+"/balance").then(data=>{
      if(active && scope===getDeviceCacheRevision())setBalance(data);
    }).catch(e=>{
      if(active && scope===getDeviceCacheRevision()){
        setBalance(undefined);
        setError(e instanceof Error ? e.message : "The balance could not be verified.");
      }
    });
    return ()=>{active=false;};
  },[path,revision]));
  const reload=()=>{fail("");confirm(false);refresh(v=>v+1);};
  if(error) return <Hint retry={reload}>{error}</Hint>;
  if(!balance) return <View style={card}><SkeletonBlock width="48%" height={22}/><SkeletonBlock height={80}/></View>;

  const amount=Number(balance.available_kobo);
  const bank=balance.destinations.find(item=>item.id===selection)??balance.destinations[0];
  const peak=Math.max(1,...balance.week);
  const total=balance.week.reduce((a,b)=>a+b,0);
  const action=async()=>{
    const scope=getDeviceCacheRevision();
    try {
      if (balance.review_id) {
        await campus(path+"/withdrawal-reviews/"+balance.review_id+"/cancel",{});
      } else if(bank){
        const key=[collection,bank.id,amount].join(".");
        if(pending.current.key!==key)pending.current={key,requestId:randomUUID()};
        await campus(path+"/withdrawal-reviews",{requestId:pending.current.requestId,setupId:bank.id,amountKobo:amount});
      }
      pending.current={key:"",requestId:""};
    } finally {
      // Reconcile the hold even when the acknowledgement was lost.
      if(scope===getDeviceCacheRevision()){
        setBalance(undefined); confirm(false); refresh(v=>v+1);
      }
    }
  };
  return <View style={card}>
    <View style={{...row,justifyContent:"space-between"}}>
      <View style={{flex:1,gap:4}}>
        <Pressable onPress={()=>mask(v=>!v)} accessibilityRole="button" accessibilityLabel={hidden?"Show balance":"Hide balance"} style={{...row,minHeight:44}}>
          <Text style={sub}>Available balance</Text><Ionicons name={hidden?"eye-off-outline":"eye-outline"} size={18} color={clay}/>
        </Pressable>
        <Text style={title}>{hidden?"****":money(amount)}</Text>
      </View>
      <Action icon="refresh" hint="Refresh balance" disabled={busy} variant="soft" onPress={reload}/>
    </View>
    <View style={{padding:13,borderRadius:16,backgroundColor:pale,gap:10}}>
      <Text style={label}>{total} {tickets?"tickets":"payments"} · Last 7 days</Text>
      <View style={{...row,alignItems:"flex-end",gap:4}}>
        {balance.week.map((value,index)=><View key={index} accessible accessibilityLabel={(index===6?"Today":(6-index)+" days ago")+", "+value}
          style={{alignItems:"center",flex:1,gap:4}}>
          <Text style={sub}>{value}</Text>
          <View style={{backgroundColor:value?clay:line,borderRadius:4,height:value?6+36*value/peak:3,width:"70%"}}/>
        </View>)}
      </View>
      <View style={{...row,justifyContent:"space-between"}}><Text style={sub}>6 days ago</Text><Text style={sub}>Today · WAT</Text></View>
    </View>
    <Text style={sub}>{hidden?"****":money(balance.collected_kobo)} collected · {balance.paid} verified</Text>
    {balance.review_id ? <>
      <Text style={label}>{hidden?"****":money(balance.reserved_kobo)} reserved for review</Text>
      <Text style={sub}>No bank transfer has been sent. You can cancel the request to release the balance.</Text>
      <Action variant="soft" text="Cancel withdrawal request" disabled={busy} onPress={()=>void run(action)}/>
    </> : amount<=0 ? <Text style={sub}>Only verified receipts qualify for withdrawal review.</Text>
      : !balance.reviewEnabled ? <Text style={sub}>Withdrawal requests are paused. Your receipts are saved.</Text>
      : !bank ? <>
        <Text style={sub}>Withdrawal review requires an approved Bachs account on your campus agent profile.</Text>
        <Action variant="soft" text="View bank setup" onPress={()=>router.push("/bank-account")}/>
      </> : confirming ? <>
        <Text style={label}>Request a review of {hidden?"****":money(amount)}</Text>
        {balance.destinations.map(item=><Pressable key={item.id} accessibilityRole="radio" accessibilityState={{selected:bank.id===item.id}}
          disabled={busy} onPress={()=>select(item.id)} style={{...row,minHeight:46}}>
          <Ionicons name={bank.id===item.id?"radio-button-on":"radio-button-off"} size={20} color={clay}/>
          <Text style={{...sub,flex:1,fontFamily:t.font.semibold}}>{item.bank||"Bank account"} · •••• {item.last4}</Text>
        </Pressable>)}
        <Text style={sub}>This reserves your balance for finance review. Bank transfers are unavailable at this stage.</Text>
        <Action text={hidden?"Show balance to confirm":"Reserve for review"} disabled={busy||hidden} onPress={()=>void run(action)}/>
        <Action text="Back" variant="link" disabled={busy} onPress={()=>confirm(false)}/>
      </> : <Action icon="wallet-outline" text="Request withdrawal" disabled={busy} onPress={()=>confirm(true)}/>}
    {status}
  </View>;
}
