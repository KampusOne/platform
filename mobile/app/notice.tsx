import {useEffect,useState} from "react";
import {Image,Text,View} from "react-native";
import {router,useLocalSearchParams,type Href} from "expo-router";
import {Ionicons} from "@expo/vector-icons";
import {ToolPage,ToolButton} from "@/src/components/toolkit";
import {ScreenSkeleton} from "@/src/components/skeleton";
import {useAppearance} from "@/src/lib/appearance";
import {useAuth} from "@/src/auth/auth-context";
import {api} from "@/src/lib/api";
import {notificationPath} from "@/src/lib/notification-routing";

const kinds={announcement:"Announcement",reminder:"Reminder",promotion:"Offer",support:"Support",urgent:"Urgent update"};
type Notice={id:string;title:string;body:string;created_at:string;read_at:string|null;template:keyof typeof kinds;
  button:string|null;target:string|null;imageUrl:string|null};

export default function NoticePage(){
  const {id}=useLocalSearchParams<{id:string}>();
  const {user}=useAuth();
  return <OwnedNotice key={user?.id+"."+id} id={id}/>;
}
function OwnedNotice({id}:{id:string}){
  const {theme:t}=useAppearance();
  const [notice,show]=useState<Notice>(),[failed,fail]=useState(false),[attempt,reload]=useState(0);
  const [ratio,resize]=useState(1.78);
  useEffect(()=>{
    const ctrl=new AbortController();
    fail(false);
    if(!/^[\da-f-]{36}$/i.test(id)){fail(true);return;}
    const path="/v1/notifications/inbox/"+id;
    void api<{notification:Notice}>(path,{signal:ctrl.signal,cache:"no-store"}).then(({notification:n})=>{
      if(ctrl.signal.aborted)return;
      if(!n||n.id!==id){fail(true);return;}
      show(n);
      if(!n.read_at)void api(path+"/read",{method:"PATCH",signal:ctrl.signal}).catch(()=>undefined);
    }).catch(()=>{if(!ctrl.signal.aborted)fail(true);});
    return ()=>ctrl.abort();
  },[id,attempt]);
  const link=notificationPath(notice?.target);
  return <ToolPage title="KampusOne" onBack={()=>router.canGoBack()?router.back():router.replace("/notifications")}>
    {notice?<View style={{gap:18,paddingVertical:12}}>
      <View style={{flexDirection:"row",alignItems:"center",gap:9}}>
        <Ionicons name={notice.template==="urgent"?"alert-circle":"notifications-outline"} size={20} color={t.accentText}/>
        <Text style={{color:t.accentText,fontFamily:t.font.semibold}}>{kinds[notice.template]||"Update"}</Text>
        <Text style={{color:t.textMuted,fontFamily:t.font.body}}>{new Date(notice.created_at).toLocaleDateString("en-NG",{month:"short",day:"numeric",year:"numeric"})}</Text>
      </View>
      <Text selectable style={{color:t.text,fontFamily:t.font.semibold,fontSize:27,lineHeight:34}}>{notice.title}</Text>
      {notice.imageUrl?.startsWith("https://")&&<Image source={{uri:notice.imageUrl}} resizeMode="contain"
        onLoad={({nativeEvent:{source:s}})=>{if(s.width&&s.height)resize(s.width/s.height)}}
        style={{width:"100%",aspectRatio:ratio,borderRadius:18,backgroundColor:t.surfaceMuted}}/>}
      <Text selectable style={{fontFamily:t.font.body,color:t.text,fontSize:17,lineHeight:27}}>{notice.body}</Text>
      {link&&!link.startsWith("/notice")&&<ToolButton label={notice.button||"Open"} onPress={()=>router.push(link as Href)}/>}
    </View>:failed?<View style={{gap:18}}>
      <Text style={{color:t.text}}>This notice is unavailable. Check your connection and try again.</Text>
      <ToolButton label="Try again" onPress={()=>reload(n=>n+1)}/>
    </View>:<ScreenSkeleton/>}
  </ToolPage>;
}
