import { useEffect, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { digestStringAsync, CryptoDigestAlgorithm } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { useAuth } from "@/src/auth/auth-context";
import { getDeviceCacheRevision, onDeviceCacheReset } from "./device-cache";

// A public name is never overwritten or transmitted as a nickname. Scope by
// account, campus and contact, including when a device is shared.
const cache=new Map<string,string>();
const reads=new Set<string>();
const observers=new Map<string,Set<()=>void>>();
function notify(key:string){ observers.get(key)?.forEach(listener=>listener()); }
function put(key:string,name:string){
  cache.delete(key); cache.set(key,name);
  if (cache.size>512) {
    for(const old of cache.keys()) if(!observers.has(old)){cache.delete(old);break;}
  }
  notify(key);
}
onDeviceCacheReset(()=>{
  cache.clear(); reads.clear();
  for(const key of observers.keys())notify(key);
});
async function storageKey(key:string){
  return "kampusone.nickname."+await digestStringAsync(CryptoDigestAlgorithm.SHA256,key);
}
export function useNickname(peer?:string) {
  const {user}=useAuth();
  const key=peer && user && user.id!==peer && Platform.OS!=="web"
    ? JSON.stringify([user.id,user.universityId,peer]) : "";
  const revision=getDeviceCacheRevision();
  const value=useSyncExternalStore(listener=>{
    if(!key)return ()=>{};
    const group=observers.get(key)??new Set<()=>void>();
    group.add(listener);observers.set(key,group);
    return ()=>{group.delete(listener);if(!group.size)observers.delete(key);};
  },()=>cache.get(key),()=>undefined);
  useEffect(()=>{
    if(!key||reads.has(key)||cache.has(key))return;
    reads.add(key);
    void storageKey(key).then(k=>SecureStore.getItemAsync(k)).then(name=>{
      if(getDeviceCacheRevision()===revision&&!cache.has(key))put(key,name||"");
    }).catch(()=>{}).finally(()=>{if(revision===getDeviceCacheRevision())reads.delete(key);});
  },[key,revision]);
  async function save(raw:string) {
    if(!key||revision!==getDeviceCacheRevision())throw Error("Reopen the conversation and try again.");
    const alias=raw.trim().replace(/\s+/gu," ");
    if(alias.length>40 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(alias))
      throw Error("Choose a short nickname without control characters.");
    const target=await storageKey(key);
    if(revision!==getDeviceCacheRevision())throw Error("Your account changed.");
    if(alias)await SecureStore.setItemAsync(target,alias,{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});
    else await SecureStore.deleteItemAsync(target);
    if(revision===getDeviceCacheRevision())put(key,alias);
  }
  return {name:value||"",save,available:!!key};
}
export function ChatName({peer,fallback}:{peer?:string|undefined;fallback:string}) {
  return useNickname(peer).name||fallback;
}
