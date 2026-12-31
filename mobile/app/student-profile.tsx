import { usePostBookmark } from "@/src/components/post-bookmark";
import { ProfileRail, useProfileRail } from "@/src/components/profile-rail";
import { PublicProfileHeader, PublicProfileSkeleton } from "@/src/components/public-profile";
import { ProfileActions } from "@/src/components/profile-actions";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { ApiError, api, clearApiCache } from "@/src/lib/api";
import { validPostId, sharePostLink, postUrl, type FeedPostData } from "@/src/lib/feed-posts";
import { mergeById, safeCount, type SocialFeedPost } from "@/src/lib/feed-social";
import { VerifiedBadge } from "@/src/components/verified-badge";
import { FeedPost } from "@/src/components/feed-post";
import { FeedSkeleton } from "@/src/components/skeleton";
import { useToast } from "@/src/components/toast";
import { shareItem } from "@/src/lib/share-content";

type Person={can_block?:boolean;post_notifications_enabled?:boolean;cgpa?:number|string|null;user_id:string;display_name:string;username:string|null;biography:string|null;profile_image_url:string|null;cover_image_url:string|null;university_name:string|null;department_name:string|null;current_level:number|null;verified:boolean;badge_kind?:string|null;can_view_reposts?:boolean;follower_count:number;following_count:number;post_count:number;followed:boolean;has_events:boolean};
type PersonResponse={profile:Person;roles:{id:string;agent_type:"VENDOR"|"TUTOR"|"RIDER"}[];isOwner:boolean};
type Page={posts:SocialFeedPost[];nextCursor?:string|null};
function safeProfilePage(value: unknown): SocialFeedPost[] {
  if (!value || typeof value !== "object") return [];
  const posts = (value as Record<string, unknown>).posts;
  return Array.isArray(posts)
    ? posts.filter((post): post is SocialFeedPost =>
        Boolean(post && typeof post === "object" && typeof (post as {id?:unknown}).id === "string"))
    : [];
}
function normalizePersonResponse(value: unknown): PersonResponse | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (!raw.profile || typeof raw.profile !== "object") return null;
  const p = raw.profile as Record<string, unknown>;
  if (typeof p.user_id !== "string") return null;
  const number = (input: unknown) => Number.isFinite(Number(input)) ? Number(input) : 0;
  const nullable = (input: unknown) => typeof input === "string" ? input : null;
  const roles = Array.isArray(raw.roles)
    ? raw.roles.flatMap((entry) => {
        if (!entry || typeof entry !== "object") return [];
        const item = entry as Record<string, unknown>;
        if (typeof item.id !== "string" || !["VENDOR","TUTOR","RIDER"].includes(String(item.agent_type))) return [];
        return [{id:item.id,agent_type:item.agent_type as "VENDOR"|"TUTOR"|"RIDER"}];
      })
    : [];
  return {
    profile: {
      user_id: p.user_id,
      display_name: typeof p.display_name === "string" && p.display_name.trim() ? p.display_name : "Student",
      username: nullable(p.username),
      biography: nullable(p.biography),
      profile_image_url: nullable(p.profile_image_url),
      cover_image_url: nullable(p.cover_image_url),
      university_name: nullable(p.university_name),
      department_name: nullable(p.department_name),
      current_level: Number.isFinite(Number(p.current_level)) ? Number(p.current_level) : null,
      verified: p.verified === true, badge_kind: typeof p.badge_kind === "string" ? p.badge_kind : "STANDARD",
      follower_count: number(p.follower_count),
      following_count: number(p.following_count),
      post_count: number(p.post_count),
      followed: p.followed === true,
      has_events: p.has_events === true,
      can_block: p.can_block !== false,
      post_notifications_enabled: p.post_notifications_enabled === true,
      can_view_reposts: p.can_view_reposts !== false,
      cgpa: typeof p.cgpa === "number" || typeof p.cgpa === "string" ? p.cgpa : null,
    },
    roles,
    isOwner: raw.isOwner === true,
  };
}
export default function StudentProfile(){
  const saveBookmark = usePostBookmark();
  const {id}=useLocalSearchParams<{id?:string}>();const {user}=useAuth();const {theme}=useAppearance();const toast=useToast();
  const target=validPostId(id)?id:"";const scope=`${user?.id}:${target}`;const current=useRef(scope);current.current=scope;
  const [messaging,setMessaging]=useState(false);
  const [data,setData]=useState<PersonResponse>();const [loadedScope,setLoadedScope]=useState("");const [posts,setPosts]=useState<SocialFeedPost[]>([]);
  const [cursor,setCursor]=useState<string|null>(null);const [tab,setTab]=useState<"posts"|"reposts"|"events">("posts");
  const [loading,setLoading]=useState(true);const [refreshing,setRefreshing]=useState(false);const [more,setMore]=useState(false);const [error,setError]=useState("");const [blockedByTarget,setBlockedByTarget]=useState(false);const [following,setFollowing]=useState(false);const [manualLink,setManualLink]=useState("");
  const mounted=useRef(true),version=useRef(0),followLock=useRef(false),moreLock=useRef(false);
  useEffect(()=>()=>{mounted.current=false;version.current++;},[]);
  const feedPath=useCallback((nextCursor?:string|null)=>{
    const query=[tab==="reposts"?`repostedBy=${target}`:`author=${target}`];
    if(tab==="events")query.push("category=EVENT");
    if(nextCursor)query.push(`cursor=${encodeURIComponent(nextCursor)}`);
    return `/v1/student/feed?${query.join("&")}`;
  },[tab,target]);
  const load=useCallback(async(refresh=false)=>{
    const request=++version.current;setError("");setBlockedByTarget(false);if(refresh)setRefreshing(true);else setLoading(true);
    try{
      if(!target)throw new Error("This student link is not valid.");
      // Always revalidate the profile first. A block must beat any previously
      // cached profile/feed snapshot when this screen is opened again.
      const person=normalizePersonResponse(await api<PersonResponse>(`/v1/people/${target}`,{cache:"reload"}));
      if(!person)throw new Error("This profile returned incomplete data.");
      if(!mounted.current||current.current!==scope||request!==version.current)return;
      setData(person);setLoadedScope(scope);
      if (tab === "reposts" && !person.isOwner && !person.profile.can_view_reposts) {
        setPosts([]); setCursor(null); setTab("posts"); return;
      }
      const page=await api<Page>(feedPath(),refresh?{cache:"reload"}:{});
      if(!mounted.current||current.current!==scope||request!==version.current)return;
      setPosts(safeProfilePage(page));setCursor(typeof page?.nextCursor==="string"?page.nextCursor:null);
    }catch(e){
      if(mounted.current&&current.current===scope&&request===version.current){
        const blocked=e instanceof ApiError&&e.code==="BLOCKED_BY_USER";
        if(blocked || e instanceof ApiError && [403, 404].includes(e.status)){
          setData(undefined);setLoadedScope("");setPosts([]);setCursor(null);
        }
        setBlockedByTarget(blocked);
        setError(blocked?"You have been blocked by this person.":e instanceof Error?e.message:"This profile could not load.");
      }
    }
    finally{if(mounted.current&&current.current===scope&&request===version.current){setLoading(false);setRefreshing(false);}}
  },[scope,target,feedPath,tab]);
  useFocusEffect(useCallback(()=>{mounted.current=true;void load();return()=>{version.current++;};},[load]));
  useEffect(()=>{setData(undefined);setPosts([]);setCursor(null);setLoadedScope("");setManualLink("");setBlockedByTarget(false);setFollowing(false);followLock.current=false;},[scope]);
  const person=loadedScope===scope?data?.profile:undefined;
  const rail = useProfileRail(scope);
  async function toggleFollow(){if(!person||data?.isOwner||followLock.current)return;followLock.current=true;setFollowing(true);try{const result=await api<{followed:boolean;follower_count:number}>(`/v1/people/${target}/follow`,{method:"PUT",body:JSON.stringify({follow:!person.followed})});if(mounted.current&&current.current===scope){setData(old=>old?{...old,profile:{...old.profile,...result}}:old);}}catch(e){if(current.current===scope)toast(e instanceof Error?e.message:"Follow could not be updated.","error");}finally{followLock.current=false;if(mounted.current&&current.current===scope)setFollowing(false);}}
  async function next(){if(!cursor||moreLock.current||loading)return;const request=version.current;moreLock.current=true;setMore(true);try{const page=await api<Page>(feedPath(cursor));if(mounted.current&&current.current===scope&&request===version.current){const incoming=safeProfilePage(page);setPosts(old=>mergeById(old,incoming));setCursor(typeof page?.nextCursor==="string"?page.nextCursor:null);}}catch(e){if(current.current===scope)toast(e instanceof Error?e.message:"Could not load more posts.","error");}finally{moreLock.current=false;if(mounted.current)setMore(false);}}
  async function bookmark(post:FeedPostData){try{await saveBookmark(post.id, !post.bookmarked);if(current.current===scope)setPosts(rows=>rows.map(p=>p.id===post.id?{...p,bookmarked:!post.bookmarked}:p));}catch(e){toast(e instanceof Error?e.message:"Could not update saved posts.","error");}}
  async function share(post:FeedPostData){try{const result=await sharePostLink(post);if(current.current!==scope)return;if(result==="manual")setManualLink(postUrl(post.id));else if(result==="copied")toast("Post link copied","success");}catch{toast("The post link could not be shared.","error");}}
  async function message(){if(messaging)return;setMessaging(true);try{const result=await api<{thread:{id:string}}>("/v1/messages/threads",{method:"POST",body:JSON.stringify({userId:target})});const threadId=result?.thread?.id;if(typeof threadId!=="string"||!threadId)throw new Error("The conversation could not be opened.");router.push({pathname:"/conversation",params:{id:threadId}});}catch(error){toast(error instanceof Error?error.message:"Could not open messages.","error");}finally{setMessaging(false);}}
  const label={fontFamily:theme.font.body,color:theme.text,fontSize:14};
  const button=(title:string,onPress:()=>void,disabled=false,selected=false)=><Pressable accessibilityRole="button" accessibilityState={{disabled,selected}} disabled={disabled} onPress={onPress} style={{paddingHorizontal:19,paddingVertical:11,borderRadius:22,backgroundColor:selected?"transparent":theme.deepBrand,borderWidth:1,borderColor:theme.deepBrand,opacity:disabled?0.5:1}}><Text style={{fontFamily:theme.font.semibold,color:selected?theme.accentText:"#FFFFFF",fontSize:13}}>{title}</Text></Pressable>;
  return <SafeAreaView edges={["top"]} style={{flex:1,backgroundColor:theme.surface}}><View style={{flex:1,width:"100%",maxWidth:660,alignSelf:"center"}}>
    <ProfileRail collapsed={!!person && rail.collapsed} name={person?.display_name ?? ""}
      cover={person?.cover_image_url} caption={safeCount(person?.post_count) + (person?.post_count === 1 ? " post" : " posts")}
      onBack={() => router.canGoBack() ? router.back() : router.replace("/(tabs)/feed")}
      onShare={person ? () => void shareItem("profile", target, person.display_name).catch(() => toast("Sharing could not open.", "error")) : undefined}
      menu={person && !data?.isOwner ? <ProfileActions userId={target} name={person.display_name} canBlock={person.can_block !== false}
        notifications={person.post_notifications_enabled === true} onChanged={() => void load()} /> : null} />
    {!person&&loading?<PublicProfileSkeleton/>:null}
    {!person&&!loading&&blockedByTarget?<View accessibilityRole="alert" style={{alignItems:"center",paddingHorizontal:28,paddingTop:72}}>
      <View style={{width:58,height:58,borderRadius:29,alignItems:"center",justifyContent:"center",backgroundColor:theme.surfaceMuted}}><Ionicons name="ban-outline" size={27} color={theme.textMuted}/></View>
      <Text style={{...label,fontFamily:theme.font.semibold,fontSize:19,textAlign:"center",marginTop:16}}>You have been blocked by this person.</Text>
      <Text style={{...label,color:theme.textMuted,lineHeight:20,textAlign:"center",marginTop:7,maxWidth:330}}>You can’t view this profile, their posts, store, services, or contact them unless they unblock you.</Text>
    </View>:null}
    {!person&&!loading&&!blockedByTarget?<View style={{padding:24,paddingTop:78,gap:15}}><Text accessibilityRole="alert" style={label}>{error||"This profile is not available."}</Text>{button("Retry",()=>void load())}</View>:null}
    {person?<FlatList onScroll={rail.onScroll} scrollEventThrottle={24} data={posts} keyExtractor={post=>post.id} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl colors={[theme.deepBrand]} tintColor={theme.accentText} refreshing={refreshing} onRefresh={()=>{clearApiCache();void load(true);}}/>}
      ListHeaderComponent={<View>
        <View onLayout={rail.measure}><PublicProfileHeader refresh={{active:refreshing,pull:rail.pull}} key={person.user_id} avatar={person.profile_image_url} cover={person.cover_image_url}
          name={person.display_name} owner={Boolean(data?.isOwner)} biography={person.biography}
          messaging={messaging} pending={following} followed={person.followed}
          onMessage={() => void message()} onEdit={() => router.push("/account-edit")} onFollow={() => void toggleFollow()}
          detail={[person.university_name, person.department_name, person.current_level ? person.current_level + " level" : null].filter(Boolean).join(" · ")}
          stats={[
            { label: person.follower_count === 1 ? "Follower" : "Followers", value: safeCount(person.follower_count),
              onPress: () => router.push({ pathname: "/social-connections", params: { id: person.user_id, kind: "followers" } }) },
            { label: "Following", value: safeCount(person.following_count),
              onPress: () => router.push({ pathname: "/social-connections", params: { id: person.user_id, kind: "following" } }) },
            { label: person.post_count === 1 ? "Post" : "Posts", value: safeCount(person.post_count) },
          ]}
          byline={person.username ? <Text style={{ ...label, color: theme.textMuted, fontSize: 13 }}>@{person.username}</Text> : null}
          footer={<>
            {person.cgpa != null ? <Text style={label}>CGPA <Text style={{ fontFamily: theme.font.semibold }}>{Number(person.cgpa).toFixed(2)}</Text></Text> : null}
            {data?.roles.length ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {data.roles.map(role => <Pressable key={role.id} accessibilityRole="button" onPress={() => router.push({ pathname: "/student-service", params: { id: role.id } })}
                style={{ flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 14, paddingHorizontal: 12, minHeight: 44, backgroundColor: theme.surfaceMuted }}>
                <Ionicons name={role.agent_type === "VENDOR" ? "storefront-outline" : role.agent_type === "TUTOR" ? "school-outline" : "bicycle-outline"} size={16} color={theme.accentText} />
                <Text style={{ ...label, fontSize: 13, fontFamily: theme.font.semibold }}>
                  {role.agent_type === "VENDOR" ? "View store" : role.agent_type === "TUTOR" ? "View tutor profile" : "View rider profile"}
                </Text>
                <Ionicons name="chevron-forward" size={13} color={theme.textMuted} />
              </Pressable>)}
            </View> : null}
          </>}>
          {person.verified ? <VerifiedBadge kind={person.badge_kind} size={17} /> : null}
        </PublicProfileHeader></View>
        <View style={{flexDirection:"row",borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:theme.border}}>{(["posts",...((data?.isOwner||person.can_view_reposts!==false)?["reposts"]:[]),...(person.has_events?["events"]:[])] as ("posts"|"reposts"|"events")[]).map(value=><Pressable accessibilityRole="tab" accessibilityState={{selected:tab===value}} key={value} onPress={()=>{ if (!loading && tab!==value) { setPosts([]); setCursor(null); setTab(value); } }} style={{flex:1,paddingVertical:15,justifyContent:"center",gap:7,flexDirection:"row",alignItems:"center",borderBottomWidth:2,borderBottomColor:tab===value?theme.brand:"transparent"}}><Ionicons name={value==="posts"?"reader-outline":value==="reposts"?"repeat-outline":"calendar-outline"} size={16} color={tab===value?theme.accentText:theme.textMuted}/><Text style={{...label,color:tab===value?theme.text:theme.textMuted,fontFamily:theme.font.semibold}}>{value==="posts"?"Posts":value==="reposts"?"Reposts":"Events"}</Text></Pressable>)}</View>
        {manualLink?<Text selectable style={{...label,padding:16}}>{manualLink}</Text>:null}{error?<Text accessibilityRole="alert" style={{...label,padding:16,color:theme.error}}>{error}</Text>:null}
      </View>}
      renderItem={({item})=><View style={{paddingHorizontal:16}}><FeedPost post={item} onBookmark={p=>void bookmark(p)} onShare={p=>void share(p)} onFeedback={message=>toast(message)} onChanged={post=>setPosts(rows=>rows.map(p=>p.id===post.id?post:p))} onDeleted={postId=>{setPosts(rows=>rows.filter(p=>p.id!==postId));setData(old=>old?{...old,profile:{...old.profile,post_count:Math.max(0,old.profile.post_count-1)}}:old);}}/></View>}
      ListEmptyComponent={loading?<View style={{padding:16}}><FeedSkeleton count={2}/></View>:<View style={{padding:30}}><Text style={{...label,color:theme.textMuted,textAlign:"center"}}>{tab==="events"?"No published events yet.":tab==="reposts"?"No reposts yet.":"No posts yet."}</Text></View>}
      ListFooterComponent={<View style={{padding:18,paddingBottom:40}}>{more?<FeedSkeleton count={1}/>:cursor?button("Load more",()=>void next()):null}</View>}/>:null}
  </View></SafeAreaView>;
}
