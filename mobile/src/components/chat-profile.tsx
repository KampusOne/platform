import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { KeyboardModal as Modal,KeyboardScrollView as ScrollView } from "./keyboard-viewport";
import { ProfileActions } from "./profile-actions";
import { useNickname } from "@/src/lib/chat-nicknames";
import { useAuth } from "@/src/auth/auth-context";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, ApiError } from "@/src/lib/api";
import { getDeviceCacheRevision } from "@/src/lib/device-cache";
import { useAppearance } from "@/src/lib/appearance";
import { ProfileAvatar } from "./profile-avatar";
import { useReducedMotionPreference } from "./visual-system";
import { SkeletonBlock } from "./skeleton";

type Bio = {
  user_id: string; display_name: string; profile_image_url?: string | null; username?: string | null;
  biography?: string | null; department_name?: string | null; university_name?: string | null;
  current_level?: number | null;can_block?:boolean;post_notifications_enabled?:boolean;
};
export function ChatProfile({id, name, imageUrl, close,resume,roommate,depart}: {
  resume?:boolean;depart?:(()=>void)|undefined;
  roommate?:{age:number|string;hobbies:string;dislikes:string;area:string};
  id:string; name:string; imageUrl?:string|null|undefined; close:()=>void;
}) {
  const { theme } = useAppearance();
  const {user}=useAuth();
  const nickname=useNickname(id);
  const [draft,edit]=useState<string>(),[notice,tell]=useState(""),[busy,wait]=useState(false);
  const [attempt,reload]=useState(0);
  const startEdit=()=>{edit(nickname.name);tell("");};
  const dismiss=()=>{if(busy)return;if(draft!=null){edit(undefined);tell("");}else close();};
  async function save(){
    if(busy||draft===undefined)return;
    wait(true);
    try{await nickname.save(draft);edit(undefined);tell(draft.trim()?"Nickname saved":"Nickname removed");}
    catch(e){tell(e instanceof Error?e.message:"Couldn’t save that nickname.");}
    finally{wait(false);}
  }
  async function message(){
    if(busy)return;
    if(resume){close();return;}
    wait(true);
    const revision=getDeviceCacheRevision();
    try{
      const result=await api<{thread:{id:string}}>("/v1/messages/threads",{method:"POST",body:JSON.stringify({userId:id})});
      if(revision!==getDeviceCacheRevision())return;
      if(!result.thread?.id)throw Error("Couldn’t open this chat.");
      close();depart?.();
      router.push({pathname:"/conversation",params:{id:result.thread.id}});
    }catch(e){tell(e instanceof Error?e.message:"Couldn’t open this chat.");}
    finally{wait(false);}
  }
  const safe = useSafeAreaInsets();
  const reduced = useReducedMotionPreference();
  const [bio, setBio] = useState<Bio>();
  const [error, report] = useState("");
  useEffect(() => {
    let active = true;
    setBio(undefined);
    report("");
    const scope = getDeviceCacheRevision();
    void api<{profile: Bio}>("/v1/people/" + encodeURIComponent(id), {cache:"no-store",timeoutMs:6500})
      .then(result => {
        if (active && scope === getDeviceCacheRevision()) {
          if (result.profile?.user_id === id) setBio(result.profile);
          else report("Profile unavailable.");
        }
      }).catch(err => {
        if (active && scope === getDeviceCacheRevision()) report(
          err instanceof ApiError && [401,403,404].includes(err.status)
            ? "Profile unavailable." : "Couldn’t load this profile. Please try again.");
      });
    return () => { active = false; };
  }, [id,attempt]);
  const course = [bio?.department_name, bio?.current_level ? bio.current_level + " level" : ""].filter(Boolean).join(" · ");
  return (
    <Modal transparent animationType={reduced ? "none" : "fade"} onRequestClose={dismiss} statusBarTranslucent>
      <View style={{flex:1, backgroundColor:"#140B074F", justifyContent:"flex-end"}}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close profile" onPress={dismiss} style={{flex:1}} />
        <View accessibilityViewIsModal style={{backgroundColor:theme.surface, width:"100%", maxWidth:550, maxHeight:"92%",
          alignSelf:"center", borderTopLeftRadius:30, borderTopRightRadius:30, overflow:"hidden"}}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{paddingBottom:Math.max(24,safe.bottom+12)}}>
            <LinearGradient colors={[theme.surfaceTint, theme.surface]} start={{x:0,y:0}} end={{x:.75,y:1}}
              style={{paddingHorizontal:22, paddingTop:18}}>
              <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}>
                <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={dismiss}
                  style={{width:44,height:44,borderRadius:22,alignItems:"center",justifyContent:"center",backgroundColor:theme.surface}}>
                  <Ionicons name="chevron-back" color={theme.text} size={22}/>
                </Pressable>
                {draft!=null?<Text style={{color:theme.text,fontFamily:theme.font.semibold,fontSize:16}}>Nickname</Text>:null}
                {draft!=null ? <Pressable accessibilityRole="button" disabled={busy} onPress={()=>void save()} style={{padding:10}}>
                  <Text style={{color:theme.accentText,fontFamily:theme.font.bold}}>{busy?"Saving…":"Done"}</Text>
                </Pressable> : user?.id!==id && <ProfileActions userId={id} name={bio?.display_name||name}
                  onNickname={nickname.available?startEdit:undefined} canBlock={bio?.can_block!==false}
                  notifications={!!bio?.post_notifications_enabled} onChanged={()=>reload(v=>v+1)}/>}
              </View>
              <View style={{alignItems:"center",gap:5,paddingBottom:10}}>
                <View style={{padding:4,borderRadius:48,backgroundColor:theme.surface}}>
                  <ProfileAvatar size={80} imageUrl={bio ? bio.profile_image_url : imageUrl} name={bio?.display_name||name}/>
                </View>
                <Text numberOfLines={1} style={{fontFamily:theme.font.displayStrong,fontSize:23,color:theme.text}}>
                  {nickname.name||name||bio?.display_name}
                </Text>
                {!!(nickname.name||bio?.username)&&<Text numberOfLines={1} style={{fontFamily:theme.font.medium,fontSize:14,color:theme.accentText}}>
                  {[nickname.name?bio?.display_name||name:"",bio?.username?"@"+bio.username:""].filter(Boolean).join("  ·  ")}
                </Text>}
              </View>
            </LinearGradient>
            <View style={{paddingHorizontal:22,paddingTop:8,gap:12}}>
              {!!notice&&<Text accessibilityLiveRegion="polite" style={{fontFamily:theme.font.medium,color:theme.accentText}}>{notice}</Text>}
              {draft!=null ? <>
                <Text style={{color:theme.textMuted,fontFamily:theme.font.body,fontSize:14,lineHeight:20}}>Only you can see this name on this device. Clear it to use their profile name again.</Text>
                <View style={{flexDirection:"row",alignItems:"center",gap:9,paddingHorizontal:14,borderRadius:18,borderWidth:1,borderColor:theme.brand}}>
                  <Ionicons name="pencil-outline" color={theme.accentText} size={18}/>
                  <TextInput autoFocus value={draft} editable={!busy} onChangeText={v=>{edit(v);tell("");}} onSubmitEditing={()=>void save()}
                    maxLength={40} accessibilityLabel="Private nickname" placeholder="Nickname" placeholderTextColor={theme.textMuted}
                    returnKeyType="done" style={{flex:1,minHeight:52,fontSize:16,fontFamily:theme.font.body,color:theme.text}}/>
                  <Pressable accessibilityRole="button" accessibilityLabel="Clear nickname" hitSlop={10} onPress={()=>edit("")}>
                    <Ionicons name="close-circle" size={20} color={theme.textMuted}/>
                  </Pressable>
                </View>
              </> : <>
              {roommate&&<View style={{gap:7,padding:15,borderRadius:18,backgroundColor:theme.surfaceMuted}}>
                <Text style={{color:theme.text,fontFamily:theme.font.semibold}}>Padi · {roommate.area} · {roommate.age}</Text>
                <Text style={{color:theme.text,fontFamily:theme.font.body}}>Enjoys  {roommate.hobbies}</Text>
                <Text style={{color:theme.text,fontFamily:theme.font.body}}>Prefers to avoid  {roommate.dislikes}</Text>
              </View>}
              {!bio && !error && <><SkeletonBlock width="85%" height={13}/><SkeletonBlock width="50%" height={12}/></>}
              {!!bio?.biography && <Text numberOfLines={4} style={{fontFamily:theme.font.body,fontSize:15,lineHeight:21,color:theme.text}}>{bio.biography}</Text>}
              {!!(bio?.university_name || course) && <View style={{flexDirection:"row",gap:8,alignItems:"center"}}>
                <Ionicons name="school-outline" size={19} color={theme.textMuted}/>
                <Text style={{fontFamily:theme.font.body,fontSize:13,lineHeight:19,color:theme.textMuted,flex:1}}>
                  {[bio?.university_name,course].filter(Boolean).join("\n")}
                </Text>
              </View>}
              {!!error && <Text accessibilityRole="alert" style={{color:theme.textMuted,fontFamily:theme.font.body}}>{error}</Text>}
              {nickname.available&&<Pressable accessibilityRole="button" onPress={startEdit}
                style={{minHeight:48,flexDirection:"row",alignItems:"center",gap:10}}>
                <Ionicons name="pencil-outline" color={theme.text} size={19}/>
                <Text style={{fontFamily:theme.font.medium,color:theme.text,flex:1}}>Nickname</Text>
                <Text numberOfLines={1} style={{flexShrink:1,color:theme.textMuted,fontFamily:theme.font.body}}>{nickname.name||"Set nickname"}</Text>
                <Ionicons name="chevron-forward" color={theme.textMuted} size={16}/>
              </Pressable>}
              {user?.id!==id && (resume||!!bio) && <Pressable accessibilityRole="button" disabled={busy} onPress={()=>void message()}
                style={{minHeight:48,alignItems:"center",justifyContent:"center",flexDirection:"row",gap:8,borderRadius:24,backgroundColor:theme.surfaceTint}}>
                <Ionicons name="chatbubble-ellipses-outline" size={18} color={theme.accentText}/>
                <Text style={{fontFamily:theme.font.semibold,color:theme.accentText}}>{resume?"Back to messages":busy?"Opening…":"Message"}</Text>
              </Pressable>}
              {bio && <Pressable accessibilityRole="button" onPress={() => {
                close();depart?.();
                router.push({pathname:"/student-profile",params:{id}});
              }} style={({pressed})=>({marginTop:8,minHeight:48,borderRadius:24,backgroundColor:theme.deepBrand,
                flexDirection:"row",gap:8,justifyContent:"center",alignItems:"center",opacity: pressed ? .76 : 1})}>
                <Text style={{fontFamily:theme.font.semibold,color:"#fff",fontSize:15}}>View public profile</Text>
                <Ionicons name="arrow-forward" size={17} color="#fff"/>
              </Pressable>}
              </>}
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
