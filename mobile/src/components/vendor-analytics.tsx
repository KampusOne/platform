import { useLiveRefresh } from '../lib/live-updates';
import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { api } from '@/src/lib/api';
import { useAppearance } from '@/src/lib/appearance';
import { SkeletonBlock } from './skeleton';
import { RetryIconButton } from './retry-icon-button';

type Day = { day: string; orders: number; delivered: number; customers?: number; net_kobo: number | string };
const currency = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' });
type Popular={title:string;units:number};
export function VendorAnalytics({tutor=false,rider=false}:{tutor?:boolean;rider?:boolean} = {}) {
  const [material,switchMode]=useState(tutor);
  return <>
    {tutor && <View style={{flexDirection:"row",gap:12,marginBottom:8}}>
      {["Materials","Tutorial sessions"].map((title,i)=><ChartChoice key={i} title={title} chosen={material===(i===0)} choose={()=>switchMode(i===0)}/>)}
    </View>}
    <SalesChart key={String(material)} material={material} tutor={tutor} rider={rider}/>
  </>;
}
function ChartChoice({title,chosen,choose}:{title:string;chosen:boolean;choose:()=>void}){
  const {theme}=useAppearance();
  return <Pressable accessibilityRole="tab" accessibilityState={{selected:chosen}} onPress={choose}
    style={{paddingVertical:12,paddingHorizontal:6,borderBottomWidth:2,borderColor:chosen?theme.brand:"transparent"}}>
    <Text style={{fontFamily:theme.font.semibold,color:chosen?theme.accentText:theme.textMuted}}>{title}</Text>
  </Pressable>;
}
function SalesChart({material,tutor,rider}:{material:boolean;tutor:boolean;rider:boolean}){
  const [popular,rank]=useState<Popular[]>([]);
  const [metric,choose] = useState<"orders"|"customers"|"net_kobo"|"delivered">("net_kobo");
  const [focus,select]=useState("");
  const { theme } = useAppearance();
  const [days, setDays] = useState<Day[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setLoading(true); setError('');
    try {
      const result = await api<{trend:Day[];items?:Popular[]}>(rider?'/v1/agents/rider-analytics':material?'/v1/agents/tutorials/material-trend':tutor?'/v1/agents/tutorials/analytics':'/v1/agents/analytics', { cache:'no-store', signal: controller.signal });
      if(!Array.isArray(result.trend) || !result.trend.length || result.trend.some(d=>!Number.isFinite(Number(d.net_kobo))))throw Error("Sales history is unavailable.");
      if (!controller.signal.aborted) {
        setDays(rider ? result.trend.slice(-7) : result.trend);select("");
        if(!rider&&!tutor){
          const top=await api<{items:Popular[]}>('/v1/agents/analytics/products',{cache:"no-store",signal:controller.signal}).catch(()=>null);
          if(!controller.signal.aborted)rank(top?.items??[]);
        }else rank(result.items??[]);
      }
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Sales could not load.');
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }, [tutor,rider,material]);
  useLiveRefresh("/v1/agents",load,90000);
  useFocusEffect(useCallback(() => {
    void load();
    return () => { request.current?.abort(); };
  }, [load]));
  const max = Math.max(1, ...(days ?? []).map(d => Number(d[metric])));
  const total = (days ?? []).reduce((n, d) => n + Number(d.net_kobo), 0);
  const orders = (days ?? []).reduce((n, d) => n + Number(d.orders), 0);
  const delivered = (days ?? []).reduce((n, d) => n + Number(d.delivered), 0);
  const date = (day:string) => new Date(day.slice(0,10)+"T12:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",timeZone:"UTC"});
  const labels = {net_kobo:rider?"Earned":material?"Revenue":tutor?"Fees":"Sales",orders:rider?"Accepted":material?"Purchases":tutor?"Bookings":"Orders",customers:tutor?"Learners":"Customers",delivered:"Completed"};
  const describe = (d:Day) => date(d.day)+" · "+(metric==="net_kobo" ? currency.format(Number(d[metric])/100) : Number(d[metric])+" "+labels[metric].toLowerCase());
  const picked = days?.find(d=>d.day===focus);
  const caption = {color:theme.textMuted,fontFamily:theme.font.body,fontSize:12};
  return <View style={{ padding: 17, borderWidth: 1, borderColor: theme.border, borderRadius: 22, backgroundColor: theme.surface, gap: 8, marginBottom: 14 }}>
    <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
      <Text style={{ color: theme.text, fontFamily: theme.font.displayStrong, fontSize: 17,flex:1 }}>{rider?"Delivery activity":material?"Material sales":tutor?"Session bookings":"Sales activity"}</Text>
      <Text style={caption}>Last {rider?7:14} days</Text>
    </View>
    {days === null && loading ? <View accessibilityLabel="Loading sales" accessibilityState={{ busy: true }} style={{ gap: 12 }}>
      <SkeletonBlock width="48%" height={28} /><SkeletonBlock width="70%" /><SkeletonBlock height={52} />
    </View> : null}
    {days !== null ? <>
      <Text adjustsFontSizeToFit numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.displayStrong, fontSize: 30 }}>{currency.format(total / 100)}</Text>
      <Text style={caption}>{rider?`${orders} accepted · ${delivered} completed`:material?`${orders} purchases`:tutor?`${orders} bookings · ${delivered} completed`:`${orders} paid orders · ${delivered} delivered`}</Text>
      {(orders>0||delivered>0) && <>
        <View style={{flexDirection:"row",flexWrap:"wrap",gap:4,marginTop:6}}>
          {(["net_kobo","orders",rider?"delivered":"customers"] as const).filter(key=>days.every(d=>d[key]!=null)).map(key=>
            <Pressable key={key} accessibilityRole="button" accessibilityState={{selected:metric===key}} onPress={()=>{choose(key);select("")}}
              style={{minHeight:40,paddingHorizontal:12,justifyContent:"center",borderRadius:12,backgroundColor:metric===key?theme.surfaceTint:"transparent"}}>
              <Text style={{fontFamily:theme.font.semibold,color:metric===key?theme.accentText:theme.textMuted,fontSize:12}}>{labels[key]}</Text>
            </Pressable>)}
        </View>
        <Text accessibilityLiveRegion="polite" style={{...caption,color:theme.text}}>{picked?describe(picked):"Tap a bar for the daily breakdown"}</Text>
        <View style={{height:94,flexDirection:"row",backgroundColor:theme.surfaceMuted,borderRadius:10,paddingHorizontal:6}}>
          {days.map(d=><Pressable key={d.day} accessibilityRole="button" accessibilityLabel={describe(d)} accessibilityState={{selected:focus===d.day}}
            onPress={()=>select(focus===d.day?"":d.day)} style={{flex:1,justifyContent:"flex-end",paddingHorizontal:2,paddingBottom:5}}>
              <View style={{height:Math.max(3,80*Number(d[metric])/max),borderRadius:4,backgroundColor:Number(d[metric])>0?theme.brand:theme.border,
                opacity:!focus||focus===d.day?1:0.38}}/>
          </Pressable>)}
        </View>
        <View style={{flexDirection:"row",justifyContent:"space-between"}}>
          <Text style={caption}>{date(days[0]!.day)}</Text>
          <Text style={caption}>{date(days[days.length-1]!.day)}</Text>
        </View>
      </>}
      {popular.length>0 && <View style={{gap:10,marginTop:7}}>
        <Text style={{...caption,fontFamily:theme.font.bold}}>{tutor?"Top materials":"Most purchased"}</Text>
        {popular.map((item,i)=><View key={i} style={{gap:6}}>
          <View style={{flexDirection:"row",gap:12}}>
            <Text numberOfLines={1} style={{...caption,flex:1,color:theme.text}}>{item.title}</Text>
            <Text style={{...caption,fontFamily:theme.font.bold}}>{item.units} sold</Text>
          </View>
          <View style={{height:5,borderRadius:4,backgroundColor:theme.border}}>
            <View style={{width:`${Math.round(100*item.units/Math.max(1,popular[0]!.units))}%`,height:5,borderRadius:4,backgroundColor:theme.success}}/>
          </View>
        </View>)}
      </View>}
      {!orders && !delivered && <Text style={caption}>{rider?"No rides in the last week.":material?"No paid materials in this period.":tutor?"No confirmed sessions in this period.":"No paid orders in this period."}</Text>}
      {loading ? <Text accessibilityLiveRegion="polite" style={{ color: theme.textMuted }}>Updating sales…</Text> : null}
    </> : null}
    {error ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text accessibilityRole="alert" style={{ flex: 1, color: theme.error }}>{days !== null ? 'Showing the last loaded sales. ' : ''}{error}</Text>
      <RetryIconButton label="Retry sales" busy={loading} onPress={() => void load()} />
    </View> : null}
    <Text style={{ color: theme.textMuted, fontFamily: theme.font.body, fontSize: 11 }}>{rider?"Earnings reflect completed deliveries.":material?"Net sales from verified purchases.":tutor?"Booking fees exclude separate material sales.":"Paid sales become available after delivery."}</Text>
  </View>;
}
