import { useEffect, useState } from "react";
import { FlatList, Modal, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/src/auth/auth-context";
import { api } from "@/src/lib/api";
import { useCampus, row } from "./campus-ui";
import { ProfileAvatar } from "./profile-avatar";
import { SkeletonBlock } from "./skeleton";
import { useReducedMotionPreference } from "./visual-system";

type Person = { user_id:string; display_name:string; avatar_url?:string | null; emoji:string };
export function ReactionPeople({ path, close }: { path: string; close: () => void }) {
  const { user } = useAuth();
  const { t, label, sub, clay, line, pale } = useCampus();
  const { bottom } = useSafeAreaInsets();
  const reduced = useReducedMotionPreference();
  const [people, set] = useState<Person[]>([]);
  const [after, page] = useState("");
  const [more, next] = useState(false);
  const [filter, select] = useState("");
  const [retry, restart] = useState(0);
  const [state, update] = useState<"loading"|"ready"|"error">("loading");
  useEffect(() => {
    let current = true;
    update("loading");
    void api<{ people:Person[] }>(path + (after ? "?after="+encodeURIComponent(after) : ""), {cache:"no-store"})
      .then(data => {
        if (!current) return;
        if (!Array.isArray(data.people)) throw Error();
        set(prev => after ? [...prev, ...data.people] : data.people);
        next(data.people.length === 60);
        update("ready");
      }).catch(()=>{if(current) update("error");});
    return ()=>{current=false;};
  }, [path, after, retry]);
  const icons = [...new Set(people.map(p=>p.emoji))];
  return <Modal visible transparent animationType={reduced?"none":"slide"} onRequestClose={close}>
    <View style={{flex:1, justifyContent:"flex-end",backgroundColor:"#10090150"}}>
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss reactions" style={{flex:1}} onPress={close}/>
      <View style={{maxHeight:"74%", backgroundColor:t.surface,paddingHorizontal:18,paddingBottom:bottom+14,paddingTop:10,borderTopLeftRadius:26,borderTopRightRadius:26}}>
        <View style={{width:39,height:4,backgroundColor:line,borderRadius:3,alignSelf:"center"}}/>
        <View style={{...row,minHeight:50}}>
          <Text style={{...label,fontSize:18,flex:1}}>Reactions</Text>
          <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close reactions"><Ionicons name="close" color={t.text} size={22}/></Pressable>
        </View>
        {icons.length>1 && <View style={{...row,flexWrap:"wrap",gap:4,marginBottom:10}}>
          {["", ...icons].map(icon=><Pressable key={icon||"all"} onPress={()=>select(icon)} accessibilityRole="button" accessibilityState={{selected:filter===icon}}
            style={{paddingHorizontal:10,paddingVertical:7,borderRadius:16,backgroundColor:filter===icon?pale:t.surface}}>
            <Text style={{...label,color:clay}}>{icon||"All"}</Text>
          </Pressable>)}
        </View>}
        <FlatList data={people.filter(p=>!filter||p.emoji===filter)} keyExtractor={p=>p.user_id}
          renderItem={({item:p})=><View style={{...row,gap:12,minHeight:58,borderTopWidth:.5,borderTopColor:line}}>
            <ProfileAvatar name={p.display_name} imageUrl={p.avatar_url} size={36}/>
            <Text style={{...label,flex:1}} numberOfLines={1}>{p.user_id===user?.id?"You":p.display_name}</Text>
            <Text style={{fontSize:21}}>{p.emoji}</Text>
          </View>}
          ListFooterComponent={state==="loading"?<View style={{paddingVertical:10,gap:12}}><SkeletonBlock height={34} width="75%"/><SkeletonBlock height={34} width="60%"/></View>:
            state==="error"||more ? <Pressable accessibilityRole="button" onPress={()=>state==="error"?restart(n=>n+1):page(people[people.length-1]!.user_id)} style={{paddingVertical:14}}>
            <Text style={{...label,color:clay}}>{state==="error"?"Couldn’t load reactions. Try again":"Show more"}</Text></Pressable> : !people.length?<Text style={sub}>No reactions yet</Text>:null}/>
      </View>
    </View>
  </Modal>;
}
