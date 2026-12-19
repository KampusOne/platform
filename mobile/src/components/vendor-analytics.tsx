import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { api } from '@/src/lib/api';
import { useAppearance } from '@/src/lib/appearance';
import { SkeletonBlock } from './skeleton';
import { RetryIconButton } from './retry-icon-button';

type Day = { day: string; orders: number; delivered: number; customers?: number; net_kobo: number | string };
const currency = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' });
export function VendorAnalytics({tutor=false}:{tutor?:boolean} = {}) {
  const [metric,choose] = useState<"orders"|"customers"|"net_kobo">("net_kobo");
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
      const result = await api<{ trend: Day[] }>(tutor?'/v1/agents/tutorials/analytics':'/v1/agents/analytics', { cache: 'reload', signal: controller.signal });
      if(!Array.isArray(result.trend) || !result.trend.length || result.trend.some(d=>!Number.isFinite(Number(d.net_kobo))))throw Error("Sales history is unavailable.");
      if (!controller.signal.aborted) {setDays(result.trend);select("")}
    } catch (caught) {
      if (!controller.signal.aborted) setError(caught instanceof Error ? caught.message : 'Sales could not load.');
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }, [tutor]);
  useFocusEffect(useCallback(() => {
    void load();
    return () => { request.current?.abort(); };
  }, [load]));
  const max = Math.max(1, ...(days ?? []).map(d => Number(d[metric])));
  const total = (days ?? []).reduce((n, d) => n + Number(d.net_kobo), 0);
  const orders = (days ?? []).reduce((n, d) => n + Number(d.orders), 0);
  const delivered = (days ?? []).reduce((n, d) => n + Number(d.delivered), 0);
  const date = (day:string) => new Date(day.slice(0,10)+"T12:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",timeZone:"UTC"});
  const labels = {net_kobo:tutor?"Fees":"Sales",orders:tutor?"Bookings":"Orders",customers:tutor?"Learners":"Customers"};
  const describe = (d:Day) => date(d.day)+" · "+(metric==="net_kobo" ? currency.format(Number(d[metric])/100) : Number(d[metric])+" "+labels[metric].toLowerCase());
  const picked = days?.find(d=>d.day===focus);
  const caption = {color:theme.textMuted,fontFamily:theme.font.body,fontSize:12};
  return <View style={{ padding: 17, borderWidth: 1, borderColor: theme.border, borderRadius: 22, backgroundColor: theme.surface, gap: 8, marginBottom: 14 }}>
    <View style={{flexDirection:"row",alignItems:"center",gap:8}}>
      <Text style={{ color: theme.text, fontFamily: theme.font.displayStrong, fontSize: 17,flex:1 }}>{tutor?"Session bookings":"Sales activity"}</Text>
      <Text style={caption}>Last 14 days</Text>
    </View>
    {days === null && loading ? <View accessibilityLabel="Loading sales" accessibilityState={{ busy: true }} style={{ gap: 12 }}>
      <SkeletonBlock width="48%" height={28} /><SkeletonBlock width="70%" /><SkeletonBlock height={52} />
    </View> : null}
    {days !== null ? <>
      <Text adjustsFontSizeToFit numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.displayStrong, fontSize: 30 }}>{currency.format(total / 100)}</Text>
      <Text style={caption}>{tutor?`${orders} bookings · ${delivered} completed`:`${orders} paid orders · ${delivered} delivered`}</Text>
      {orders>0 && <>
        <View style={{flexDirection:"row",flexWrap:"wrap",gap:4,marginTop:6}}>
          {(["net_kobo","orders","customers"] as const).filter(key=>days.every(d=>d[key]!=null)).map(key=>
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
      {!orders && <Text style={caption}>{tutor?"No confirmed sessions in this period.":"No paid orders in this period."}</Text>}
      {loading ? <Text accessibilityLiveRegion="polite" style={{ color: theme.textMuted }}>Updating sales…</Text> : null}
    </> : null}
    {error ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text accessibilityRole="alert" style={{ flex: 1, color: theme.error }}>{days !== null ? 'Showing the last loaded sales. ' : ''}{error}</Text>
      <RetryIconButton label="Retry sales" busy={loading} onPress={() => void load()} />
    </View> : null}
    <Text style={{ color: theme.textMuted, fontFamily: theme.font.body, fontSize: 11 }}>{tutor?"Booking fees exclude separate material sales.":"Sales remain pending until delivery."}</Text>
  </View>;
}
