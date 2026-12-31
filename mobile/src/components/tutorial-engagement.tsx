import {useCallback,useEffect,useRef,useState} from "react";
import {Pressable,Text,TextInput,View} from "react-native";
import {Ionicons} from "@expo/vector-icons";
import {randomUUID} from "expo-crypto";
import {api} from "@/src/lib/api";
import {useAppearance} from "@/src/lib/appearance";
import {shareItem} from "@/src/lib/share-content";
import {ProfileAvatar} from "./profile-avatar";
type Comment={id:string;body:string;display_name:string;profile_image_url:string|null;mine:boolean};
type Summary={views:number;likes:number;liked:boolean;saved:boolean;comment_count:number;comments:Comment[]};
export function useTutorialEngagement(resourceId:string|null){
 const [summary,setSummary]=useState<Summary|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const scope=useRef(0),lock=useRef(false),pendingView=useRef(false),seenView=useRef(false),lastRequest=useRef(0);
 const request=useCallback(async(path="",method="GET",body?:object)=>{
   if(!resourceId)return false;
   const generation=scope.current,seq=++lastRequest.current;
   try{
     const result=await api<Summary>("/v1/student/tutorial-engagement/"+resourceId+path,{method,cache:"no-store",...(body?{body:JSON.stringify(body)}:{})});
     if(scope.current===generation&&lastRequest.current===seq){setSummary(result);setError("");}
     return scope.current===generation;
   }catch(e){if(scope.current===generation&&lastRequest.current===seq)setError(e instanceof Error?e.message:"Could not load tutorial activity.");return false;}
 },[resourceId]);
 useEffect(()=>{scope.current++;setSummary(null);setError("");setBusy(false);lock.current=false;seenView.current=false;pendingView.current=false;void request();return()=>{scope.current++;};},[request]);
 const qualifiedView=useCallback(()=>{
   if(!resourceId||seenView.current||pendingView.current)return;
   const generation=scope.current;pendingView.current=true;
   void request("/view","PUT").then(ok=>{if(scope.current!==generation)return;pendingView.current=false;seenView.current=ok;});
 },[request,resourceId]);
 async function action(path:string,method:string,body?:object){
  if(lock.current)return false;
  const generation=scope.current;lock.current=true;setBusy(true);
  try{return await request(path,method,body);}finally{if(scope.current===generation){lock.current=false;setBusy(false);}}
 }
 async function bookmark(){
  if(!summary||!resourceId||lock.current)return;
  const generation=scope.current;lock.current=true;setBusy(true);
  try{
    await api("/v1/student/tutorial-resources/"+resourceId+"/save",{method:"PUT",body:JSON.stringify({saved:!summary.saved})});
    if(scope.current===generation)await request();
  }catch(e){if(scope.current===generation)setError(e instanceof Error?e.message:"Could not update bookmark.");}
  finally{if(scope.current===generation){lock.current=false;setBusy(false);}}
 }
 return {summary,error,busy,qualifiedView,action,bookmark,refresh:()=>request()};
}
export function TutorialEngagement({resourceId,title,engagement}:{resourceId:string;title:string;engagement:ReturnType<typeof useTutorialEngagement>}){
 const {theme}=useAppearance(),[expanded,setExpanded]=useState(false),[draft,setDraft]=useState(""),[shareError,setShareError]=useState("");
 const commentRequest=useRef({id:randomUUID(),body:""});
 const {summary,error,busy,action,bookmark,refresh}=engagement;
 const text={color:theme.text,fontFamily:theme.font.body},muted={...text,color:theme.textMuted,fontSize:13};
 const button=(label:string,icon:keyof typeof Ionicons.glyphMap,press:()=>void,disabled=false,selected=false)=>
  <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled,selected}} disabled={disabled} onPress={press} style={{minHeight:44,paddingHorizontal:14,flexDirection:"row",gap:7,alignItems:"center",backgroundColor:theme.surfaceTint,borderRadius:22,opacity:disabled?.65:1}}>
   <Ionicons name={icon} size={18} color={selected?theme.accentText:theme.text}/><Text style={text}>{label}</Text>
  </Pressable>;
 const share=async()=>{setShareError("");try{await shareItem("material",resourceId,title);}catch{setShareError("Could not share this tutorial.");}};
 async function comment(){
  const body=draft.trim();if(!body||busy)return;
  if(commentRequest.current.body!==body)commentRequest.current={id:randomUUID(),body};
  const ok=await action("/comments","POST",{requestId:commentRequest.current.id,body});
  if(ok){setDraft(current=>current.trim()===body?"":current);commentRequest.current={id:randomUUID(),body:""};}
 }
 const row=(c:Comment)=> <View key={c.id} style={{flexDirection:"row",gap:10,paddingVertical:7}}>
   <ProfileAvatar name={c.display_name||"Student"} imageUrl={c.profile_image_url} size={31}/>
   <View style={{flex:1,gap:4}}><Text style={{...text,fontFamily:theme.font.semibold}}>{c.display_name||"Student"}</Text><Text style={{...text,lineHeight:20}}>{c.body}</Text></View>
   {expanded&&c.mine?<Pressable accessibilityRole="button" accessibilityLabel="Delete your comment" disabled={busy} onPress={()=>void action("/comments/"+c.id,"DELETE")}><Ionicons name="trash-outline" size={18} color={theme.textMuted}/></Pressable>:null}
 </View>;
 return <View style={{gap:11}}>
   {summary?<Text style={muted}>{summary.views.toLocaleString()} {summary.views===1?"view":"views"} · {summary.likes.toLocaleString()} {summary.likes===1?"like":"likes"}</Text>:null}
   <View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>
     {summary?button(summary.liked?"Liked":"Like",summary.liked?"thumbs-up":"thumbs-up-outline",()=>void action("/like","PUT",{liked:!summary.liked}),busy,summary.liked):null}
     {button("Share","share-outline",()=>void share())}
     {summary?button(summary.saved?"Bookmarked":"Bookmark",summary.saved?"bookmark":"bookmark-outline",()=>void bookmark(),busy,summary.saved):null}
   </View>
   {shareError?<Text accessibilityRole="alert" style={muted}>{shareError}</Text>:null}
   {!!error&&<View style={{gap:5}}><Text accessibilityRole="alert" style={muted}>{error}</Text>{button("Retry activity","refresh-outline",()=>void refresh(),busy)}</View>}
   {summary?<View style={{padding:14,gap:10,borderRadius:16,backgroundColor:theme.surfaceTint}}>
      <Pressable accessibilityRole="button" accessibilityLabel={expanded?"Hide comments":"Show comments"} onPress={()=>setExpanded(v=>!v)} style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
        <Text style={{...text,fontFamily:theme.font.displayStrong,fontSize:16}}>Comments {summary.comment_count}</Text><Ionicons name={expanded?"chevron-up":"chevron-down"} size={17} color={theme.textMuted}/>
      </Pressable>
      {(expanded?summary.comments:summary.comments.slice(0,1)).map(row)}
      {!summary.comments.length?<Text style={muted}>Start the discussion.</Text>:null}
      {expanded?<View style={{gap:8}}>
        {summary.comment_count>summary.comments.length?<Text style={muted}>Showing the latest {summary.comments.length} comments.</Text>:null}
        <TextInput accessibilityLabel="Write a comment" multiline maxLength={500} value={draft} onChangeText={setDraft} placeholder="Add a comment" placeholderTextColor={theme.textMuted} style={{...text,minHeight:52,padding:10,borderColor:theme.border,borderWidth:1,borderRadius:10}}/>
        {button("Post comment","send-outline",()=>void comment(),busy||!draft.trim())}
      </View>:null}
   </View>:null}
 </View>;
}
