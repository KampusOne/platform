import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import {File,FileMode,type FileHandle} from 'expo-file-system';
import {Platform} from 'react-native';
import {api, ApiError} from './api';
import {withRequestDeadline} from './request-deadline';
import {getDeviceCacheRevision, isDeviceCacheOwner, readCache, writeCache} from './device-cache';
import type {UploadStage} from './message-upload';
import {uploadMessageFile} from './message-upload';

type Authorization={endpoint:string;headers:Record<string,string>};
type Reservation={id:string;provider:'R2'|'BUNNY';status:string;mediaId?:string;authorization?:Authorization};
function location(value:string,base:string){const url=new URL(value,base);if(url.protocol!=='https:'||url.host!=='video.bunnycdn.com'||url.username||url.password||url.search||url.hash||!/^\/tusupload(?:\/|$)/.test(url.pathname))throw new Error('The video provider returned an invalid upload address.');return url.toString();}
function base64(value:string){const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',bytes=new TextEncoder().encode(value);let out='';for(let i=0;i<bytes.length;i+=3){const a=bytes[i]!,b=bytes[i+1],c=bytes[i+2];out+=alphabet[a>>2]!+alphabet[((a&3)<<4)|((b??0)>>4)]!+(b===undefined?'=':alphabet[((b&15)<<2)|((c??0)>>6)])+(c===undefined?'=':alphabet[c&63]);}return out;}
type Saved = {id:string; url?:string};
const chunkSize=5*1024*1024;

/** Tus offset is authoritative, including when a PATCH receipt was lost. */
export async function uploadTutorialVideo(
  userId:string,
  file:{uri:string;name:string;mimeType:string},
  onProgress:(progress:number)=>void,
  onStage?:(stage:UploadStage)=>void,
) {
  const revision=getDeviceCacheRevision();
  function check() {
    if (revision!==getDeviceCacheRevision() || !isDeviceCacheOwner(userId))
      throw new Error('Your account changed. Reopen the tutorial editor.');
  }
  check();
  if (!['video/mp4','video/webm'].includes(file.mimeType)) throw Error("Choose an MP4 or WebM tutorial video.");
  const source=Platform.OS==='web' ? await withRequestDeadline(async signal=>{
    const response=await fetch(file.uri,{signal});
    if (!response.ok) throw Error("Couldn’t read this video. Choose it again.");
    return response.blob();
  },30_000) : new File(file.uri);
  const size=source.size;
  if(!size || size>500*1024*1024) throw new Error('Choose an MP4 or WebM video up to 500 MB. Compress larger videos first.');
  const fingerprint=await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,`${userId}:${file.uri}:${file.name}:${size}`);
  const key=`learning-publish.${userId}.upload.${fingerprint}`, oldKey=`k1.tutorial-upload.${fingerprint}`;
  let previous=await readCache<Saved>(key);
  if (!previous) {
    const raw = await AsyncStorage.getItem(oldKey);
    if (raw) {
      try {
        const old:Saved=JSON.parse(raw);
        if (/^[a-f0-9-]{36}$/i.test(old.id)) previous={
          id:old.id,...(old.url ? {url:location(old.url,"https://video.bunnycdn.com/tusupload")} : {})
        };
      } catch { /* Never use a foreign or malformed provider URL. */ }
    }
  }
  check();
  const saved=previous??{id:Crypto.randomUUID()};
  const persist=()=>writeCache(key,{...saved},24*3600_000);
  await persist();
  await AsyncStorage.removeItem(oldKey).catch(()=>{});
  async function reserve() {
    check();
    const result=await api<Reservation>('/v1/tutorial-storage/uploads',{
      method:'POST',timeoutMs:30_000,
      body:JSON.stringify({uploadId:saved.id,name:file.name.slice(0,180),type:file.mimeType,size}),
    });
    check();
    if (result.id!==saved.id) throw Error("Couldn’t verify your tutorial reservation.");
    return result;
  }
  function done(id:string) {
    check();
    if(!id) throw Error("Couldn’t confirm your video. Retry to check its status.");
    onProgress(1);
    onStage?.("Ready");
    return id;
  }
  onStage?.("Starting upload");
  const reservation=await reserve();
  if (reservation.mediaId) return done(reservation.mediaId);
  if (reservation.provider==='R2')
    return uploadMessageFile(userId,file,onProgress,'tutorial',saved.id,undefined,onStage);
  let authorization=reservation.authorization;
  if (!authorization) throw Error("Video upload authorization was unavailable. Try again.");
  const base=location(authorization.endpoint,"https://video.bunnycdn.com/tusupload");
  async function request(url:string,method:string,headers:Record<string,string>={},body?:ArrayBuffer) {
    check();
    if (!authorization) throw Error("Video authorization expired. Retry to resume.");
    const grant=authorization;
    const response=await withRequestDeadline(signal => fetch(location(url,base),{
      method,credentials:'omit',redirect:'error',signal,...(body?{body}:{}),
      headers:{...grant.headers,'Tus-Resumable':'1.0.0',...headers},
    }),method==='PATCH'?120_000:30_000);
    check();
    return response;
  }
  function offsetOf(response:Response) {
    const raw=response.headers.get('Upload-Offset');
    const offset=Number(raw);
    if (raw===null || !/^\d+$/.test(raw) || !Number.isSafeInteger(offset) || offset<0 || offset>size)
      throw Error('The upload progress could not be verified.');
    return offset;
  }
  async function head(url:string) {
    const response=await request(url,'HEAD');
    if ([404,410].includes(response.status)) return null;
    if(!response.ok) throw Error('The video upload could not resume. Please try again.');
    return offsetOf(response);
  }
  let offset=saved.url ? await head(saved.url) : null;
  if(offset===null || !saved.url) {
    const response=await request(base,'POST',{
      'Upload-Length':String(size),
      'Upload-Metadata':`filetype ${base64(file.mimeType)},title ${base64(file.name.slice(0,180))}`,
    });
    const address=response.headers.get('Location');
    if(!response.ok || !address) throw new Error('The video upload could not start. Try again.');
    saved.url=location(address,base);
    await persist();
    offset=0;
  }
  let handle:FileHandle|null=null;
  try {
    check();
    if(Platform.OS!=='web' && offset<size) handle=(source as File).open(FileMode.ReadOnly);
    onStage?.("Uploading");
    let retries=0;
    while(offset<size) {
      check();
      onProgress(offset/size);
      const end=Math.min(size,offset+chunkSize);
      let body:ArrayBuffer;
      if(handle) {
        handle.offset=offset;
        const bytes=handle.readBytes(end-offset);
        if(bytes.length!==end-offset) throw new Error('This video changed during upload. Choose it again.');
        body=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
      } else body=await(source as Blob).slice(offset,end).arrayBuffer();
      try {
        const response=await request(saved.url,'PATCH',{
          'Content-Type':'application/offset+octet-stream','Upload-Offset':String(offset),
        },body);
        if(!response.ok) throw new ApiError(response.status,'UPLOAD_FAILED','Tutorial upload paused. Retry to resume.');
        const next=offsetOf(response);
        if(next!==end) throw Error("Couldn’t verify this upload. Retry to resume.");
        offset=next;
        retries=0;
      } catch(error) {
        check();
        if(retries>=2 || (error instanceof ApiError && error.status<500 && ![0,401,403,408,409,429].includes(error.status))) throw error;
        await new Promise(resolve=>setTimeout(resolve,(350+Math.random()*150)*2**retries++));
        const fresh=await reserve();
        if(fresh.mediaId) return done(fresh.mediaId);
        if(fresh.provider!=='BUNNY' || !fresh.authorization) throw Error("Tutorial storage changed. Retry to resume.");
        authorization=fresh.authorization;
        const confirmed=await head(saved.url);
        if(confirmed===null) throw Error("Your video upload expired. Retry to restart.");
        offset=confirmed;
      }
    }
    check();
    onStage?.("Checking file");
    const result=await api<{id:string}>(`/v1/tutorial-storage/uploads/${saved.id}/complete`,{
      method:'POST',timeoutMs:30_000,
    });
    return done(result.id);
  } finally { try{handle?.close();} catch { /* Already disposed by Android. */ } }
}
