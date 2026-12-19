import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { getMembers, type Member } from "@/src/lib/group-thread";
import { groupBase } from "@/src/lib/group-study";
import { Action, Field, row, useCampus } from "./campus-ui";
import type { CircleGroup } from "./circle-content";
import { ProfileAvatar } from "./profile-avatar";
import { SkeletonBlock } from "./skeleton";

export type OwnerChange = {action:"delete"; name:string} | {action:"transfer"; member:string};

export function GroupOwnerTools({ group, all, manage, busy }: {
  group: CircleGroup; all: () => void; manage: ((d:OwnerChange) => void) | undefined; busy: boolean;
}) {
  const { t, label, sub, line, clay } = useCampus();
  const [mode, choose] = useState<"transfer"|"delete">();
  const [selected, confirm] = useState<Member>();
  const [query, change] = useState("");
  const [list, set] = useState<Member[]>();
  const [failed, error] = useState(false);
  const base = groupBase(group.id,group.legacy);
  const search = mode==="transfer" ? query.trim().replace(/^@/,"") : "";
  useEffect(()=>{
    let live = true;
    set(undefined); error(false);
    const timer=setTimeout(()=>void getMembers(base,search).then(result=>{
      if (live) set(result.members);
    }).catch(()=>{if(live)error(true);}),search?200:0);
    return ()=>{live=false; clearTimeout(timer);};
  },[base,search]);
  const noun = group.kind==="info" ? "community" : "group";
  const reset=()=>{ choose(undefined); change(""); confirm(undefined); };
  const candidates=list?.filter(m=>m.user_id!==group.owner).slice(0,5);
  return <View style={{backgroundColor:t.surface,borderRadius:20,padding:16,gap:12}}>
    <Pressable onPress={all} disabled={busy} accessibilityRole="button" style={{...row,minHeight:38}}>
      <Text style={{...label,flex:1}}>Members · {group.members}</Text>
      <Text style={{...sub,color:clay}}>See all</Text><Ionicons name="chevron-forward" size={16} color={clay}/>
    </Pressable>
    {!mode && (list ? <Pressable onPress={all} accessibilityRole="button" accessibilityLabel="View members" style={{...row,gap:0,paddingLeft:8}}>
      {list.slice(0,5).map(m=><View key={m.user_id} style={{marginLeft:-8,borderWidth:2,borderColor:t.surface,borderRadius:24}}>
        <ProfileAvatar name={m.display_name} imageUrl={m.avatar_url} size={36}/>
      </View>)}
      {group.members>5 && <Text style={{...sub,marginLeft:8}}>+{group.members-5}</Text>}
    </Pressable> : failed ? <Text style={sub}>Open the member list to try again.</Text> : <SkeletonBlock width="75%" height={36} />)}
    {manage && <View style={{borderTopWidth:1,borderTopColor:line,paddingTop:8,gap:6}}>
      {mode==="transfer" ? selected ? <>
        <Text style={label}>Transfer ownership to {selected.display_name}?</Text>
        <Text style={sub}>@{selected.username} will manage this {noun}. You’ll stay as a member and lose owner permissions.{group.private?" The old invite link will expire.":""}</Text>
        <Action text="Confirm transfer" disabled={busy} onPress={()=>manage({action:"transfer",member:selected.user_id})}/>
      </> : <>
        <Field title="Choose a new owner" placeholder="Name or @username" value={query} onChangeText={change} maxLength={80}/>
        {failed ? <Text style={sub}>Unable to load members. Try another search.</Text> : !candidates ? <SkeletonBlock width="70%" height={40} /> :
        candidates.length ? candidates.map(m=><Pressable key={m.user_id} style={{...row,minHeight:48}} disabled={busy} onPress={()=>confirm(m)} accessibilityRole="button">
          <ProfileAvatar name={m.display_name} imageUrl={m.avatar_url} size={34}/>
          <View style={{flex:1}}><Text style={label}>{m.display_name}</Text><Text style={sub}>@{m.username}</Text></View>
          <Ionicons name="chevron-forward" color={clay} size={18}/>
        </Pressable>) : <Text style={sub}>No other members match.</Text>}
      </> : mode==="delete" ? <>
        <Text style={label}>Delete for everyone?</Text>
        <Text style={sub}>This removes the {noun} and its messages for all members. This cannot be undone.</Text>
        <Field title={"Type “"+group.name+"” to confirm"} value={query} onChangeText={change} autoCorrect={false} maxLength={100}/>
        <Action text={"Delete "+noun} disabled={busy||query!==group.name} onPress={()=>manage({action:"delete",name:query})}/>
      </> : <>
        <Pressable accessibilityRole="button" style={{...row,minHeight:44}} disabled={busy} onPress={()=>choose("transfer")}>
          <Ionicons name="swap-horizontal" color={clay} size={20}/><Text style={label}>Transfer ownership</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={{...row,minHeight:44}} disabled={busy} onPress={()=>choose("delete")}>
          <Ionicons name="trash-outline" color={t.error} size={19}/><Text style={{...label,color:t.error}}>Delete {noun}</Text>
        </Pressable>
      </>}
      {mode && <Action text="Cancel" variant="link" disabled={busy} onPress={reset}/>}
    </View>}
  </View>;
}
