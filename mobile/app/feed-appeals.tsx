import {Ionicons} from "@expo/vector-icons";
import {router,useFocusEffect,useLocalSearchParams} from "expo-router";
import {useCallback,useState} from "react";
import {KeyboardAvoidingView,Platform,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from "react-native";
import {SafeAreaView} from "react-native-safe-area-context";
import {useAuth} from "@/src/auth/auth-context";
import {FeedSkeleton} from "@/src/components/skeleton";
import {api,ApiError} from "@/src/lib/api";
import {useThemeStyles,type Theme} from "@/src/lib/appearance";
import {validPostId} from "@/src/lib/feed-posts";

type Decision={
  post_id:string;revision:number;updated_at:string;excerpt:string;
  state:"REMOVED"|"APPEALED"|"UPHELD"|"RESTORED";reason:string;
  response:string|null;appeal:string|null;
};
const labels={REMOVED:"Post removed",APPEALED:"Review requested",UPHELD:"Removal upheld",RESTORED:"Post restored"};
function DecisionCard({item,onSaved}:{item:Decision;onSaved:(next:Decision)=>void}) {
  const {theme,styles:s}=useThemeStyles(styles);
  const [text,setText]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function send(){
    if (busy || text.trim().length<5) return;
    setBusy(true);setError("");
    try{
      const {revision}=await api<{revision:number}>("/v1/student/feed/control/appeals/"+item.post_id,{
        method:"POST",body:JSON.stringify({reason:text.trim(),version:item.revision}),timeoutMs:15000
      });
      onSaved({...item,state:"APPEALED",revision,appeal:text.trim()});
    }catch(e){setError(e instanceof ApiError?e.message:"We couldn’t send your appeal. Your draft is still here.");}
    finally{setBusy(false);}
  }
  return <View style={s.card}>
    <View style={s.row}>
      <Ionicons name={item.state==="RESTORED"?"checkmark-circle-outline":item.state==="APPEALED"?"time-outline":"shield-outline"} size={21} color={theme.accentText}/>
      <Text style={s.heading}>{labels[item.state]}</Text>
      <Text style={s.muted}>{new Date(item.updated_at).toLocaleDateString("en-NG",{day:"numeric",month:"short"})}</Text>
    </View>
    <View style={s.progress}>
      {["Decision","Review","Outcome"].map((name,index)=>{
        const active=index===0||index===1&&item.state!=="REMOVED"||index===2&&["RESTORED","UPHELD"].includes(item.state);
        return <View key={name} style={{flex:1,gap:6}}>
          <View style={{height:4,borderRadius:3,backgroundColor:active?theme.accentText:theme.border}}/>
          <Text style={[s.muted,active&&{color:theme.accentText}]}>{name}</Text>
        </View>;
      })}
    </View>
    <Text selectable style={s.excerpt} numberOfLines={4}>{item.excerpt || "Media post"}</Text>
    <Text style={s.label}>Why this post was removed</Text>
    <Text style={s.body}>{item.reason}</Text>
    {item.appeal && <><Text style={s.label}>Your appeal</Text><Text style={s.body}>{item.appeal}</Text></>}
    {item.response && <><Text style={s.label}>Reviewer’s response</Text><Text style={s.body}>{item.response}</Text></>}
    {item.state==="APPEALED" && <Text accessibilityLiveRegion="polite" style={s.muted}>A member of our team will review your post. We’ll notify you of the decision.</Text>}
    {item.state==="RESTORED" && <Pressable accessibilityRole="button" onPress={()=>router.push({pathname:"/post",params:{id:item.post_id}})} style={s.action}><Text style={s.button}>View post</Text></Pressable>}
    {item.state==="REMOVED" && <>
      <Text style={s.heading}>Tell us what we missed</Text>
      <Text style={s.body}>Explain the context and which part of the decision you’d like us to review.</Text>
      <TextInput multiline textAlignVertical="top" style={s.input} maxLength={600} value={text} onChangeText={setText}
        selectionColor="#70ADFF" placeholder="Add context for the reviewer…" accessibilityLabel="Reason for appeal" placeholderTextColor={theme.textMuted} editable={!busy}/>
      <Text style={s.muted}>{text.length} / 600  ·  You can appeal once</Text>
      {!!error && <Text accessibilityRole="alert" style={s.body}>{error}</Text>}
      <Pressable accessibilityRole="button" onPress={()=>void send()} disabled={busy||text.trim().length<5} style={[s.action,(busy||text.trim().length<5)&&{opacity:0.5}]}>
        <Text style={s.button}>{busy?"Sending…":"Submit appeal"}</Text>
      </Pressable>
    </>}
  </View>;
}
function Decisions({id}:{id?:string|undefined}) {
  const {theme,styles:s}=useThemeStyles(styles);
  const [rows,setRows]=useState<Decision[]|null>(null);
  const [error,setError]=useState("");
  const [retry,reload]=useState(0);
  useFocusEffect(useCallback(()=>{
    const controller=new AbortController();setError("");
    void api<{decisions:Decision[]}>("/v1/student/feed/control/appeals"+(validPostId(id)?"?id="+id:""),{timeoutMs:15000,cache:"no-store",signal:controller.signal})
      .then(r=>{if (!controller.signal.aborted) setRows(r.decisions);})
      .catch(e=>{if (!controller.signal.aborted) setError(e instanceof ApiError?e.message:"Couldn’t reach KampusOne.");});
    return ()=>controller.abort();
  },[id,retry]));
  return <SafeAreaView style={s.screen}>
    <KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==="ios"?"padding":undefined}>
      <View style={[s.row,{paddingHorizontal:12}]}>
        <Pressable accessibilityLabel="Go back" accessibilityRole="button" onPress={()=>router.canGoBack()?router.back():router.replace("/(tabs)/feed")} style={{padding:12}}>
          <Ionicons name="arrow-back" size={23} color={theme.text}/>
        </Pressable><Text accessibilityRole="header" style={s.heading}>Post reviews</Text>
      </View>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        {!!error && <Pressable accessibilityRole="button" onPress={()=>reload(v=>v+1)}><Text style={s.body}>{error} Tap to retry.</Text></Pressable>}
        {!rows&&!error&&<FeedSkeleton count={1}/>}
        {rows?.length===0&&<View style={s.card}><Text style={s.heading}>No decisions to review</Text><Text style={s.body}>Decisions about your posts and any appeals will appear here.</Text></View>}
        {rows?.map(item=><DecisionCard key={item.post_id} item={item} onSaved={next=>setRows(list=>list?.map(r=>r.post_id===next.post_id?next:r)??null)}/>)}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
export default function FeedAppeals() {
  const {user}=useAuth();
  const {id}=useLocalSearchParams<{id?:string}>();
  return <Decisions key={user?.id??"guest"} id={id}/>;
}
const styles=(t:Theme)=>StyleSheet.create({
  screen:{flex:1,backgroundColor:t.canvas},
  content:{width:"100%",maxWidth:570,alignSelf:"center",padding:16,gap:16,paddingBottom:48},
  progress:{flexDirection:"row",gap:6,marginVertical:8},
  card:{gap:13,padding:21,borderRadius:24,backgroundColor:t.surface,borderWidth:StyleSheet.hairlineWidth,borderColor:t.border},
  row:{flexDirection:"row",alignItems:"center",gap:9},
  heading:{color:t.text,fontFamily:t.font.displayStrong,fontSize:21,flexShrink:1},
  body:{color:t.text,fontFamily:t.font.body,fontSize:15,lineHeight:22},
  label:{color:t.text,fontFamily:t.font.semibold,fontSize:16,marginTop:5},
  muted:{color:t.textMuted,fontFamily:t.font.body,fontSize:12,lineHeight:18},
  excerpt:{color:t.textMuted,fontFamily:t.font.body,fontSize:14,lineHeight:20,padding:14,backgroundColor:t.surfaceTint,borderRadius:14},
  input:{backgroundColor:t.surfaceSoft,color:t.text,fontFamily:t.font.body,fontSize:15,padding:12,minHeight:108,maxHeight:200,borderRadius:14},
  action:{backgroundColor:t.deepBrand,minHeight:48,borderRadius:17,alignItems:"center",justifyContent:"center"},
  button:{color:"#FFF",fontFamily:t.font.semibold,fontSize:15}
});
