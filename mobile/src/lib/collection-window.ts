import { router } from 'expo-router';
import {getDeviceCacheRevision, isDeviceCacheOwner} from './device-cache';
import {randomUUID} from 'expo-crypto';

// Keep the signed checkout URL out of route history, logs and shared URLs.
let current: {key:string; owner:string; revision:number; href:string; done:()=>void} | undefined;
export async function openCollectionWindow(owner:string, href:string) {
  const url=new URL(href);
  if(!/^https:\/\/(sandbox-)?checkout\.bachs\.io$/.test(url.origin)||url.username||url.password||!isDeviceCacheOwner(owner))
    throw Error('Couldn’t verify this checkout. Reopen the contribution.');
  if (current) throw Error('Finish your open payment first.');
  const key=randomUUID();
  return new Promise<void>((done,reject)=>{
    current={key,owner,revision:getDeviceCacheRevision(),href,done};
    try{router.push({pathname:'/checkout',params:{collectionWindow:key}});}
    catch(e){current=undefined;reject(e);}
  });
}
export function ownedWindow(key:string,owner:string){
  return current && current.key===key && current.owner===owner && current.revision===getDeviceCacheRevision() && isDeviceCacheOwner(owner) ? current.href : '';
}
export function finishWindow(key:string){
  if(current?.key===key){const item=current;current=undefined;item.done();}
}
