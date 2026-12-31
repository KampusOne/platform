import { useCallback, useRef, useState } from "react";
import { Pressable, Text, View, StyleSheet } from "react-native";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { ToolPage, ToolButton } from "@/src/components/toolkit";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { SlideIn } from "@/src/components/slide-in";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { useAppearance } from "@/src/lib/appearance";
import { useAuth } from "@/src/auth/auth-context";
import { api } from "@/src/lib/api";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { buckets, metrics, sections, formatMetric, type ActivityDay, type Metric } from "@/src/lib/my-analytics";

type Section = keyof typeof sections;
const tabs: Section[] = ["Overview","Content","Study"];
const periods = [7,28,90,365];
const icons = {
  views:"eye-outline",posts:"newspaper-outline",likes:"heart-outline",replies:"chatbubble-outline",
  reposts:"repeat",watch:"play-circle-outline",reading:"book-outline",kira:"sparkles-outline",questions:"help-circle-outline",
} as const;
const date = (day:string) => new Date(day + "T12:00:00Z")
  .toLocaleDateString("en-NG",{month:"short",day:"numeric",timeZone:"UTC"});

export default function MyAnalytics() {
  const { user } = useAuth();
  return user ? <OwnerAnalytics key={cacheScopeForUser(user)}/> :
    <ToolPage title="Analytics"><ScreenSkeleton variant="dashboard"/></ToolPage>;
}

function OwnerAnalytics() {
  const { theme:t, isDark } = useAppearance();
  const reduced = useReducedMotionPreference();
  const [section,change] = useState<Section>("Overview");
  const [days,range] = useState(7);
  const [metric,select] = useState<Metric>("views");
  const [selected,highlight] = useState<number | null>(null);
  const [data,publish] = useState<Record<number,ActivityDay[]>>({});
  const [error,fail] = useState("");
  const [busy,wait] = useState(true);
  const request = useRef<AbortController|null>(null);
  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    fail("");
    wait(true);
    try {
      const result = await api<{days:ActivityDay[]}>("/v1/account/my-analytics?days=" + days,
        {cache:"no-store",signal:controller.signal,timeoutMs:12000});
      if (controller.signal.aborted) return;
      if (!Array.isArray(result?.days) || result.days.length !== days) throw new Error();
      publish(previous=>({...previous,[days]:result.days}));
    } catch {
      if (!controller.signal.aborted) fail("Couldn’t refresh your activity. Check your connection and try again.");
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }, [days]);
  useFocusEffect(useCallback(()=>{
    void load();
    return ()=>request.current?.abort();
  },[load]));
  const entries = data[days];
  const busiest = entries?.reduce<ActivityDay|undefined>((best,day)=>
    (day.foreground ?? 0) > (best?.foreground ?? 0) ? day : best, undefined);
  const vendor = entries?.find(day=>day.shop && day.orders);
  const total = (key:Metric) => entries?.reduce((value,row)=>value+row[key],0) ?? 0;
  const bars = buckets(entries ?? [],metric);
  const peak = Math.max(1,...bars.map(b=>b.total));
  const bar = selected === null ? null : bars[selected];
  const headline = {color:t.text,fontFamily:t.font.displayStrong,fontSize:22};
  const muted = {color:t.textMuted,fontFamily:t.font.medium,fontSize:12,lineHeight:18};
  const accent = section === "Study" ? (isDark ? "#6AD7AE" : "#157858") : t.accentText;
  const span = (from:string,to:string) => from===to ? date(from) : date(from)+" – "+date(to);
  return <ToolPage title="Analytics" refreshing={busy && !!entries} onRefresh={()=>void load()}
    action={<Ionicons name="lock-closed-outline" accessibilityLabel="Only you" color={t.textMuted} size={18}/>}>
    <View accessibilityRole="tablist" style={[s.row,{borderBottomColor:t.border,borderBottomWidth:1}]}>
      {tabs.map(tab=><Pressable key={tab} accessibilityRole="tab" accessibilityState={{selected:section===tab}}
        onPress={()=>{change(tab);select(sections[tab][0]!);highlight(null);}}
        style={[s.tab,{borderBottomColor:tab===section ? accent : "transparent"}]}>
        <Text style={{fontFamily:t.font.semibold,color:tab===section?t.text:t.textMuted,fontSize:14}}>{tab}</Text>
      </Pressable>)}
    </View>
    <View style={[s.row,{gap:5,marginVertical:16}]}>
      {periods.map(n=><Pressable key={n} accessibilityRole="button" accessibilityLabel={"Last "+n+" days"}
        accessibilityState={{selected:n===days}} onPress={()=>{highlight(null);range(n);}}
        style={{flex:1,paddingVertical:13,alignItems:"center",borderRadius:12,backgroundColor:n===days?t.text:t.surfaceMuted}}>
        <Text style={{fontFamily:t.font.semibold,fontSize:13,color:n===days?t.canvas:t.textMuted}}>{n}d</Text>
      </Pressable>)}
    </View>
    {!!error && <View style={{gap:8,marginBottom:12}}>
      <Text accessibilityRole="alert" style={{...muted,color:t.error}}>{error}</Text>
      <ToolButton secondary disabled={busy} label="Try again" onPress={()=>void load()}/>
    </View>}
    {!entries && (busy || !error) && <ScreenSkeleton variant="dashboard"/>}
    {entries && <SlideIn key={section} from={12} reduced={reduced}>
      <LinearGradient colors={isDark ? [t.surfaceRaised,t.surface] :
        section==="Study"?["#E5F5ED","#FAFFFB"]:["#FDE9DD","#FFFCF9"]}
        style={{borderRadius:22,padding:18,borderWidth:1,borderColor:t.border,gap:6}}>
        <Text style={{...muted,color:accent,fontFamily:t.font.semibold,fontSize:14}}>{metrics[metric]}</Text>
        <Text accessibilityLiveRegion="polite" style={{...headline,fontSize:36}}>
          {formatMetric(metric,bar?.total ?? total(metric))}
        </Text>
        <Text style={muted}>{bar ? span(bar.from,bar.to) : "Last "+days+" days"} · WAT</Text>
        {total(metric)>0 ? <View style={[s.row,{gap:3,marginTop:12,alignItems:"stretch"}]}>
          {bars.map(({from,to,total:count},index)=><Pressable key={from}
            accessibilityRole="button" accessibilityLabel={span(from,to)+", "+formatMetric(metric,count)}
            accessibilityState={{selected:index===selected}} onPress={()=>highlight(selected===index?null:index)}
            style={{flex:1,gap:6,height:135}}>
            <View style={{flex:1,justifyContent:"flex-end",paddingHorizontal:2,borderBottomWidth:1,borderColor:t.border}}>
              <View style={{backgroundColor:accent,minHeight:count?3:0,height:(100*count/peak+"%") as `${number}%`,
                 borderTopLeftRadius:6,borderTopRightRadius:6,opacity:selected===null || index===selected ? 1:.32}}/>
            </View>
            <Text numberOfLines={1} style={{...muted,textAlign:"center",fontSize:10}}>
              {days===365?from.slice(5,7):Number(from.slice(-2))}
            </Text>
          </Pressable>)}
        </View> : <View style={{marginVertical:14,gap:6}}>
          <Text style={{...headline,fontSize:18}}>No activity in this period</Text>
          <Text style={muted}>Try another date range or choose a different measure below.</Text>
        </View>}
        {!!total(metric) && <Text style={muted}>Tap a bar for dates and totals.</Text>}
      </LinearGradient>
      <Text style={{...headline,fontSize:19,marginTop:24,marginBottom:12}}>{section==="Overview"?"Your activity":section==="Study"?"Study time & questions":"Your posts"}</Text>
      <View style={{flexDirection:"row",flexWrap:"wrap",gap:10}}>
        {sections[section].map(key=><Pressable key={key} accessibilityRole="button"
          accessibilityState={{selected:key===metric}} onPress={()=>{select(key);highlight(null);}}
          style={({pressed})=>({flexBasis:"46%",flexGrow:1,gap:6,padding:15,borderRadius:16,
            borderWidth:1,borderColor:key===metric?accent:t.border,backgroundColor:pressed?t.surfaceMuted:t.surface})}>
          <Ionicons name={icons[key]} color={key===metric?accent:t.textMuted} size={18}/>
          <Text style={muted}>{metrics[key]}</Text>
          <Text adjustsFontSizeToFit numberOfLines={1} style={headline}>{formatMetric(key,total(key))}</Text>
        </Pressable>)}
      </View>
      {section==="Overview" && (busiest || vendor) && <View style={{marginTop:22,gap:14}}>
        <Text style={{...headline,fontSize:19}}>Highlights</Text>
        {busiest && <View style={[s.row,{gap:14}]}>
          <Ionicons name="calendar-outline" color={accent} size={22}/>
          <View style={{flex:1,gap:3}}>
            <Text style={muted}>Most active day</Text>
            <Text style={{...headline,fontSize:16}}>{date(busiest.day)} · {formatMetric("watch",busiest.foreground ?? 0)} in the app</Text>
          </View>
        </View>}
        {vendor && <View style={[s.row,{gap:14}]}>
          <Ionicons name="storefront-outline" color={accent} size={22}/>
          <View style={{flex:1,gap:3}}>
            <Text style={muted}>Top shop by paid orders</Text>
            <Text numberOfLines={2} style={{...headline,fontSize:16}}>{vendor.shop} · {vendor.orders} {vendor.orders===1?"order":"orders"}</Text>
          </View>
        </View>}
      </View>}
      <View style={{marginTop:22,gap:8}}>
        {section!=="Study" && <Text style={muted}>Views count each other account once per published post. Likes, comments and reposts exclude your own activity.</Text>}
        {section!=="Content" && <Text style={muted}>Watch time counts foreground playback from this update. Group reading uses finished sessions. Kira time covers open chats and notebooks. These measures may overlap.</Text>}
        <Text style={muted}>Only you can open this summary. Recent activity may take a moment to sync.</Text>
      </View>
    </SlideIn>}
  </ToolPage>;
}
const s = StyleSheet.create({
  row:{flexDirection:"row",alignItems:"center"},
  tab:{minHeight:46,flex:1,justifyContent:"center",alignItems:"center",borderBottomWidth:2},
});
