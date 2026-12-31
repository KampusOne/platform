import { withRequestDeadline } from "./request-deadline";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Image, Platform } from "react-native";
import { api, ApiError, invalidateApiReads, currentApiUrl } from "./api";
import type { ImportStage } from "./import-progress";
import { requestPhotoEdit } from "./photo-edit-session";
import { requestVideoEdit } from "./video-edit-session";
import { compactPostVideo, getPostVideoDurationMs } from "./post-video-processing";
import type { PhotoDimensions } from "./photo-crop";
import { videoDimensions } from "./media-downloads";
import { uploadMessageFile, type UploadStage } from './message-upload';

// Disable new selections independently of in-flight uploads and old drafts.
export const feedMediaV2 = typeof process === 'undefined' || process.env.EXPO_PUBLIC_MEDIA_V2_ENABLED !== 'false';
const feedVideoLimitMs = feedMediaV2 ? 300_000 : 90_000;

import { readUploadedDocument } from './document-read-session';
import { currentDeviceCacheOwner, getDeviceCacheRevision } from './device-cache';
export type UploadedFile = { id: string; url: string; kind: string; private: boolean };
export type PhotoSource = "library" | "camera";
export type PhotoKind = "avatar" | "cover" | "product" | "post";
export type UploadKind = PhotoKind | "map-capture" | "resource" | "kyc" | "support" | "notification-sound";
export type PreparedPhoto = PhotoDimensions & { name: string; type: "image/jpeg"; ownerRevision?: number };
function requireUploadSession(revision: number) {
  if (revision !== getDeviceCacheRevision()) throw new Error('Your sign-in changed. Choose this file again before uploading.');
}

/** Local image decoding and file reads sometimes stall (for example, cloud-only gallery items).
 * Time out those operations without imposing a deadline on the student's picker or crop decisions.
 */
export async function prepareJpeg(asset:ImagePicker.ImagePickerAsset,maxEdge:number,compress:number):Promise<PhotoDimensions>{
  if (!asset?.uri) throw new Error("This photo could not be read. Choose another image.");
  if ((asset.fileSize??0)>15*1024*1024) throw new Error("Choose a photo smaller than 15 MB.");
  try {
    return await withRequestDeadline(async signal=>{
      let {width,height}=asset;
      // Android pickers may return valid content URIs with zero dimensions.
      if(!(width>0&&height>0))({width,height}=await Image.getSize(asset.uri));
      if(!(width>0&&height>0)||signal.aborted)throw Error("This photo could not be read. Choose another image.");
      const context=ImageManipulator.manipulate(asset.uri);
      try{
        if(Math.max(width,height)>maxEdge)context.resize(width>=height?{width:maxEdge}:{height:maxEdge});
        const rendered=await context.renderAsync();
        try{
          if(signal.aborted)throw Error("Photo preparation stopped.");
          const photo=await rendered.saveAsync({format:SaveFormat.JPEG,compress});
          if(!photo.uri||!photo.width||!photo.height)throw Error("Could not prepare the selected photo. Try another picture.");
          return photo;
        }finally{rendered.release();}
      }finally{context.release();}
    },30000);
  }catch(error){
    if(error instanceof Error&&error.name==="TimeoutError")throw Error("Preparing this picture took too long. Download it to your device or choose another photo.");
    throw error;
  }
}

/** Pick and prepare locally. Cancelling a profile crop never sends an upload. */
export async function pickPhoto(kind: PhotoKind, source: PhotoSource = "library", crop?: "material"): Promise<PreparedPhoto | null> {
  const revision=getDeviceCacheRevision();
  if (source === "camera" && Platform.OS !== "web") {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) throw new Error("Camera permission is off. Allow camera access in your device settings, or choose a photo from your gallery.");
  }
  // Native-only allowsEditing is deliberately OFF. Our editor works on web too
  // and does not force iOS covers into the native picker's square crop.
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], allowsEditing: false, quality: 1 };
  const result = source === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  requireUploadSession(revision);
  if (result.canceled) return null;
  const profile=kind==="avatar"||kind==="cover";
  const image=result.assets[0];
  if(!image)throw new Error("Choose another photo.");
  let prepared=await prepareJpeg(image,profile?1600:1280,profile ? 0.95 : 0.82);
  requireUploadSession(revision);
  if (kind === "avatar" || kind === "cover" || kind === "post" || kind === "product") {
    const edited = await requestPhotoEdit(crop ?? kind, prepared);
    if (!edited) return null;
    prepared = edited;
  }
  requireUploadSession(revision);
  return { ...prepared, name: `${kind}.jpg`, type: "image/jpeg", ownerRevision:revision };
}

async function upload(kind: UploadKind | "message", file: { uri: string; name: string; type: string; resumeKey?:string|undefined }, revision=getDeviceCacheRevision(), onProgress:(ratio:number)=>void=()=>{}, onStage?:(stage: UploadStage)=>void): Promise<UploadedFile> {
  requireUploadSession(revision);
  if(kind==='post'&&file.type.startsWith('video/')){
    onStage?.('Starting upload');
    // The authenticated account already scopes the resume key. The API
    // independently authorizes each operation using the session token.
    const owner=currentDeviceCacheOwner?.() || (await api<{profile:{id:string}}>('/v1/student/me')).profile.id;
    requireUploadSession(revision);
    const id=await uploadMessageFile(owner,{uri:file.uri,name:file.name,mimeType:file.type,...(file.resumeKey ? {localId:file.resumeKey} : {})},onProgress,'post',undefined,undefined,onStage);
    requireUploadSession(revision);
    invalidateApiReads(["/v1/student/feed", "/v1/student/home"]);return {id,url:`${currentApiUrl()}/v1/media/${id}`,kind:'post',private:false};
  }
  const limit = (kind==="notification-sound"?2:kind==="message"||kind==="resource"&&file.type.startsWith("image/")?8:10)*1024*1024;
  const body = await withRequestDeadline(async (signal):Promise<Blob|ArrayBuffer>=>{
    if (Platform.OS === "web") {
      const response = await fetch(file.uri,{signal});
      if(!response.ok)throw new Error("The selected file could not be read. Choose it again.");
      return response.blob();
    }
    const { File } = await import("expo-file-system");
    const nativeFile=new File(file.uri);
    if(!nativeFile.exists)throw new Error("The selected file could not be read. Choose it again.");
    if(nativeFile.size>limit)throw new Error(`Choose a file up to ${limit/1024/1024} MB.`);
    return nativeFile.arrayBuffer();
  },20000);
  const byteCount=body instanceof ArrayBuffer?body.byteLength:body.size;
  requireUploadSession(revision);
  if (!byteCount) throw new Error("The file appears to be empty. Choose it again.");
  if (byteCount > limit) throw new Error(`Choose a file smaller than ${limit / 1024 / 1024} MB.`);
  // Raw bytes avoid incompatible native/browser FormData implementations and
  // the extra multipart copy for videos. The server verifies the actual bytes.
  const timeoutMs = file.type.startsWith("video/") ? 180_000 : 60_000;
  let result: UploadedFile;
  try {
    onStage?.('Uploading');
    result = await api<UploadedFile>(`/v1/media?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(file.name)}`, {
      method: "POST", body, headers: { "Content-Type": file.type }, timeoutMs,
      ...(kind==="post" && file.type.startsWith("image/") ? {onUploadProgress:(value:number) => { if(value>=1) onStage?.('Checking file'); }} : {}),
    });
  } catch (caught) {
    // Production can temporarily lag the mobile client while guarded Worker
    // migrations are awaiting approval. The previous Worker only understands
    // multipart uploads and throws this generic 500 before reading any bytes.
    if (!(caught instanceof ApiError && caught.status === 500 && caught.code === "INTERNAL_ERROR" && caught.message === "The service could not complete this request.")) throw caught;
    requireUploadSession(revision);
    const form = new FormData();
    form.append("kind", kind);
    if(Platform.OS==="web")form.append("file",body as Blob,file.name);
    else form.append("file",{uri:file.uri,name:file.name,type:file.type} as unknown as Blob);
    result = await api<UploadedFile>("/v1/media", { method: "POST", body: form, timeoutMs });
  }
  if (!result?.id || !result.url || result.kind !== kind) throw new Error("The upload returned an incomplete response. Refresh before trying again.");
  requireUploadSession(revision);
  // A profile read may have started while the upload was running. Invalidate
  // again after the write, so an old cached profile cannot undo the new photo.
  invalidateApiReads(kind === "avatar" || kind === "cover" ? ["/v1/student/me", "/v1/people"] : kind === "product" ? ["/v1/agents", "/v1/student/store"] : kind === "post" ? ["/v1/student/feed", "/v1/student/home"] : []);
  return result;
}
/** A prepared story is one small JPEG. Use the private, single-request
 * uploader instead of starting a resumable large-message session. */
export async function uploadStoryPhoto(uri: string, revision: number): Promise<string> {
  const result = await upload("message", { uri, name: "story.jpg", type: "image/jpeg" }, revision);
  if (!result.private) throw new Error("Couldn’t verify the photo’s privacy. Choose it again.");
  return result.id;
}
export async function uploadPreparedPhoto(kind: PhotoKind, photo: PreparedPhoto): Promise<UploadedFile> {
  requireUploadSession(photo.ownerRevision??getDeviceCacheRevision());
  return upload(kind, photo, photo.ownerRevision);
}
/** Learning covers use the same public media category as product photos, with a portrait crop. */
export async function pickLearningCover() {
  const photo = await pickPhoto("product", "library", "material");
  return photo ? uploadPreparedPhoto("product", photo) : null;
}
export async function pickAndUpload(kind: UploadKind, source: PhotoSource = "library"): Promise<UploadedFile | null> {
  const revision=getDeviceCacheRevision();
  if(kind==="map-capture")throw new Error("Open Campus capture to submit camera and GPS evidence.");
  if (kind === "notification-sound") {
    const result = await DocumentPicker.getDocumentAsync({ type: ["audio/mpeg", "audio/wav"], copyToCacheDirectory: true, multiple: false });
    if (result.canceled) return null;
    requireUploadSession(revision);
    const file = result.assets[0];
    if (!file) return null;
    if ((file.size ?? 0) > 2 * 1024 * 1024) throw new Error("Choose an MP3 or WAV sound smaller than 2 MB.");
    const type = file.mimeType === "audio/wav" || file.name.toLowerCase().endsWith(".wav") ? "audio/wav" : "audio/mpeg";
    return upload(kind, { uri: file.uri, name: file.name, type },revision);
  }
  if (kind === "resource" || kind === "kyc" || kind === "support") {
    const result = await DocumentPicker.getDocumentAsync({ type: ["image/jpeg", "image/png", "image/webp", "application/pdf"], copyToCacheDirectory: true });
    if (result.canceled) return null;
    requireUploadSession(revision);
    const file = result.assets[0];
    if (!file) return null;
    if ((file.size ?? 0) > 10 * 1024 * 1024) throw new Error("Choose a file smaller than 10 MB.");
    return upload(kind, { uri: file.uri, name: file.name, type: file.mimeType ?? "application/pdf" },revision);
  }
  const photo = await pickPhoto(kind, source);
  if (!photo) return null;
  requireUploadSession(revision);
  // A successful upload already has a verified type and media ID. A later
  // preview download can fail independently and must not duplicate the write.
  return uploadPreparedPhoto(kind, photo);
}

export type StagedAttachment = { uri?: string | undefined; name: string; type: string; size?: number | undefined; mediaId?: string | undefined; sourceText?: string | undefined; ownerRevision?: number };
/** Selection is local. Nothing is uploaded until Send/Upload is explicitly tapped. */
export async function pickAttachment(): Promise<StagedAttachment | null> {
  const revision=getDeviceCacheRevision();
  const result=await DocumentPicker.getDocumentAsync({type:["image/jpeg","image/png","image/webp","application/pdf","text/plain"],copyToCacheDirectory:true,multiple:false});
  requireUploadSession(revision);
  if(result.canceled) return null;
  const file=result.assets[0]; if(!file) return null;
  if((file.size ?? 0)>100*1024*1024) throw new Error("Kira accepts documents up to 100 MB. Compress this file before attaching it.");
  const inferred=({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', txt: 'text/plain', pdf: 'application/pdf' }[file.name.toLowerCase().split('.').pop() ?? '']);
  const type=file.mimeType && !['application/octet-stream','binary/octet-stream'].includes(file.mimeType) ? file.mimeType : inferred ?? 'application/octet-stream';
  if (!["image/jpeg", "image/png", "image/webp", "application/pdf", "text/plain"].includes(type)) throw new Error("Choose a JPEG, PNG, WebP, PDF or text file.");
  if (type.startsWith("image/") && (file.size ?? 0) > 8 * 1024 * 1024) throw new Error("Choose an image smaller than 8 MB.");
  return {uri:file.uri,name:file.name,type,size:file.size,ownerRevision:revision};
}
export async function uploadAttachment(file: StagedAttachment, userId: string, query = '', tier = 'standard', onProgress: (fraction: number) => void = () => undefined, options: { privateScan?: boolean; onReadProgress?: (label:string)=>void; onStage?: (stage: ImportStage) => void; onUploaded?: (file: StagedAttachment) => void; signal?: AbortSignal } = {}): Promise<StagedAttachment> {
  const revision=getDeviceCacheRevision();requireUploadSession(file.ownerRevision??revision);
  if(options.signal?.aborted)throw options.signal.reason??new Error('Upload cancelled');
  let mediaId=file.mediaId;
  if(!mediaId){
    if(!file.uri) throw new Error("Please reattach this file. Your message is still here.");
    options.onStage?.("uploading");
    mediaId=await uploadMessageFile(userId,{uri:file.uri,name:file.name,mimeType:file.type},onProgress,'resource',undefined,options.signal);
    requireUploadSession(revision);
    options.onUploaded?.({ ...file, mediaId });
    options.onStage?.("uploaded");
  }
  requireUploadSession(revision);
  if(options.signal?.aborted)throw options.signal.reason??new Error('Upload cancelled');
  if(['application/pdf','text/plain'].includes(file.type)){
    // Small documents can be read by the Worker, including scanned PDFs.
    // A web reader outage should not prevent an already uploaded file being sent.
    if (file.type === 'text/plain' && (file.size ?? Number.MAX_SAFE_INTEGER) <= 16 * 1024 * 1024) return { ...file, mediaId };
    options.onStage?.("reading");
    const sourceText=file.sourceText??await readUploadedDocument(mediaId,file.name,file.type,query,tier,options.signal,options.onReadProgress, options.privateScan);
    requireUploadSession(revision);
    return {...file,mediaId,sourceText};
  }
  return {...file,mediaId};
}

export type PostMedia = {
  resumeKey?: string | undefined;
  prepared?: boolean | undefined;
  ownerRevision?: number | undefined;
  uri: string;
  name: string;
  type: string;
  durationMs?: number | undefined;
  width?: number | undefined;
  height?: number | undefined;
  original?: PhotoDimensions | undefined;
};

async function preparePostImageAsset(
  asset: ImagePicker.ImagePickerAsset,
  editImmediately: boolean,
): Promise<PostMedia | null> {
  const prepared = await prepareJpeg(asset,1280,0.82);
  const output = editImmediately
    ? await requestPhotoEdit("post", prepared)
    : prepared;
  if (!output) return null;
  return {
    uri: output.uri,
    name: "post.jpg",
    type: "image/jpeg",
    width: output.width,
    height: output.height,
    original: prepared,
  };
}

async function preparePostVideoAsset(
  asset: ImagePicker.ImagePickerAsset,
): Promise<PostMedia | null> {
  if ((asset.fileSize ?? 0) > 100 * 1024 * 1024)
    throw new Error(
      "Choose a source video smaller than 100 MB, then trim it before posting.",
    );
  const type =
    asset.mimeType ??
    (asset.uri.toLowerCase().endsWith(".mp4")
      ? "video/mp4"
      : "video/quicktime");
  const durationMs = await getPostVideoDurationMs(
    asset.uri,
    asset.duration ?? undefined,
  );
  const clip = {
    uri: asset.uri,
    name: asset.fileName ?? "post-video.mp4",
    type,
    durationMs,
    maxDurationMs: feedVideoLimitMs,
    ...await videoDimensions(asset.uri, { width: asset.width, height: asset.height }),
  };
  // The composer already offers Edit. Open it automatically only when the
  // chosen clip requires a cut or conversion to fit the upload contract.
  return durationMs <= feedVideoLimitMs && (type === "video/mp4" || type === "video/webm") ? clip : requestVideoEdit(clip);
}

export async function pickPostMedia(
  source: PhotoSource = "library",
): Promise<PostMedia | null> {
  const revision=getDeviceCacheRevision();
  if (source === "camera") {
    const photo = await pickPhoto("post", "camera");
    return photo
      ? {
          ownerRevision:revision,
          uri: photo.uri,
          name: photo.name,
          type: photo.type,
          width: photo.width,
          height: photo.height,
        }
      : null;
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsEditing: false,
    quality: 1,
  });
  if (result.canceled || !result.assets[0]) return null;
  const asset = result.assets[0];
  requireUploadSession(revision);
  const media=asset.type==="video"?await preparePostVideoAsset(asset):await preparePostImageAsset(asset,true);
  requireUploadSession(revision);
  return media?{...media,ownerRevision:revision}:null;
}

// Consume picker order, never completion order. Preparation is serial to
// bound native memory and present at most one trim editor at a time.
export async function pickPostMediaBatch(limit = 5): Promise<PostMedia[]> {
  const revision=getDeviceCacheRevision();
  const selectionLimit = Math.max(1, Math.min(5, Math.trunc(limit)));
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    allowsEditing: false,
    allowsMultipleSelection: true,
    orderedSelection: true,
    selectionLimit,
    quality: 1,
  });
  if (result.canceled) return [];

  requireUploadSession(revision);
  const assets = result.assets.slice(0, selectionLimit);
  if (!assets.length) return [];
  if (!feedMediaV2 && assets.length > 1 && assets.some(item => item.type === 'video'))
    throw new Error("Choose a single video or up to five photos.");
  const prepared: PostMedia[] = [];
  for (const asset of assets) {
    const item = asset.type === "video" || asset.mimeType?.startsWith("video/")
      ? await preparePostVideoAsset(asset)
      : await preparePostImageAsset(asset, false);
    requireUploadSession(revision);
    if (item) prepared.push({...item,ownerRevision:revision});
  }
  return prepared;
}

export async function editPostMedia(
  file: PostMedia,
): Promise<PostMedia | null> {
  const revision=file.ownerRevision??getDeviceCacheRevision();
  requireUploadSession(revision);
  if (file.type.startsWith("video/")) {
    const durationMs =
      file.durationMs ?? (await getPostVideoDurationMs(file.uri));
    const video=await requestVideoEdit({
      uri: file.uri,
      name: file.name,
      type: file.type,
      durationMs,
      maxDurationMs: feedVideoLimitMs,
      ...await videoDimensions(file.uri, file),
    });
    requireUploadSession(revision);
    return video && video.uri !== file.uri ? { ...video, ownerRevision: revision } : null;
  }

  if (!file.width || !file.height)
    throw new Error("This photo can no longer be edited. Replace it and try again.");
  const original = file.original ?? { uri: file.uri, width: file.width, height: file.height };
  const edited = await requestPhotoEdit("post", original);
  requireUploadSession(revision);
  if (!edited) return null;
  return {
    ...file,
    ownerRevision:revision,
    original,
    uri: edited.uri,
    name: "post.jpg",
    type: "image/jpeg",
    width: edited.width,
    height: edited.height,
  };
}

export async function uploadPostMedia(
  file: PostMedia,
  onProgress?:(ratio:number)=>void,
  onStage?:(stage:UploadStage)=>void,
  onPrepared?:(prepared:PostMedia)=>void,
): Promise<UploadedFile> {
  const revision=file.ownerRevision??getDeviceCacheRevision();
  requireUploadSession(revision);
  const video = file.type.startsWith("video/");
  onStage?.(video ? "Preparing video" : "Preparing file");
  const duration = video ? file.durationMs ?? await getPostVideoDurationMs(file.uri) : 0;
  if (video && (!Number.isFinite(duration) || duration <= 0)) throw Error("Choose a playable video.");
  if (duration > feedVideoLimitMs) throw Error(feedMediaV2 ? "Video exceeds five minutes. Trim it to 5:00 or less." : "Trim your video to 90 seconds.");
  const uri = file.type==="video/mp4" && !file.prepared ? await compactPostVideo(file,feedVideoLimitMs) : file.uri;
  requireUploadSession(revision);
  const prepared={...file,uri,prepared:true,resumeKey:file.resumeKey??uri};
  onPrepared?.(prepared);
  const result=await upload("post", prepared, revision,onProgress,onStage);
  onProgress?.(1);
  return result;
}

export async function uploadCapturedMapPhoto(file:{uri:string;name:string;type:string}){return upload("map-capture",file);}
