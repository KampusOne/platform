import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { router, useFocusEffect } from "expo-router";
import { useAuth } from "@/src/auth/auth-context";
import { ToolPage, ToolButton } from "@/src/components/toolkit";
import { ScreenSkeleton } from "@/src/components/skeleton";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { useToast } from "@/src/components/toast";
import { useAppearance } from "@/src/lib/appearance";
import { loadStreak, useStreakSnapshot } from "@/src/lib/streak-snapshot";
import { readCache, writeCache } from "@/src/lib/device-cache";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { sharedLink } from "@/src/lib/shared-links";
import { shareContent } from "@/src/lib/share-content";
import { streakMilestone, streakMilestones } from "@/src/lib/streak-theme";

function Confetti({color}:{color:string}) {
  const reduced = useReducedMotionPreference();
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(()=>{
    if (reduced) return;
    const run=Animated.timing(progress,{toValue:1,duration:1750,easing:Easing.out(Easing.quad),
      useNativeDriver:true,isInteraction:false});
    run.start();
    return ()=>run.stop();
  },[reduced,progress]);
  if (reduced) return null;
  return <View pointerEvents="none" accessible={false} style={[StyleSheet.absoluteFill,{overflow:"hidden"}]}>
    {Array.from({length:24},(_,i)=><Animated.View key={i} style={{
      position:"absolute",width:5,height:10,borderRadius:i%2?4:1,
      left:(i*37%100+"%") as `${number}%`,top:-16-i%4*18,
      backgroundColor:[color,"#E8AC43","#6883BA","#D66B3E"][i%4],
      opacity:progress.interpolate({inputRange:[0,.7,1],outputRange:[1,1,0]}),
      transform:[
        {translateY:progress.interpolate({inputRange:[0,1],outputRange:[0,240+i%3*60]})},
        {translateX:progress.interpolate({inputRange:[0,.5,1],outputRange:[0,(i%2?1:-1)*24,3]})},
        {rotate:progress.interpolate({inputRange:[0,1],outputRange:[i*11+"deg",i*11+305+"deg"]})},
      ],
    }}/>)}
  </View>;
}

export default function StreakScreen() {
  const {user}=useAuth();
  return user ? <Streak key={cacheScopeForUser(user)} owner={user.id}/> :
    <ToolPage title="Your streak"><ScreenSkeleton variant="dashboard"/></ToolPage>;
}

function Streak({owner}:{owner:string}) {
  const {theme:t,isDark} = useAppearance();
  const toast = useToast();
  const data = useStreakSnapshot(owner);
  const [busy,wait]=useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error,fail]=useState("");
  const [expanded,expand]=useState(false);
  const [celebrate,cheer]=useState("");
  const request=useRef<AbortController|null>(null);
  const load = useCallback(async(refresh=false)=>{
    request.current?.abort();
    const ctl=new AbortController();
    request.current=ctl;
    fail("");
    wait(true);
    setRefreshing(refresh);
    try {
      const snapshot = await loadStreak(owner,refresh);
      if (ctl.signal.aborted) return;
      const count=snapshot.streak.current_days;
      const stamp="settings."+owner+".streak-confetti";
      if (snapshot.streak.last_day===snapshot.today && streakMilestone(count)?.days===count &&
          await readCache<string>(stamp)!==snapshot.today && !ctl.signal.aborted) {
        cheer(snapshot.today);
        void writeCache(stamp,snapshot.today).catch(()=>{});
      }
    } catch {
      if (!ctl.signal.aborted) fail("Couldn’t refresh your streak. Check your connection and try again.");
    } finally { if (!ctl.signal.aborted) { wait(false); setRefreshing(false); } }
  },[owner]);
  useFocusEffect(useCallback(()=>{
    void load();
    return ()=>request.current?.abort();
  },[load]));

  const current=data?.streak.current_days ?? 0;
  const best=data?.streak.longest_days ?? 0;
  const tier=streakMilestone(current);
  const next=streakMilestones.find(m=>current < m.days);
  const color=tier?.color ?? t.textMuted;
  const heading={color:t.text,fontFamily:t.font.displayStrong,fontSize:21};
  const note={color:t.textMuted,fontFamily:t.font.medium,fontSize:13,lineHeight:20};
  const active=new Set(data?.activityDays);
  const end=data?.today?Date.parse(data.today+"T12:00:00Z"):0;
  const last=data?.streak.last_day?Date.parse(data.streak.last_day+"T12:00:00Z"):0;
  const calendar=Array.from({length:28},(_,i)=>{
    const time=end-(27-i)*86400000;
    const key=new Date(time).toISOString().slice(0,10);
    return {key,date:new Date(time),done:active.has(key)||(time<=last && time>last-current*86400000)};
  });
  const earned=streakMilestones.filter(m=>best>=m.days).length;
  const offset=Math.min(Math.max(earned-2,0),streakMilestones.length-3);
  const journey=expanded?streakMilestones:streakMilestones.slice(offset,offset+3);
  return <ToolPage title="Your streak" onRefresh={()=>void load(true)} refreshing={refreshing&&!!data}
    action={current>0 && <Pressable accessibilityRole="button" accessibilityLabel="Share outside KampusOne"
      onPress={()=>void shareContent({title:"My KampusOne streak",url:sharedLink("streak","today"),
        message:"I’ve checked in on KampusOne for "+current+" "+(current===1?"day":"days")+" in a row."})
        .catch(()=>toast("Couldn’t open sharing.","error"))}
      style={s.icon}><Ionicons name="share-outline" color={t.text} size={22}/></Pressable>}>
    {!!error && <View style={{marginBottom:16,gap:8}}>
      <Text accessibilityRole="alert" style={{...note,color:t.error}}>{error}</Text>
      <ToolButton secondary label="Retry streak" disabled={busy} onPress={()=>void load(true)}/>
    </View>}
    {!data && busy && <ScreenSkeleton variant="dashboard"/>}
    {data && <>
      <LinearGradient colors={[color+(isDark?"39":"24"),t.surface]} start={{x:.9,y:0}} end={{x:.1,y:.95}}
        style={{borderRadius:26,borderWidth:1,borderColor:color+"35",padding:21,gap:13,overflow:"hidden"}}>
        <View style={[s.row,{justifyContent:"space-between",gap:14}]}>
          <View style={{flex:1}}>
            <Text style={note}>{current===tier?.days?"Milestone reached":tier?.label ?? "Start with today"}</Text>
            <Text style={{...heading,fontSize:54,lineHeight:66}}>{current}
              <Text style={{...heading,fontSize:24}}> {current===1?"day":"days"}</Text>
            </Text>
            <Text style={{...note,color:t.text}}>Personal best · {best} {best===1?"day":"days"}</Text>
          </View>
          <View style={{padding:13,borderRadius:54,backgroundColor:color+"19"}}>
            <Ionicons name={tier?"flame":"flame-outline"} size={62} color={color}/>
          </View>
        </View>
        {next && <>
          <View accessibilityRole="progressbar" accessibilityLabel={"Next goal, "+next.days+" days"}
            accessibilityValue={{min:0,max:next.days,now:current}} style={{height:7,borderRadius:5,backgroundColor:t.border}}>
            <View style={{height:7,borderRadius:5,backgroundColor:color,width:(current/next.days*100+"%") as `${number}%`}}/>
          </View>
          <Text style={note}>{next.days-current} {next.days-current===1?"day":"days"} to {next.label} · {next.days} days</Text>
        </>}
        {current>0 && <Pressable accessibilityRole="button"
          onPress={()=>router.push({pathname:"/messages",params:{story:"streak",days:String(current)}})}
          style={({pressed})=>[s.row,{justifyContent:"center",minHeight:49,borderRadius:15,
            backgroundColor:t.text,opacity:pressed?.75:1,gap:9}]}>
          <Ionicons name="add-circle-outline" color={t.canvas} size={20}/>
          <Text style={{...note,fontFamily:t.font.semibold,color:t.canvas}}>Share to story</Text>
        </Pressable>}
        {celebrate===data.today && <Confetti color={color}/>}
      </LinearGradient>
      <View style={[s.row,{justifyContent:"space-between",marginTop:26,marginBottom:14}]}>
        <Text style={heading}>Last four weeks</Text>
        <Text style={note}>{calendar.filter(d=>d.done).length} of 28</Text>
      </View>
      <View style={{gap:7}}>
        {[0,1,2,3].map(week=><View key={week} style={[s.row,{gap:6}]}>
          {calendar.slice(week*7,week*7+7).map(({key,date,done})=><View key={key} accessible
            accessibilityLabel={date.toLocaleDateString("en-NG",{day:"numeric",month:"long",timeZone:"UTC"})+
              (done?", checked in":", no check-in")+(key===data.today?", today":"")}
            style={{flex:1,minHeight:46,gap:4,borderRadius:12,alignItems:"center",justifyContent:"center",
              borderWidth:1.5,borderColor:key===data.today?color:"transparent",backgroundColor:done?color+"21":t.surfaceMuted}}>
            <Text style={{...note,color:done?t.text:t.textMuted}}>{date.getUTCDate()}</Text>
            <View style={{width:6,height:6,borderRadius:3,backgroundColor:done?color:"transparent"}}/>
          </View>)}
        </View>)}
      </View>
      <Text style={{...note,marginTop:12}}>Open KampusOne each day to keep your streak. A new day starts at midnight WAT.</Text>
      <View style={[s.row,{justifyContent:"space-between",marginTop:17}]}>
        <Text style={heading}>Milestones</Text>
        <Pressable accessibilityRole="button" accessibilityState={{expanded}} onPress={()=>expand(!expanded)}
          style={{minHeight:44,justifyContent:"center"}}>
          <Text style={{...note,color:t.accentText}}>{expanded?"Show less":"View all"}</Text>
        </Pressable>
      </View>
      {journey.map(m=><View key={m.days} style={[s.row,{paddingVertical:13,gap:14,borderBottomWidth:1,borderColor:t.border}]}>
        <View style={[s.icon,{borderRadius:16,backgroundColor:m.color+"1B"}]}>
          <Ionicons name={m.days<=best?"flame":"flame-outline"} color={m.color} size={23}/>
        </View>
        <View style={{flex:1,gap:3}}>
          <Text style={{...heading,fontSize:16}}>{m.label}</Text>
          <Text style={note}>{m.days} {m.days===1?"day":"days"}</Text>
        </View>
        <Text style={note}>{m.days<=best?"Earned":m===next?"Up next":"Locked"}</Text>
      </View>)}
    </>}
  </ToolPage>;
}
const s=StyleSheet.create({row:{flexDirection:"row",alignItems:"center"},icon:{width:44,height:44,alignItems:"center",justifyContent:"center"}});
