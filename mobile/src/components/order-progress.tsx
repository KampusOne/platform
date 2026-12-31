import { useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useThemeStyles, type Theme } from "@/src/lib/appearance";
import { orderDate, orderStatusLabel } from "@/src/lib/order-presentation";
import { ContentReveal } from "./content-reveal";

type OrderEvent = {status:string;occurred_at:string};
const exceptionalStates=["CANCELLED","DISPUTED","REFUNDED","PAYMENT_FAILED"];
function icon(status:string,pickup:boolean):keyof typeof Ionicons.glyphMap {
  if(exceptionalStates.includes(status))return "alert-circle-outline";
  if(status==="DELIVERED")return "checkmark-done-outline";
  if(status==="IN_DELIVERY")return "bicycle-outline";
  if(status==="READY")return pickup?"storefront-outline":"cube-outline";
  if(status==="PENDING_PAYMENT")return "time-outline";
  if(status==="PAID")return "card-outline";
  return "bag-handle-outline";
}

export function OrderProgress({status,pickup,rider=false,timeline=[]}:{status:string;pickup:boolean;rider?:boolean;timeline?:OrderEvent[]}){
  const {theme,styles}=useThemeStyles(createStyles);
  const complete=status==="DELIVERED";
  const exceptional=exceptionalStates.includes(status);
  // Keep a user's explicit preference while allowing a finished order to fold.
  const [preference,setPreference]=useState<boolean|null>(null);
  const expanded=preference??(!complete&&!exceptional);
  const color=complete||status==="REFUNDED"?theme.success:exceptional?theme.error:theme.accentText;
  const detail=complete?(pickup?"You have collected your items.":"Your items have been delivered.")
    :status==="PENDING_PAYMENT"?"Your payment is awaiting confirmation."
    :status==="READY"?(pickup?"Your items are ready to collect.":rider?"Waiting for the rider to collect your order.":"Your items are ready for delivery.")
    :status==="IN_DELIVERY"?(rider?"The rider has picked up your order.":"Your order is on its way to you.")
    :status==="PAID"?"The store has received your order."
    :status==="ACCEPTED"?"The store is getting your items ready.":"";
  // The API returns real events in ascending order. Keep refund, cancellation
  // and dispute events intact. Do not manufacture a delivery estimate.
  const history=timeline.slice().reverse();
  return <View style={styles.content}>
    <View accessibilityLiveRegion="polite" style={styles.statusRow}>
      <View style={styles.copy}>
        <Text accessibilityRole="header" style={[styles.status,{color}]}>{orderStatusLabel(status,pickup)}</Text>
        {!!detail&&<Text style={styles.detail}>{detail}</Text>}
      </View>
      <View style={styles.statusIcon}><Ionicons name={icon(status,pickup)} size={27} color={color}/></View>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel={expanded?"Hide order timeline":"View order timeline"}
      accessibilityState={{expanded}} onPress={()=>setPreference(!expanded)}
      style={({pressed})=>[styles.toggle,pressed&&styles.pressed]}>
      <Text style={styles.toggleText}>{expanded?"Hide order timeline":"View order timeline"}</Text>
      <Ionicons name={expanded?"chevron-up":"chevron-down"} size={16} color={theme.text}/>
    </Pressable>
    {expanded&&<View accessibilityLabel="Order timeline" style={styles.timeline}>
      {!history.length&&<Text style={styles.detail}>Updates will appear here as your order progresses.</Text>}
      {history.map((event,index)=>{
        const latest=index===0;
        const last=index===history.length-1;
        return <ContentReveal key={event.occurred_at+":"+event.status+":"+(history.length-index)} style={styles.event}>
          <View style={styles.markerColumn}>
            {!last&&<View style={styles.connector}/>}
            <View style={[styles.dot,latest&&{borderColor:color}]}>
              <View style={[styles.center,{backgroundColor:latest?color:theme.textMuted}]}/>
            </View>
          </View>
          <View style={[styles.eventCopy,!last&&styles.eventSpace]}>
            <Text style={[styles.eventTitle,latest&&styles.latest]}>{orderStatusLabel(event.status,pickup)}</Text>
            {!!orderDate(event.occurred_at)&&<Text style={styles.eventDate}>{orderDate(event.occurred_at)}</Text>}
          </View>
        </ContentReveal>;
      })}
    </View>}
  </View>;
}

const createStyles=(theme:Theme)=>StyleSheet.create({
  content:{gap:10},
  statusRow:{flexDirection:"row",gap:12,alignItems:"center",paddingBottom:6},
  statusIcon:{width:50,height:50,borderRadius:17,backgroundColor:theme.surfaceMuted,alignItems:"center",justifyContent:"center"},
  copy:{flex:1,minWidth:0,gap:6},
  status:{fontFamily:theme.font.displayStrong,fontSize:24,lineHeight:30,letterSpacing:-.4},
  detail:{fontFamily:theme.font.body,fontSize:13,lineHeight:20,color:theme.textMuted},
  toggle:{minHeight:46,borderTopWidth:1,borderColor:theme.border,flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8},
  toggleText:{fontFamily:theme.font.semibold,fontSize:13,lineHeight:19,color:theme.text,flexShrink:1},
  timeline:{paddingBottom:4},
  event:{flexDirection:"row",gap:12},
  markerColumn:{width:16,alignItems:"center"},
  connector:{position:"absolute",width:1.5,top:10,bottom:-8,backgroundColor:theme.border},
  dot:{width:16,height:16,borderRadius:8,backgroundColor:theme.surface,borderWidth:1,borderColor:theme.border,alignItems:"center",justifyContent:"center",marginTop:2},
  center:{width:6,height:6,borderRadius:3},
  eventCopy:{flex:1,flexDirection:"row",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",columnGap:10,rowGap:3},
  eventSpace:{paddingBottom:17},
  eventTitle:{fontFamily:theme.font.body,fontSize:13,lineHeight:20,color:theme.textMuted,flexShrink:1},
  latest:{fontFamily:theme.font.semibold,color:theme.text},
  eventDate:{fontFamily:theme.font.body,fontSize:11,lineHeight:17,color:theme.textMuted,flexShrink:1},
  pressed:{opacity:.6},
});
