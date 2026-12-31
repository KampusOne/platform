import { useReducedMotionPreference } from './visual-system';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Modal, ScrollView, Platform, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../auth/auth-context';
import { useAppearance } from '../lib/appearance';
import { getDeviceCacheRevision } from '../lib/device-cache';
import { publicationSnapshot, subscribePublications, dismissPublication, retryPublication } from '../lib/publishing';
import { restorePostOutbox, discardPost, getPostOutbox, retryPost, subscribePostOutbox } from '../lib/feed-outbox';
import { useToast } from './toast';

const isStory = (title:string) => title === 'Story' || title === 'Milestone';
function useJobs() {
  const {user} = useAuth();
  const revision=getDeviceCacheRevision();
  useEffect(()=>{
    if(user?.id) void restorePostOutbox(user.id).catch(()=>{});
  },[user?.id,revision]);
  const tasks = useSyncExternalStore(subscribePublications, publicationSnapshot, publicationSnapshot);
  const feed = useSyncExternalStore(subscribePostOutbox, getPostOutbox, getPostOutbox);
  return [
    ...tasks.map(t => ({...t, retry: retryPublication, remove: dismissPublication})),
    ...feed.filter(t => t.owner === user?.id && t.revision === getDeviceCacheRevision())
      .map(t => ({...t, title:'Post', retry:retryPost, remove:discardPost, retryable:true})),
  ];
}
export function PublicationNotices() {
  const toast = useToast();
  const items = useJobs();
  const previous = useRef(new Map<string,string>());
  useEffect(() => {
    const before = previous.current;
    previous.current = new Map(items.map(t => [t.id,t.state]));
    for (const item of items) {
      if (before.get(item.id) === item.state || !['published','failed'].includes(item.state)) continue;
      const sent = item.state === 'published';
      const story = isStory(item.title);
      const path = story ? '/messages' : '/(tabs)/profile';
      const message = item.title + (sent ? ' published' : story ? ' failed. Check Messages.' : ' failed. Open uploads on your profile.');
      const revision = getDeviceCacheRevision();
      if (Platform.OS !== 'web' && AppState.currentState === 'background') {
        void import('expo-notifications').then(async n => {
          const permission = await n.getPermissionsAsync();
          if (permission.granted && revision === getDeviceCacheRevision())
            await n.scheduleNotificationAsync({content:{title:'KampusOne',body:message,data:{path}}, trigger:null});
        }).catch(() => undefined);
      } else toast(message, sent ? 'success' : 'error', sent ? undefined : () => router.push(path));
    }
  }, [items,toast]);
  return null;
}
export function UploadActivity({ stories = false }:{ stories?: boolean }={}) {
  const items = useJobs().filter(item=>isStory(item.title)===stories);
  const [open,setOpen] = useState(false);
  const reduced = useReducedMotionPreference();
  const insets = useSafeAreaInsets();
  useEffect(()=>{ if (!items.length) setOpen(false); },[items.length]);
  const {theme:t} = useAppearance();
  if (!items.length) return null;
  const rows = <View style={{marginHorizontal:16,marginVertical:8,backgroundColor:t.surface,borderRadius:18,padding:14,borderWidth:1,borderColor:t.border,gap:12}}>
    {items.map(item => {
      const failed = item.state === 'failed', sent = item.state === 'published';
      const stage = item.stage;
      const uploading = stage ? stage === 'Uploading' : item.percent != null && item.percent < 99;
      const status = sent ? 'Published' : failed ? item.error : item.state === 'waiting' ? 'Queued' :
        uploading && item.percent != null ? 'Uploading · '+item.percent+'%' :
        stage || (item.percent == null ? 'Sending…' : 'Confirming…');
      return <View key={item.id} style={{gap:7}}>
        <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
          <Ionicons name={sent?'checkmark-circle':failed?'cloud-offline-outline':'cloud-upload-outline'} color={sent?t.success:failed?t.error:t.deepBrand} size={20}/>
          <View style={{flex:1,gap:2}}><Text style={{color:t.text,fontFamily:t.font.medium}}>{item.title}</Text>
            <Text accessibilityLiveRegion="polite" style={{color:failed?t.error:t.textMuted,fontSize:12,fontFamily:t.font.body}} numberOfLines={3}>{status}</Text></View>
          {failed && item.retryable && <Pressable accessibilityRole="button" hitSlop={9} onPress={()=>item.retry(item.id)}><Text style={{fontFamily:t.font.semibold,color:t.deepBrand}}>Retry</Text></Pressable>}
          {failed && <Pressable accessibilityRole="button" accessibilityLabel="Dismiss failed upload" hitSlop={8} onPress={()=>item.remove(item.id)}><Ionicons name="close" size={22} color={t.textMuted}/></Pressable>}
        </View>
        {!failed && !sent && uploading && item.percent != null && <View accessibilityRole="progressbar" accessibilityValue={{min:0,max:100,now:item.percent}} style={{height:4,borderRadius:2,backgroundColor:t.surfaceMuted}}>
          <View style={{width:(item.percent+'%') as `${number}%`,height:4,borderRadius:2,backgroundColor:t.brand}}/>
        </View>}
      </View>;
    })}
  </View>;
  if (stories) return rows;
  const failed = items.some(item=>item.state==="failed");
  return <>
    <Pressable accessibilityRole="button" accessibilityState={{expanded:open}}
      accessibilityLabel={failed ? "Review failed upload" : "Open upload progress"} onPress={()=>setOpen(true)}
      style={{height:42,width:42,borderRadius:21,backgroundColor:"#130D0A78",justifyContent:"center",alignItems:"center"}}>
      <Ionicons name={failed?"cloud-offline-outline":"cloud-upload-outline"} size={21} color="white"/>
      {failed && <View style={{position:"absolute",top:5,right:4,width:9,height:9,borderRadius:5,backgroundColor:"#FB765C"}}/>}
    </Pressable>
    <Modal visible={open} onRequestClose={()=>setOpen(false)} transparent animationType={reduced?"none":"fade"}>
      <View style={{flex:1,justifyContent:"flex-end",backgroundColor:"#130D0A66"}}>
        <Pressable accessibilityLabel="Close uploads" accessibilityRole="button" style={{flex:1}} onPress={()=>setOpen(false)}/>
        <View style={{maxHeight:"75%",paddingBottom:insets.bottom+16,backgroundColor:t.canvas,borderTopLeftRadius:25,borderTopRightRadius:25}}>
          <View style={{flexDirection:"row",alignItems:"center",paddingHorizontal:20,paddingTop:12}}>
            <Text style={{flex:1,fontFamily:t.font.displayStrong,fontSize:21,color:t.text}}>Recent uploads</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close uploads" onPress={()=>setOpen(false)}
              style={{width:44,height:44,alignItems:"center",justifyContent:"center"}}><Ionicons name="close" color={t.text} size={23}/></Pressable>
          </View>
          <ScrollView>{rows}</ScrollView>
        </View>
      </View>
    </Modal>
  </>;
}
