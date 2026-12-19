import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';
import { File, FileMode, type FileHandle } from 'expo-file-system';
import { api, ApiError } from './api';
import {withRequestDeadline} from './request-deadline';
import {getDeviceCacheRevision} from './device-cache';

type UploadSession = {
  id: string;
  parts: Record<string, { size: number }>;
  status: string;
  mediaId: string | null;
  chunkBytes: number;
  transport?: "proxy"|"direct";
};

export async function uploadMessageFile(
  userId: string,
  file: { localId?: string; uri: string; name: string; mimeType: string },
  onProgress: (value: number) => void,
  kind: 'message' | 'resource' | 'tutorial' | 'post' = 'message',
  suppliedUploadId?:string,
  signal?:AbortSignal,
) {
  if(signal?.aborted)throw signal.reason??new Error('Upload cancelled');
  const revision=getDeviceCacheRevision();
  function checkOwner(){
    if(signal?.aborted)throw signal.reason??new Error("Upload cancelled");
    if(revision!==getDeviceCacheRevision())throw new Error("Your account changed. Choose the file again.");
  }
  const source = Platform.OS === "web"
    ? await withRequestDeadline(async readSignal=>{
        const response=await fetch(file.uri,{signal:readSignal});
        if(!response.ok)throw Error("Could not read your file. Choose it again.");
        return response.blob();
      },30000,signal)
    : new File(file.uri);
  checkOwner();
  const size = source.size;
  const limit=(kind==='post'?50:kind==='resource'?100:500)*1024*1024;
  if (!size || size > limit) throw new Error(`Choose a file up to ${limit/1024/1024} MB. Compress larger files before attaching them.`);
  const fingerprint = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `${kind}:${userId}:${file.localId ?? file.uri}:${file.name}:${size}`,
  );
  const key = `k1.message-upload.${userId}.${fingerprint}`;
  const savedId=suppliedUploadId??await withRequestDeadline(()=>AsyncStorage.getItem(key),5000,signal);
  // Small private messages do not need a multipart reservation, part signature or completion request.
  // Preserve existing resume tokens and any caller-supplied idempotency ID.
  if (kind === "message" && !savedId && size <= 8 * 1024 * 1024) {
    checkOwner();
    const bytes = await withRequestDeadline(() => source.arrayBuffer(), 30_000, signal);
    checkOwner();
    if (bytes.byteLength !== size) throw new Error("The file changed. Attach it again.");
    const name = encodeURIComponent(file.name.slice(0,180));
    const result = await api<{ id: string; private: boolean; kind: string }>("/v1/media?kind=message&name="+name, {
      method:"POST", body:bytes, headers:{"Content-Type": file.mimeType || "application/octet-stream"},
      signal:signal ?? null, timeoutMs:60_000, onUploadProgress:onProgress,
    });
    checkOwner();
    if (!result.id || result.kind !== "message" || result.private !== true)
      throw new Error("Could not confirm private upload. Attach the file again.");
    onProgress(1);
    return result.id;
  }
  const storeId=(value:string)=>withRequestDeadline(()=>AsyncStorage.setItem(key,value),5000,signal);
  async function finish() {
    // Local cleanup is best effort. A confirmed upload should never be retried
    // just because the device could not clear its resume token.
    if(!suppliedUploadId && (kind==="message"||kind==="post"))
      await withRequestDeadline(()=>AsyncStorage.removeItem(key),3000,signal).catch(()=>{});
    checkOwner();onProgress(1);
  }
  async function start(uploadId:string){
    checkOwner();
    return api<UploadSession>("/v1/media/message-uploads", {
      method:"POST", signal:signal??null,
      body:JSON.stringify({uploadId, name:file.name.slice(0,180),type:file.mimeType,size,kind}),
    });
  }
  let uploadId=savedId??Crypto.randomUUID();
  if(!savedId)await storeId(uploadId);
  let session:UploadSession;
  try{session=await start(uploadId)}
  catch(error){
    // An expired incomplete reservation conflicts on its old ID permanently.
    // Rotate only our own cached key, never a caller's message idempotency ID.
    if(!savedId||suppliedUploadId||!(error instanceof ApiError)||error.status!==409||error.code!=="CONFLICT")throw error;
    checkOwner();uploadId=Crypto.randomUUID();await storeId(uploadId);session=await start(uploadId);
  }
  checkOwner();
  if (session.status === 'COMPLETE' && session.mediaId) {
    await finish();
    return session.mediaId;
  }
  if (!Number.isInteger(session.chunkBytes) || session.chunkBytes < 1 || session.chunkBytes > 5 * 1024 * 1024) {
    throw new Error('This upload could not start. Try again.');
  }

  let handle: FileHandle | null = null;
  try {
    if (Platform.OS !== 'web') handle = (source as File).open(FileMode.ReadOnly);
    let sent = 0;
    const count = Math.ceil(size / session.chunkBytes);
    for (let part = 1; part <= count; part += 1) {
      checkOwner();
      const start = (part - 1) * session.chunkBytes;
      const partSize = Math.min(size, start + session.chunkBytes) - start;
      if (session.parts?.[String(part)]?.size === partSize) {
        sent += partSize;
        onProgress(sent / size);
        continue;
      }
      let bytes: ArrayBuffer;
      if (handle) {
        // File.slice() reads the entire native file through bytesSync(). A file
        // handle keeps memory bounded to this chunk, including for large videos.
        handle.offset = start;
        const chunk = handle.readBytes(partSize);
        if (chunk.byteLength !== partSize) throw new Error('The file changed while uploading. Choose it again.');
        bytes = chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength);
      } else {
        bytes = await withRequestDeadline(()=> (source as Blob).slice(start,start+partSize).arrayBuffer(),20000,signal);
      }
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          checkOwner();
          if(session.transport==='direct'){
            const signed=await api<{url:string;headers:Record<string,string>}>(`/v1/media/message-uploads/${session.id}/parts/${part}/url`,{method:'POST',signal:signal??null});
            checkOwner();
            const url=new URL(signed.url);
            if(url.protocol!=='https:'||!/^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/i.test(url.hostname)||url.username||url.password||url.port)throw new Error('Storage returned an invalid upload address.');
            const response=await withRequestDeadline(transferSignal=>fetch(signed.url,{method:'PUT',body:bytes,headers:signed.headers,signal:transferSignal}),120_000,signal);
            if(!response.ok)throw new ApiError(response.status,'UPLOAD_FAILED','Storage could not receive this chunk. Retry to resume.');
            checkOwner();
            await api(`/v1/media/message-uploads/${session.id}/parts/${part}/confirm`,{method:'POST',signal:signal??null});
          }else{
            await api(`/v1/media/message-uploads/${session.id}/parts/${part}`,{method:'PUT',signal:signal??null,body:bytes,headers:{'Content-Type':'application/octet-stream'},timeoutMs:120_000});
          }
          break;
        } catch (error) {
          checkOwner();
          if (signal?.aborted || attempt === 2 || error instanceof ApiError && error.status>=400 && error.status<500 && error.status!==429) throw error;
          await new Promise<void>((resolve,reject)=>{const abort=()=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(signal?.reason??new Error('Upload cancelled'));};const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},500*2**attempt);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();});
        }
      }
      sent += partSize;
      onProgress(sent / size);
    }
    checkOwner();
    const result = await api<{ id: string }>(`/v1/media/message-uploads/${session.id}/complete`, { method: 'POST',signal:signal??null, timeoutMs: 60_000 });
    if(!result?.id) throw Error("Could not confirm your upload. Retry to resume.");
    await finish();
    return result.id;
  } finally {
    try { handle?.close(); } catch { /* The OS may already have closed the file. */ }
  }
}

export function guessDocumentMime(name: string, mime?: string | null) {
  if (mime && mime !== "application/octet-stream") return mime;
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (lower.endsWith(".pptx")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  if (lower.endsWith(".doc")) return "application/msword";
  if (lower.endsWith(".xls")) return "application/vnd.ms-excel";
  if (lower.endsWith(".ppt")) return "application/vnd.ms-powerpoint";
  if (lower.endsWith(".odt")) return "application/vnd.oasis.opendocument.text";
  if (lower.endsWith(".ods")) return "application/vnd.oasis.opendocument.spreadsheet";
  if (lower.endsWith(".odp")) return "application/vnd.oasis.opendocument.presentation";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".txt")) return "text/plain";
  if (lower.endsWith(".rtf")) return "application/rtf";
  return mime || "application/octet-stream";
}
