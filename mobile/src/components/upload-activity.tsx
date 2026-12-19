import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Platform, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../auth/auth-context';
import { useAppearance } from '../lib/appearance';
import { getDeviceCacheRevision } from '../lib/device-cache';
import { publicationSnapshot, subscribePublications, dismissPublication, retryPublication } from '../lib/publishing';
import { discardPost, getPostOutbox, retryPost, subscribePostOutbox } from '../lib/feed-outbox';
import { useToast } from './toast';

function useJobs() {
  const {user} = useAuth();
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
      const message = item.title + (sent ? ' published' : ' could not be published. Check your profile.');
      const revision = getDeviceCacheRevision();
      if (Platform.OS !== 'web' && AppState.currentState === 'background') {
        void import('expo-notifications').then(async n => {
          const permission = await n.getPermissionsAsync();
          if (permission.granted && revision === getDeviceCacheRevision())
            await n.scheduleNotificationAsync({content:{title:'KampusOne',body:message,data:{path:'/(tabs)/profile'}}, trigger:null});
        }).catch(() => undefined);
      } else toast(message, sent ? 'success' : 'error', sent ? undefined : () => router.push('/(tabs)/profile'));
    }
  }, [items,toast]);
  return null;
}
export function UploadActivity() {
  const items = useJobs();
  const {theme:t} = useAppearance();
  if (!items.length) return null;
  return <View style={{marginHorizontal:16,marginVertical:8,backgroundColor:t.surface,borderRadius:18,padding:14,borderWidth:1,borderColor:t.border,gap:12}}>
    <Text style={{fontFamily:t.font.semibold,color:t.text,fontSize:14}}>Recent uploads</Text>
    {items.map(item => {
      const failed = item.state === 'failed', sent = item.state === 'published';
      const status = sent ? 'Published' : failed ? item.error : item.state === 'waiting' ? 'Queued' :
        item.percent == null ? 'Sending…' : item.percent >= 99 ? 'Confirming…' : item.percent + '%';
      return <View key={item.id} style={{gap:7}}>
        <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
          <Ionicons name={sent?'checkmark-circle':failed?'cloud-offline-outline':'cloud-upload-outline'} color={sent?t.success:failed?t.error:t.deepBrand} size={20}/>
          <View style={{flex:1,gap:2}}><Text style={{color:t.text,fontFamily:t.font.medium}}>{item.title}</Text>
            <Text accessibilityLiveRegion="polite" style={{color:failed?t.error:t.textMuted,fontSize:12,fontFamily:t.font.body}} numberOfLines={3}>{status}</Text></View>
          {failed && item.retryable && <Pressable accessibilityRole="button" hitSlop={9} onPress={()=>item.retry(item.id)}><Text style={{fontFamily:t.font.semibold,color:t.deepBrand}}>Retry</Text></Pressable>}
          {failed && <Pressable accessibilityRole="button" accessibilityLabel="Dismiss failed upload" hitSlop={8} onPress={()=>item.remove(item.id)}><Ionicons name="close" size={22} color={t.textMuted}/></Pressable>}
        </View>
        {!failed && !sent && item.percent != null && <View accessibilityRole="progressbar" accessibilityValue={{min:0,max:100,now:item.percent}} style={{height:4,borderRadius:2,backgroundColor:t.surfaceMuted}}>
          <View style={{width:(item.percent+'%') as `${number}%`,height:4,borderRadius:2,backgroundColor:t.brand}}/>
        </View>}
      </View>;
    })}
  </View>;
}
