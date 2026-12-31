import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@/src/auth/auth-context';
import { loadStreak } from '@/src/lib/streak-snapshot';
export function AutoStreak(){
 const {user}=useAuth();
 useEffect(()=>{
  if(!user?.id)return;let live=true;const userId=user.id;
  async function record(){
   if(live) await loadStreak(userId).catch(()=>{/* Retry on foreground. */});
  }
  const initialRecord=setTimeout(()=>void record(),350);
  const listener=AppState.addEventListener('change',state=>{if(state==='active')void record();});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const scheduleMidnight=()=>{if(timer)clearTimeout(timer);if(AppState.currentState!=='active')return;const midnight=(Math.floor((Date.now()+3600000)/86400000)+1)*86400000-3600000;timer=setTimeout(()=>{void record();scheduleMidnight();},Math.max(1000,midnight-Date.now()+100));};
  scheduleMidnight();
  const clock=AppState.addEventListener('change',()=>scheduleMidnight());
  return()=>{live=false;clearTimeout(initialRecord);listener.remove();clock.remove();if(timer)clearTimeout(timer);};
 },[user?.id]);return null;
}
