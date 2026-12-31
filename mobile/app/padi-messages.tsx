import {ChatProfile} from "@/src/components/chat-profile";
import {ChatName} from "@/src/lib/chat-nicknames";
import {useKeyboardViewport} from "@/src/components/keyboard-viewport";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Platform, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { randomUUID } from "expo-crypto";
import { LinearGradient } from "expo-linear-gradient";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/src/auth/auth-context";
import { useCampus, Action, Hint, row, campus } from "@/src/components/campus-ui";
import { ProfileAvatar } from "@/src/components/profile-avatar";
import { ChatBackdrop } from "@/src/components/chat-surface";
import { Receipt } from "@/src/components/chat-cards";
import { ResponsiveInput } from "@/src/components/responsive-input";
import { GroupSkeleton } from "@/src/components/group-gestures";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { useLiveRefresh } from "@/src/lib/live-updates";
import { useActiveScreen } from "@/src/lib/use-active-screen";
import { inputHeight, reconcileRows } from "@/src/lib/chat-layout";
import { ApiError } from "@/src/lib/api";
import { validSharedId } from "@/src/lib/shared-links";
import { type PadiProfile } from "@/src/lib/padi";

type Room = {id:string; avatar:string|null; area:string};
type Summary = Room & {peer?:string;name:string; body:string; created_at:string; unread:number};
type Entry = {id:string; sender_id:string; body:string; created_at:string; read_at:string|null};
type Thread = Room & {peer:string; intro:Pick<PadiProfile,"name"|"age"|"hobbies"|"dislikes">; messages:Entry[]};
const path = "/v1/campus/padi-messages";
const back = () => router.canGoBack() ? router.back() : router.replace("/padi");
const clock = (stamp:string) => {
  const time = new Date(stamp);
  return time.toDateString() === new Date().toDateString()
    ? time.toLocaleTimeString("en-NG",{hour:"numeric",minute:"2-digit"})
    : time.toLocaleDateString("en-NG",{day:"numeric",month:"short"});
};

export default function PadiMessages() {
  const {user} = useAuth();
  const {id} = useLocalSearchParams<{id?:string}>();
  const scope = user?.id + "." + user?.universityId;
  return id && validSharedId(id) ? <Conversation key={scope+id} id={id} /> : <Inbox key={scope}/>;
}

function Inbox() {
  const { t, clay, title, label, sub, line } = useCampus();
  const [threads, set] = useState<Summary[]>();
  const [error, fail] = useState("");
  const [more, page] = useState(false);
  const [busy, loading] = useState(false);
  const revision = useRef(0);
  const active = useActiveScreen();
  const load = useCallback(async (offset = 0) => {
    const version = ++revision.current;
    loading(true);
    try {
      const result = await campus<{threads:Summary[]}>("padi-messages?offset="+offset);
      if (version !== revision.current) return;
      set(old => offset ? [...new Map([...(old || []), ...result.threads].map(v=>[v.id,v])).values()] : result.threads);
      page(result.threads.length === 40);
      fail("");
    } catch(e) {
      if (version !== revision.current) return;
      if (e instanceof ApiError && [401,403,404].includes(e.status)) set(undefined);
      fail("Couldn’t open your Padi inbox.");
    } finally { if (revision.current === version) loading(false); }
  }, []);
  useEffect(() => {
    if (active) void load();
    return () => { revision.current++; };
  }, [active,load]);
  useLiveRefresh(path, () => load(), 30000, active);
  return (
    <SafeAreaView style={{flex:1,backgroundColor:t.canvas}}>
      <View style={{...row,padding:8}}>
        <Action icon="chevron-back" hint="Back" variant="link" onPress={back}/>
        <Text style={title}>Padi messages</Text>
      </View>
      {!!error && <Hint retry={() => void load()}>{error}</Hint>}
      {!threads && !error ? <GroupSkeleton /> :
        <FlatList data={threads ?? []} keyExtractor={r=>r.id}
          refreshing={busy && !!threads} onRefresh={()=>void load()}
          contentContainerStyle={{paddingHorizontal:18,flexGrow:1}}
          onEndReached={()=>{if(more && !busy && !error)void load(threads?.length);}}
          ListEmptyComponent={error ? null : (
            <LinearGradient colors={[t.surfaceTint,t.canvas]} style={{padding:32,gap:10,borderRadius:26,alignItems:"center"}}>
              <Ionicons name="chatbubbles-outline" color={clay} size={32}/>
              <Text style={title}>Room to talk</Text>
              <Text style={{...sub,textAlign:"center"}}>Start a private conversation from a listing or room request. Your chats will appear here.</Text>
              <Action text="Browse rooms" variant="soft" onPress={()=>router.replace("/padi")}/>
            </LinearGradient>
          )}
          renderItem={({item})=>(
            <Pressable onPress={()=>router.push({pathname:"/padi-messages",params:{id:item.id}})} accessibilityRole="button"
              style={({pressed})=>({...row,paddingVertical:15,borderBottomWidth:.5,borderColor:line,opacity: pressed ? .65 : 1})}>
              <ProfileAvatar size={50} name={item.name} imageUrl={item.avatar} />
              <View style={{flex:1,gap:3}}>
                <Text style={label} numberOfLines={1}><ChatName peer={item.peer} fallback={item.name}/> · {item.area}</Text>
                <Text style={sub} numberOfLines={1}>{item.body}</Text>
              </View>
              <View style={{alignItems:"flex-end",gap:4}}>
                <Text style={sub}>{clock(item.created_at)}</Text>
                {!!item.unread && <Text style={{...label,color:clay}}>{item.unread} new</Text>}
              </View>
            </Pressable>
          )}
        />}
    </SafeAreaView>
  );
}

function Conversation({id}:{id:string}) {
  const {keyboardVisible}=useKeyboardViewport();
  const { user } = useAuth();
  const { t, clay, label, sub, copy, line, muted } = useCampus();
  const active = useActiveScreen();
  const reduced = useReducedMotionPreference();
  const [thread, set] = useState<Thread>();
  const [error, fail] = useState("");
  const [profile, show] = useState(false);
  const [text, type] = useState("");
  const [height, resize] = useState(44);
  const [busy, sending] = useState(false);
  const [more, page] = useState(false);
  const revision = useRef(0);
  const pending = useRef(false);
  const key = useRef(randomUUID());
  const list = useRef<FlatList<Entry>>(null);
  const base = "padi-messages/"+id;
  const load = useCallback(async (before?:string) => {
    const version = ++revision.current;
    try {
      const {thread:result} = await campus<{thread:Thread}>(base+(before ? "?before="+before : ""));
      if (version !== revision.current || result.id !== id) return;
      const entries = result.messages;
      set(old => {
        if (!old) return result;
        // Retain older pages only if the latest page overlaps. The server's
        // entries win by ID so an earlier snapshot cannot erase new receipts.
        const ids = new Set(entries.map(m => m.id));
        if (!before && (entries.length < 50 || !old.messages.some(m => ids.has(m.id)))) return result;
        const previous = old.messages.filter(m => !ids.has(m.id));
        const messages = reconcileRows(old.messages,before ? [...previous,...entries] : [...entries,...previous]);
        return {...result,messages};
      });
      page(entries.length===50);
      fail("");
      const unread = !before && entries.find(m=>m.sender_id===result.peer && !m.read_at);
      if (unread) void campus(base+"/read",{last:unread.id}).catch(()=>{});
    } catch(e) {
      if (version !== revision.current) return;
      if (e instanceof ApiError && [401,403,404].includes(e.status)) {set(undefined);show(false);}
      fail(e instanceof Error ? e.message : "Couldn’t open this conversation.");
    }
  }, [base,id]);
  useEffect(() => {
    if (active) void load();
    return () => {revision.current++;};
  }, [active,load]);
  useLiveRefresh(path, () => load(),30000,active);
  async function send() {
    if (pending.current || !text.trim() || !thread) return;
    pending.current = true;
    sending(true);
    try {
      const receipt = await campus<{id:string}>(base+"/send",{requestKey:key.current,body:text.trim()});
      if (!receipt.id) throw Error("Couldn’t confirm delivery. Retry to check.");
      key.current=randomUUID();
      type("");
      resize(44);
      await load();
      list.current?.scrollToOffset({offset:0,animated:!reduced});
    } catch (e) {
      if (e instanceof ApiError && [401,403,404].includes(e.status)) {set(undefined);show(false);}
      fail(e instanceof Error ? e.message : "Couldn’t send. Your draft is kept.");
    } finally {pending.current=false; sending(false);}
  }
  const close = () => show(false);
  return (
    <SafeAreaView edges={keyboardVisible?["top"]:["top","bottom"]} style={{flex:1,backgroundColor:t.canvas}}>
      <KeyboardAvoidingView behavior={Platform.OS==="ios"?"padding":undefined} style={{flex:1}}>
        <ChatBackdrop/>
        <View style={{...row,padding:8,backgroundColor:t.surface}}>
          <Action icon="chevron-back" hint="Back" variant="link" onPress={back}/>
          {thread && <Pressable accessibilityRole="button" accessibilityLabel="View roommate introduction"
            onPress={()=>show(true)} style={{...row,flex:1}}>
            <ProfileAvatar name={thread.intro.name} imageUrl={thread.avatar} size={42} />
            <View style={{flex:1}}>
              <Text numberOfLines={1} style={label}><ChatName peer={thread.peer} fallback={thread.intro.name}/></Text>
              <Text numberOfLines={1} style={sub}>Padi · {thread.area}</Text>
            </View>
            <Ionicons name="information-circle-outline" size={21} color={clay}/>
          </Pressable>}
        </View>
        {!!error && <Hint retry={()=>void load()}>{error}</Hint>}
        {!thread && !error && <GroupSkeleton/>}
        {thread && <>
          <FlatList ref={list} data={thread.messages} inverted keyExtractor={m=>m.id}
            contentContainerStyle={{padding:14,gap:3}} keyboardShouldPersistTaps="handled"
            onEndReached={()=>{if(more && !error)void load(thread.messages.at(-1)?.id);}}
            ListEmptyComponent={<Text style={{...copy,textAlign:"center"}}>Ask about the room, rent or living arrangements. Your message stays in Padi.</Text>}
            renderItem={({item,index})=>{
              const mine = item.sender_id===user?.id;
              const next=thread.messages[index-1];
              const continues=next && next.sender_id===item.sender_id &&
                Date.parse(next.created_at)-Date.parse(item.created_at)<180000 &&
                new Date(item.created_at).toDateString()===new Date(next.created_at).toDateString();
              return <View style={{maxWidth:"85%",alignSelf:mine?"flex-end":"flex-start",gap:4}}>
                <View style={{backgroundColor:mine?t.surfaceTint:t.surface,borderRadius:18,paddingHorizontal:14,paddingVertical:10}}>
                  <Text selectable={false} style={copy}>{item.body}</Text>
                </View>
                {!continues&&<View style={{...row,gap:3,marginBottom:4,alignSelf:mine?"flex-end":"flex-start"}}>
                  <Text style={sub}>{clock(item.created_at)}</Text>
                  {mine && <Receipt readAt={item.read_at}/>}
                </View>}
              </View>;
            }}/>
          <View style={{...row,padding:10,alignItems:"flex-end"}}>
            <ResponsiveInput accessibilityLabel="Padi message" placeholder="Message" placeholderTextColor={muted}
              editable={!busy} value={text} maxLength={3000} multiline submitBehavior="newline" scrollEnabled={height>=132}
              onChangeText={v=>{key.current=randomUUID();type(v);}}
              onContentSizeChange={e=>resize(inputHeight(e.nativeEvent.contentSize.height))}
              style={{...copy,flex:1,height:text?height:44,borderWidth:1,borderColor:line,borderRadius:22,
                paddingHorizontal:15,paddingVertical:10,backgroundColor:t.surface}}/>
            <Action icon={busy?"time-outline":"send"} hint="Send" disabled={!text.trim()||busy} onPress={()=>void send()}/>
          </View>
          {profile&&<ChatProfile key={thread.peer} id={thread.peer} close={close} resume name={thread.intro.name}
            imageUrl={thread.avatar} roommate={{...thread.intro,area:thread.area}}/>}
        </>}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
