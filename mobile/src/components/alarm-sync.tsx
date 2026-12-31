import {sendWaitingAlarms} from "@/src/lib/offline-alarms";
import {isOffline,subscribeNetwork} from "@/src/lib/network-state";
import {setWebAlarmSound} from '@/src/lib/web-alarms';
import {useEffect} from 'react';
import {AppState,Platform} from 'react-native';
import {router} from 'expo-router';
import {useAuth} from '@/src/auth/auth-context';
import {getDeviceCacheRevision} from "@/src/lib/device-cache";
import {api} from '@/src/lib/api';
import {normalizeAlarms,syncAlarms,alarmWriteRevision,type Alarm} from '@/src/lib/alarms';
import {getAlarmEvents,getRingingAlarm,nativeAlarms,subscribeAlarmChanges} from '@/src/lib/native-alarms';
export function AlarmSync(){
 const {user}=useAuth();
 useEffect(()=>{
  if(!user)return;let active=true,lastRing='',syncing=false;
  const revision=getDeviceCacheRevision();
  const current=()=>active && revision===getDeviceCacheRevision();
  async function transferEvents(){
   if(!nativeAlarms)return;
   const events=await getAlarmEvents();
   if(!events.length)return;
   const result=await api<{acknowledged:string[]}>('/v1/notifications/alarm-events',{method:'POST',body:JSON.stringify({events})});
   const acknowledged=Array.isArray(result?.acknowledged)?result.acknowledged:[];
   await nativeAlarms.acknowledge(JSON.stringify(acknowledged));
  }
  async function restore(){
   if(syncing)return;syncing=true;
   try{
    if(isOffline())return;
    await sendWaitingAlarms().catch(()=>false);if(!current())return;
    const started=alarmWriteRevision();
    const result=await api<{alarms:Alarm[]}>('/v1/learning/alarms',{cache:"no-store",timeoutMs:8000});
    // Never turn a missing or damaged page into "cancel every local alarm".
    if(!current() || started!==alarmWriteRevision() || !Array.isArray(result?.alarms))return;
    const alarms=normalizeAlarms(result.alarms);
    if (alarms.length!==result.alarms.length) return;
    // Restore never opens system settings or asks for access in the background.
    await syncAlarms(alarms,false,undefined,current);
    if(!current())return;
    try{
      if(Platform.OS==='web'){
        const {sound}=await api<{sound:{url:string}|null}>('/v1/notifications/sounds/default');
        if(active)setWebAlarmSound(sound?.url);
      }else if(nativeAlarms){
        // Android alarms deliberately use the device's built-in alarm tone.
        // Clear any previously cached admin/custom tone so a broken download can never silence ringing.
        await nativeAlarms.cacheSound('');
      }
    }catch{/* Keep the built-in device alarm tone offline. */}
    await transferEvents();
   }catch{/* Native schedules and pending events survive a network interruption. */}finally{syncing=false;}
  }
  async function observe(){if(!active||AppState.currentState!=='active'||!nativeAlarms)return;try{const ringing=await getRingingAlarm();if(ringing&&ringing.endsAt>Date.now()){const key=ringing.id+':'+ringing.firedAt;if(key!==lastRing){lastRing=key;router.push({pathname:'/alarm-ring',params:{alarmId:ringing.id}});}}}catch{/* Never crash navigation when the native service is unavailable. */}}
  const online=subscribeNetwork(()=>{if(!isOffline())void restore()});
  const initialRestore=setTimeout(()=>void restore(),1800);
  const alarmListener=subscribeAlarmChanges(()=>{void observe();});
  const timer=nativeAlarms&&!alarmListener?setInterval(()=>void observe(),10000):null;
  void observe();
  const sub=AppState.addEventListener('change',state=>{if(state==='active'){void restore();void observe();}});
  const ring=(event:Event)=>{const detail=(event as CustomEvent<{label:string;alarmId:string;timetableEntryId?:string;examId?:string;courseCode?:string;classTitle?:string;classStartsAt?:string}>).detail;router.push({pathname:'/alarm-ring',params:{...detail}});};
  if(Platform.OS==='web')window.addEventListener('k1-alarm',ring);
  return()=>{active=false;online();clearTimeout(initialRestore);sub.remove();if(timer)clearInterval(timer);alarmListener?.();if(Platform.OS==='web')window.removeEventListener('k1-alarm',ring);};
 },[user?.id]);
 return null;
}
