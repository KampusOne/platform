import {storageEnabled} from '../lib/storage-env';
import { afterAnswer } from "../lib/after-answer";
import {signedUploadPart,listUploadParts,signedPlayback} from '../lib/direct-storage';
import {reserveTutorialVideo} from '../lib/tutorial-storage';
import {verifyPostVideo} from '../lib/video-duration';
import { Hono } from "hono";
import { decodeAIText } from "../lib/ai-document";
import { sql } from "drizzle-orm";
import { mayReviewFile } from "../lib/content-files";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { byteRange } from "../lib/http-range";
import { lessonBody, lessonFile, lessonSize, playingLesson, prepareLessons, rememberPlaying } from "../lib/lesson-files";
import { currentUser, requireAuth } from "../middleware/auth";
import { id, input } from "../lib/input";
import {z} from '@kampusone/contracts';
import { adminAccess, resolveAdminScope } from "../lib/admin-access";
import { recordAudit } from "../lib/audit";
import {requireAdminWorkspace}from'../lib/admin-workspace';
import { purchasedMaterialAccess } from '../lib/material-commerce';
import { soundFile } from "../lib/sound-file";
import type { Bindings, Variables } from "../types";
import { SignJWT, jwtVerify } from "jose";
import { findUserById, toAuthenticatedUser } from "../services/sessions";
import type { AuthenticatedUser } from "../types";
type Media = {
  id: string;
  owner_user_id: string;
  institution_id: string | null;
  kind: string;
  object_key: string;
  content_type: string;
};
function mediaKey(env: Bindings) {
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32)
    throw new AppError(
      503,
      "PROVIDER_UNAVAILABLE",
      "Secure file access is unavailable.",
    );
  return new TextEncoder().encode(env.JWT_SECRET);
}
export async function canReadMedia(env: Bindings, user: AuthenticatedUser, media: Media) {
  if(media.kind==='operations-document'){
    await requireAdminWorkspace(env);
    const scope=await resolveAdminScope(env,user,media.institution_id??undefined,'documents.view');
    if(scope!==null&&scope!==media.institution_id)throw new AppError(403,'FORBIDDEN','This document is outside your university scope.');
    if(!firstRow(await database(env).execute(sql`select id from app_private.operations_documents where media_id=${media.id}::uuid and institution_id is not distinct from ${media.institution_id}::uuid and archived_at is null`)))throw new AppError(404,'NOT_FOUND','This operations document is unavailable.');
    return;
  }
  if (user.id === media.owner_user_id) return;
  if(media.kind==='map-capture'){
    if(firstRow(await database(env).execute(sql`select p.id from public.campus_place_media p join public.institution_campuses c on c.id=p.campus_id where p.media_id=${media.id}::uuid and p.institution_id=${media.institution_id}::uuid and p.moderation_state='APPROVED' and c.status='PUBLISHED'`)))return;
    try{await resolveAdminScope(env,user,media.institution_id??undefined,'universities.manage');return;}catch{throw new AppError(403,'FORBIDDEN','This map capture is awaiting review or belongs to another campus.');}
  }
  if (media.kind === "message") {
    const allowed = firstRow(
      await database(env).execute(sql`
        select m.id
        from public.direct_messages m
        join public.direct_threads t on t.id=m.thread_id
        where m.media_id=${media.id}::uuid
          and t.status='ACCEPTED'
          and ${user.id}::uuid in(t.initiator_id,t.recipient_id)
          and not exists(
            select 1 from public.user_blocks b
            where (b.blocker_id=t.initiator_id and b.blocked_id=t.recipient_id)
               or (b.blocker_id=t.recipient_id and b.blocked_id=t.initiator_id)
          )
        limit 1
      `),
    );
    if (allowed) return;
    if (user.universityId && media.institution_id === user.universityId) {
      const circleFile = firstRow(await database(env).execute(sql`
        select g.id from app_private.circles g
        join app_private.circle_members m on m.circle_id=g.id and m.state='joined' and m.user_id=${user.id}::uuid
        where g.institution_id=${user.universityId}::uuid
          and not exists(select 1 from public.user_blocks b
            where (b.blocker_id=m.user_id and b.blocked_id=${media.owner_user_id}::uuid)
               or (b.blocked_id=m.user_id and b.blocker_id=${media.owner_user_id}::uuid))
          and ((g.private and g.owner=${media.owner_user_id}::uuid and ${media.id}::uuid in (g.avatar_media_id,g.cover_media_id))
            or exists(select 1 from app_private.circle_messages a
              where a.circle_id=g.id and a.author=${media.owner_user_id}::uuid and a.media_id=${media.id}::uuid and a.deleted_at is null
                and not exists(select 1 from app_private.circle_hidden h where h.message_id=a.id and h.user_id=m.user_id)))
        union all
        select p.group_id from public.student_group_posts p
        join public.student_group_members m on m.group_id=p.group_id and m.institution_id=p.institution_id and m.user_id=${user.id}::uuid
        where p.institution_id=${user.universityId}::uuid and p.media_id=${media.id}::uuid and p.author_user_id=${media.owner_user_id}::uuid
        and not exists(select 1 from app_private.student_group_hidden h where h.post_id=p.id and h.user_id=m.user_id)
        and not exists(select 1 from public.user_blocks b where (b.blocker_id=m.user_id and b.blocked_id=p.author_user_id) or (b.blocked_id=m.user_id and b.blocker_id=p.author_user_id))
        limit 1
      `));
      if (circleFile) return;
    }
    throw new AppError(
      403,
      "FORBIDDEN",
      "This conversation file is unavailable.",
    );
  }
  if(media.kind==='kyc'){
    const trusted=firstRow(await database(env).execute<{institution_id:string}>(sql`select i.institution_id from app_private.trusted_vendor_intakes t join app_private.trusted_vendor_invites i on i.id=t.invite_id where t.document_media_id=${media.id}::uuid limit 1`));
    if(trusted){
      try{const scope=await resolveAdminScope(env,user,trusted.institution_id,'agents.review');if(scope===null||scope===trusted.institution_id)return;}
      catch(error){if(!(error instanceof AppError)||error.status!==403)throw error;}
    }
  }
  const permission=media.kind==='kyc'?'agents.verify':media.kind==='support'?'support.view':'content.view';
  const access=await adminAccess(env,user);
  if(access.permissions.includes(permission)){
    try {
      const scope=await resolveAdminScope(env,user,media.institution_id??undefined,permission);
      if(scope===null||scope===media.institution_id)return;
    } catch(error) {if(!(error instanceof AppError)||error.status!==403)throw error;}
  }
  if (media.kind === "resource" && user.universityId === media.institution_id) {
    if(await purchasedMaterialAccess(env,user,media.id))return;
    const playlist=firstRow(await database(env).execute(sql`select r.id from public.tutorial_resources r join public.agent_profiles a on a.id=r.tutor_profile_id where r.university_id=${user.universityId}::uuid and r.deleted_at is null and r.status='PUBLISHED' and a.status='ACTIVE' and not exists(select 1 from public.user_blocks b where(b.blocker_id=${user.id}::uuid and b.blocked_id=a.user_id)or(b.blocked_id=${user.id}::uuid and b.blocker_id=a.user_id)) and exists(select 1 from jsonb_array_elements(r.parts) part where part->>'mediaId'=${media.id}) and (r.access_model='FREE' or exists(select 1 from app_private.tutorial_material_purchases p where p.resource_id=r.id and p.student_user_id=${user.id}::uuid and p.status='PAID')) limit 1`));
    if(playlist)return;
    const resource = firstRow(
      await database(env).execute(
        sql`select r.id from public.tutorial_resources r join public.agent_profiles a on a.id=r.tutor_profile_id and a.status='ACTIVE' where not exists(select 1 from public.user_blocks b where(b.blocker_id=${user.id}::uuid and b.blocked_id=a.user_id)or(b.blocked_id=${user.id}::uuid and b.blocker_id=a.user_id)) and r.media_object_id=${media.id}::uuid and r.university_id=${user.universityId}::uuid and r.deleted_at is null and r.status='PUBLISHED' and (r.access_model='FREE' or(r.access_model='BOOKING_INCLUDED' and r.listing_id is not null and exists(select 1 from public.tutorial_bookings b where b.listing_id=r.listing_id and b.student_user_id=${user.id}::uuid and b.status in ('CONFIRMED','COMPLETED')))) limit 1`,
      ),
    );
    if (resource) return;
  }
  throw new AppError(403, "FORBIDDEN", "You do not have access to this file.");
}
export const mediaRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();
const privateKinds = new Set(["kyc", "support", "resource", "message","operations-document","map-capture"]);
const uploadKinds = new Set(["avatar", "cover", "product", "post", "resource", "kyc", "support", "notification-sound", "message","operations-document","map-capture"]);
const standardUploadLimit = 10 * 1024 * 1024;
const postVideoUploadLimit = 50 * 1024 * 1024;
/** Licensed songs for stories. Only staff who manage every school may add them. */
const songUploadLimit = 25 * 1024 * 1024;
type StreamableMedia = Media & { size_bytes: number; hidden?: boolean };
const publicRangeMetadata = new Map<string, { expires: number; media: StreamableMedia }>();
const publicRangeMetadataTtl = 5 * 60_000;
function readPublicRangeMetadata(mediaId: string): StreamableMedia | undefined {
  const cached = publicRangeMetadata.get(mediaId);
  if (!cached) return undefined;
  if (cached.expires <= Date.now()) {
    publicRangeMetadata.delete(mediaId);
    return undefined;
  }
  return cached.media;
}
function rememberPublicRangeMetadata(media: StreamableMedia) {
  publicRangeMetadata.delete(media.id);
  publicRangeMetadata.set(media.id, { expires: Date.now() + publicRangeMetadataTtl, media });
  while (publicRangeMetadata.size > 256) {
    const oldest = publicRangeMetadata.keys().next().value as string | undefined;
    if (!oldest) break;
    publicRangeMetadata.delete(oldest);
  }
}
function uploadTooLargeMessage(kind: string, mime: string | null | undefined) {
  if (mime?.startsWith("video/") && ["post", "message"].includes(kind)) {
    return "Videos can be up to 50 MB. Trim or choose a smaller video.";
  }
  return "Choose a file smaller than 10 MB.";
}

const openXmlDocumentMimes = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.presentation",
]);
const legacyDocumentMimes = new Set([
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
]);
const textDocumentMimes = new Set(["text/plain", "text/csv", "application/rtf", "text/rtf"]);

function documentMimeFromName(name: string) {
  const lower = name.toLowerCase();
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
  return "";
}

function looksLikeUtf8Text(bytes: Uint8Array) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes,{stream:true});
    return !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text);
  } catch {
    return false;
  }
}
// GIFs are private chat attachments. Do not extend public post or avatar types.
function messageGif(bytes: Uint8Array) {
  if (bytes.length < 14 || !["GIF87a", "GIF89a"].includes(String.fromCharCode(...bytes.subarray(0, 6)))) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(6, true), height = view.getUint16(8, true);
  return width && height && width * height <= 16_777_216 ? "image/gif" : null;
}
export function verifiedMessageMime(bytes:Uint8Array,declaredMime:string,originalName:string){
 const detected=detectedMime(bytes) ?? messageGif(bytes);if(detected)return detected;
 const inferred=openXmlDocumentMimes.has(declaredMime)||legacyDocumentMimes.has(declaredMime)||textDocumentMimes.has(declaredMime)?declaredMime:documentMimeFromName(originalName);
 const zip=bytes[0]===0x50&&bytes[1]===0x4b&&[0x03,0x05,0x07].includes(bytes[2]??-1);
 const compound=[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1].every((v,i)=>bytes[i]===v);
 if(openXmlDocumentMimes.has(inferred)&&zip)return inferred;
 if(legacyDocumentMimes.has(inferred)&&compound)return inferred;
 if(inferred==='application/rtf'||inferred==='text/rtf')return new TextDecoder().decode(bytes.slice(0,64)).trimStart().startsWith('{\\rtf')?inferred:null;
 if(textDocumentMimes.has(inferred)&&looksLikeUtf8Text(bytes))return inferred;
 return null;
}
const messageChunkBytes=5*1024*1024;
type UploadSession={id:string;upload_kind:'message'|'resource'|'tutorial'|'post';transport:'proxy'|'direct';object_key:string;multipart_id:string;original_name:string;declared_type:string;content_type:string|null;expected_bytes:number;parts:Record<string,{etag:string;size:number}>;status:string;media_id:string|null;institution_id:string|null};
async function uploadSession(env:Bindings,user:AuthenticatedUser,sessionId:string){
 // An upload belongs to one account at one school. A finished receipt stays readable so a retry can confirm it.
 const session=firstRow(await database(env).execute<UploadSession>(sql`
  select * from app_private.media_upload_sessions
  where id=${sessionId}::uuid and owner_user_id=${user.id}::uuid
   and institution_id is not distinct from ${user.universityId}::uuid
   and (expires_at>now() or status='COMPLETE')`));
 if(!session)throw new AppError(404,'NOT_FOUND','This upload expired. Choose the file again.');
 if(!env.PRIVATE_BUCKET)throw new AppError(503,'PROVIDER_UNAVAILABLE','Private uploads are temporarily unavailable.');
 return session;
}
const resourceMimes=['application/pdf','text/plain','image/jpeg','image/png','image/webp','audio/mpeg','audio/wav','audio/mp4'];
/** The declared type is a hint. The first bytes decide what the file is. */
function inspectUpload(session:UploadSession,bytes:Uint8Array){
 const mime=verifiedMessageMime(bytes,session.declared_type,session.original_name);
 if(!mime)throw new AppError(400,'BAD_REQUEST','Use a supported picture, video, voice note or document.');
 if(session.upload_kind==='resource'){
  if(!resourceMimes.includes(mime))throw new AppError(400,'BAD_REQUEST','Choose a readable document, audio file or image.');
  if(mime.startsWith('image/')&&Number(session.expected_bytes)>8*1024*1024)throw new AppError(413,'BAD_REQUEST','Choose an image up to 8 MB.');
 }
 if(['post','tutorial'].includes(session.upload_kind)&&!['video/mp4','video/webm'].includes(mime))throw new AppError(400,'BAD_REQUEST','Choose a readable MP4 or WebM video.');
 return mime;
}
/** Checks the assembled object itself, for proxied and direct uploads. A rejected file is removed. */
async function verifyStoredUpload(env:Bindings,session:UploadSession,size:number){
 const bucket=env.PRIVATE_BUCKET!;
 const read=async(offset:number,length:number)=>{
  const object=await bucket.get(session.object_key,{range:{offset,length}});
  if(!object||object.size!==size)throw new AppError(503,'PROVIDER_UNAVAILABLE','Storage has not finished this file. Retry to resume.');
  const bytes=new Uint8Array(await object.arrayBuffer());
  if(bytes.length!==length)throw new AppError(503,'PROVIDER_UNAVAILABLE','Couldn’t check the file. Retry to resume.');
  return bytes;
 };
 try{
  const head=await read(0,Math.min(size,512)),mime=inspectUpload(session,head);
  if(session.upload_kind==='post')await verifyPostVideo(mime,size,(offset,length)=>offset+length<=head.length?Promise.resolve(head.subarray(offset,offset+length)):read(offset,length));
  return mime;
 }catch(error){
  if(error instanceof AppError&&(error.status===400||error.status===413)&&firstRow(await database(env).execute(sql`
    update app_private.media_upload_sessions set status='ABORTED'
    where id=${session.id}::uuid and status='COMPLETING' and media_id is null
     and not exists(select 1 from public.media_objects where id=${session.id}::uuid)
    returning id`)))await bucket.delete(session.object_key);
  throw error;
 }
}
mediaRoutes.post('/message-uploads',requireAuth,async c=>{
 const user=currentUser(c),data=await input(c,z.object({uploadId:z.string().uuid(),name:z.string().trim().min(1).max(180),type:z.string().max(180),size:z.number().int().min(1).max(500*1024*1024),kind:z.enum(['message','resource','tutorial','post']).default('message')}).strict()),db=database(c.env);
 const existing=firstRow(await db.execute<UploadSession>(sql`
  select * from app_private.media_upload_sessions where id=${data.uploadId}::uuid
   and owner_user_id=${user.id}::uuid and (expires_at>now() or status='COMPLETE')`));
 if(existing){
  if(Number(existing.expected_bytes)!==data.size||existing.original_name!==data.name||existing.declared_type!==data.type||existing.institution_id!==user.universityId||existing.upload_kind!==data.kind||existing.status==='ABORTED')throw new AppError(409,'CONFLICT','This upload expired or belongs to another file or campus.');
  if(existing.transport==='direct'&&existing.status==='OPEN'&&storageEnabled(c.env)){
   const stored=await listUploadParts(c.env,existing.object_key,existing.multipart_id);
   existing.parts=Object.fromEntries(stored.map(part=>[String(part.partNumber),{etag:part.etag,size:part.size}]));
  }
  return c.json({id:existing.id,parts:existing.parts,status:existing.status,mediaId:existing.media_id,transport:existing.transport,chunkBytes:messageChunkBytes,parallelParts:true});
 }
 if(data.kind==='post'&&(data.size>50*1024*1024||!['video/mp4','video/webm'].includes(data.type)))throw new AppError(413,'BAD_REQUEST','Post videos must be MP4 or WebM and at most 50 MB.');
 if(data.kind==='tutorial'){
  if(!['video/mp4','video/webm'].includes(data.type))throw new AppError(400,'BAD_REQUEST','Choose an MP4 or WebM tutorial video.');
  const asset=await reserveTutorialVideo(c.env,{id:data.uploadId,user:user.id,institution:user.universityId,name:data.name,mime:data.type,size:data.size});
  if(asset.provider!=='R2')throw new AppError(409,'CONFLICT','Resume this video through its Bunny Stream upload.');
 }
 if(data.kind==='resource'&&(data.size>100*1024*1024||!['application/pdf','text/plain','image/jpeg','image/png','image/webp','audio/mpeg','audio/wav','audio/mp4'].includes(data.type)||data.type.startsWith('image/')&&data.size>8*1024*1024))throw new AppError(413,'BAD_REQUEST','Choose a PDF or text document up to 100 MB, or an image up to 8 MB. Compress larger files first.');
 if(!c.env.PRIVATE_BUCKET)throw new AppError(503,'PROVIDER_UNAVAILABLE','Private uploads are temporarily unavailable.');
 const allowance=firstRow(await db.execute<{allowed:boolean}>(sql`select app_private.consume_request_rate_limit('MESSAGE_LARGE_UPLOAD',${user.id},12,3600,3600) allowed`));if(!allowance?.allowed)throw new AppError(429,'RATE_LIMITED','Your upload allowance is reached. Retry later; your message is saved.');
 const transport=storageEnabled(c.env)?'direct':'proxy',key=`${data.kind==='post'?'post-direct/'+transport:(transport==='direct'?'direct/':'')+data.kind}/${user.id}/${data.uploadId}`,multipart=await c.env.PRIVATE_BUCKET.createMultipartUpload(key,{httpMetadata:{contentType:data.type||'application/octet-stream'},customMetadata:{owner:user.id,uploadId:data.uploadId}});
 let reserved:UploadSession|undefined;
 try{reserved=firstRow(await db.execute<UploadSession>(sql`select * from app_private.reserve_private_upload(${data.uploadId}::uuid,${user.id}::uuid,${user.universityId}::uuid,${key},${multipart.uploadId},${data.name},${data.type},${data.size},${data.kind})`));if(!reserved)throw new Error('Upload reservation was not saved.');}catch(error){await multipart.abort();if(error instanceof Error&&error.message.includes('UPLOAD_ALLOWANCE_EXHAUSTED'))throw new AppError(429,'RATE_LIMITED','Your daily file allowance is reached. Retry later; your message is saved.');if(error instanceof Error&&error.message.includes('UPLOAD_SESSION_CONFLICT'))throw new AppError(409,'CONFLICT','This upload belongs to another file or campus. Choose the file again.');throw error;}
 if(reserved.multipart_id!==multipart.uploadId){await multipart.abort();return c.json({id:reserved.id,parts:reserved.parts,status:reserved.status,mediaId:reserved.media_id,transport:reserved.transport,chunkBytes:messageChunkBytes,parallelParts:true});}
 return c.json({id:data.uploadId,parts:{},status:'OPEN',mediaId:null,transport,chunkBytes:messageChunkBytes,parallelParts:true},201);
});
mediaRoutes.post('/message-uploads/:id/parts/:part/url',requireAuth,async c=>{
 const session=await uploadSession(c.env,currentUser(c),id(c.req.param('id'))),part=Number(c.req.param('part')),count=Math.ceil(Number(session.expected_bytes)/messageChunkBytes);
 if(!storageEnabled(c.env)||session.transport!=='direct')throw new AppError(503,'PROVIDER_UNAVAILABLE','Direct storage is paused. Resume after it is enabled again.');
 if(session.status!=='OPEN'||!Number.isInteger(part)||part<1||part>count)throw new AppError(409,'CONFLICT','Refresh this upload before retrying.');
 c.header('Cache-Control','private, no-store');return c.json(await signedUploadPart(c.env,session.object_key,session.multipart_id,part,part===count?Number(session.expected_bytes)-(part-1)*messageChunkBytes:messageChunkBytes));
});
mediaRoutes.post('/message-uploads/:id/parts/:part/confirm',requireAuth,async c=>{
 const session=await uploadSession(c.env,currentUser(c),id(c.req.param('id'))),part=Number(c.req.param('part')),count=Math.ceil(Number(session.expected_bytes)/messageChunkBytes);
 if(session.transport!=='direct'||!storageEnabled(c.env)||session.status!=='OPEN'||!Number.isInteger(part)||part<1||part>count)throw new AppError(409,'CONFLICT','Refresh this upload before retrying.');
 // The browser's ETag is never trusted: verify size and ETag with R2 itself.
 const uploaded=(await listUploadParts(c.env,session.object_key,session.multipart_id)).find(p=>p.partNumber===part),expected=part===count?Number(session.expected_bytes)-(part-1)*messageChunkBytes:messageChunkBytes;
 if(!uploaded||uploaded.size!==expected)throw new AppError(409,'CONFLICT','Storage has not received the complete chunk. Retry it.');
 await database(c.env).execute(sql`update app_private.media_upload_sessions set parts=parts||jsonb_build_object(${String(part)}::text,${JSON.stringify({etag:uploaded.etag,size:uploaded.size})}::jsonb) where id=${session.id}::uuid and status='OPEN'`);
 return c.json({part,size:uploaded.size});
});
mediaRoutes.put('/message-uploads/:id/parts/:part',requireAuth,async c=>{
 const user=currentUser(c),session=await uploadSession(c.env,user,id(c.req.param('id'))),part=Number(c.req.param('part')),count=Math.ceil(Number(session.expected_bytes)/messageChunkBytes);
 if(session.transport==='direct')throw new AppError(409,'CONFLICT','Use the direct storage URL for this file.');
 if(session.status!=='OPEN'||!Number.isInteger(part)||part<1||part>count)throw new AppError(409,'CONFLICT','Refresh this upload before retrying.');
 const expected=part===count?Number(session.expected_bytes)-(part-1)*messageChunkBytes:messageChunkBytes;
 if(Number(c.req.header('Content-Length')??expected)!==expected)throw new AppError(400,'BAD_REQUEST','Upload chunk has the wrong size.');
 const reader=c.req.raw.body?.getReader();if(!reader)throw new AppError(400,'BAD_REQUEST','Choose the file again.');const chunks:Uint8Array[]=[];let size=0;while(true){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>expected){await reader.cancel();throw new AppError(413,'BAD_REQUEST','Upload chunk is too large.');}chunks.push(next.value);}if(size!==expected)throw new AppError(400,'BAD_REQUEST','Upload chunk is incomplete. Retry this file.');
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 // Parts can arrive in parallel, so only the first one decides the type.
 const mime=part===1?inspectUpload(session,bytes):null;
 const multipart=c.env.PRIVATE_BUCKET!.resumeMultipartUpload(session.object_key,session.multipart_id),uploaded=await multipart.uploadPart(part,bytes);
 await database(c.env).execute(sql`update app_private.media_upload_sessions set parts=parts||jsonb_build_object(${String(part)}::text,${JSON.stringify({etag:uploaded.etag,size})}::jsonb),content_type=coalesce(content_type,${mime}) where id=${session.id}::uuid and status='OPEN'`);return c.json({part,etag:uploaded.etag,size});
});
mediaRoutes.post('/message-uploads/:id/complete',requireAuth,async c=>{
 const user=currentUser(c),session=await uploadSession(c.env,user,id(c.req.param('id'))),origin=(c.env.PUBLIC_API_ORIGIN??new URL(c.req.url).origin).replace(/\/$/,'');
 if(session.status==='COMPLETE'){
  if(session.upload_kind==='tutorial')await database(c.env).execute(sql`update app_private.tutorial_video_assets set media_id=${session.media_id}::uuid,state='READY',updated_at=now() where id=${session.id}::uuid and owner_user_id=${user.id}::uuid and media_id is null`);
  return c.json({id:session.media_id,url:`${origin}/v1/media/${session.media_id}`,kind:session.upload_kind==='tutorial'?'resource':session.upload_kind,private:session.upload_kind!=='post'});
 }
 if(!['OPEN','COMPLETING'].includes(session.status))throw new AppError(409,'CONFLICT','This upload was cancelled.');
 if(session.transport==='direct'&&!storageEnabled(c.env))throw new AppError(503,'PROVIDER_UNAVAILABLE','Direct storage is paused. Resume after it is enabled again.');
 if(session.transport==='direct'&&session.status==='OPEN'){
  const liveParts=await listUploadParts(c.env,session.object_key,session.multipart_id);
  session.parts=Object.fromEntries(liveParts.map(p=>[String(p.partNumber),{etag:p.etag,size:p.size}]));
 }
 const count=Math.ceil(Number(session.expected_bytes)/messageChunkBytes),parts=[];let total=0;for(let part=1;part<=count;part++){const saved=session.parts[String(part)];if(!saved)throw new AppError(409,'CONFLICT','Some chunks are missing. Retry the upload to resume.');const expected=part===count?Number(session.expected_bytes)-(part-1)*messageChunkBytes:messageChunkBytes;if(saved.size!==expected)throw new AppError(409,'CONFLICT','A chunk has the wrong size. Upload it again.');parts.push({partNumber:part,etag:saved.etag});total+=saved.size;}if(total!==Number(session.expected_bytes)||(session.transport!=='direct'&&!session.content_type))throw new AppError(409,'CONFLICT','The file is incomplete. Retry to resume.');
 if(session.status==='OPEN'&&!firstRow(await database(c.env).execute(sql`
  update app_private.media_upload_sessions set status='COMPLETING',parts=${JSON.stringify(session.parts)}::jsonb
  where id=${session.id}::uuid and status='OPEN' returning id`)))throw new AppError(503,'PROVIDER_UNAVAILABLE','The upload changed. Retry to check its receipt.');
 try{await c.env.PRIVATE_BUCKET!.resumeMultipartUpload(session.object_key,session.multipart_id).complete(parts);}catch(error){const head=await c.env.PRIVATE_BUCKET!.head(session.object_key);if(!head||head.size!==total)throw error;}
 session.content_type=await verifyStoredUpload(c.env,session,total);
 // Deterministic media ID plus a single SQL statement makes completion safe to retry.
 await database(c.env).execute(sql`with media as(insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values(${session.id}::uuid,${user.id}::uuid,${session.institution_id}::uuid,${session.upload_kind==='tutorial'?'resource':session.upload_kind},${session.object_key},${session.content_type},${total},${session.original_name}) on conflict(id) do nothing) update app_private.media_upload_sessions set status='COMPLETE',media_id=${session.id}::uuid,content_type=${session.content_type} where id=${session.id}::uuid`);
 if(session.upload_kind==='tutorial')await database(c.env).execute(sql`update app_private.tutorial_video_assets set media_id=${session.id}::uuid,state='READY',updated_at=now() where id=${session.id}::uuid and owner_user_id=${user.id}::uuid`);
 // A lesson without a list of its moments gets one straight away; a long one is finished by the minute job.
 if(['tutorial','resource'].includes(session.upload_kind)&&/mp4$/.test(session.content_type??''))afterAnswer(c,prepareLessons(c.env,session.id));
 return c.json({id:session.id,url:`${origin}/v1/media/${session.id}`,kind:session.upload_kind==='tutorial'?'resource':session.upload_kind,private:session.upload_kind!=='post'},201);
});
mediaRoutes.delete('/message-uploads/:id',requireAuth,async c=>{
 const session=await uploadSession(c.env,currentUser(c),id(c.req.param('id')));
 if(session.status==='ABORTED')return c.json({cancelled:true});
 if(!firstRow(await database(c.env).execute(sql`
  update app_private.media_upload_sessions set status='ABORTED'
  where id=${session.id}::uuid and status='OPEN' returning id`)))throw new AppError(409,'CONFLICT','This file is already being checked or uploaded.');
 await c.env.PRIVATE_BUCKET!.resumeMultipartUpload(session.object_key,session.multipart_id).abort();
 return c.json({cancelled:true});
});
export function detectedMime(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "image/jpeg";
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v))
    return "image/png";
  const head = new TextDecoder().decode(bytes.slice(0, 16));
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP")
    return "image/webp";
  if (head.startsWith("RIFF") && head.slice(8,12) === "WAVE") return "audio/wav";
  if (head.startsWith("ID3") || (bytes[0] === 0xff && ((bytes[1]??0) & 0xe0) === 0xe0)) return "audio/mpeg";
  if (head.startsWith("%PDF-")) return "application/pdf";
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const ebml = new TextDecoder().decode(bytes.slice(0, 256)).toLowerCase();
    if (ebml.includes("webm")) return "video/webm";
  }
  // ISO Base Media container: accept MP4 brands, not arbitrary ftyp/HEIC files.
  if (head.slice(4,8) === "ftyp" && head.slice(8,12) === "M4A ") return "audio/mp4";
  if (head.slice(4, 8) === "ftyp" && ["isom", "iso2", "mp41", "mp42", "avc1", "M4V ", "M4A "].includes(head.slice(8, 12))) return "video/mp4";
  return null;
}
mediaRoutes.post("/", requireAuth, async (c) => {
  const user = currentUser(c);
  const contentType = c.req.header("Content-Type") ?? "";
  const requestMime = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  const rawLargeVideoUpload =
    ["post", "message"].includes(String(c.req.query("kind") ?? "")) &&
    requestMime.startsWith("video/");
  const song = c.req.query("kind") === "resource" && c.req.query("use") === "song";
  if (song && (await resolveAdminScope(c.env, user, undefined, "content.manage")) !== null)
    throw new AppError(403, "FORBIDDEN", "Songs are shared by every school, so they need all-school access.");
  const requestLimit = rawLargeVideoUpload
    ? postVideoUploadLimit
    : song ? songUploadLimit : standardUploadLimit;
  if (Number(c.req.header("Content-Length") ?? 0) > requestLimit + 4096)
    throw new AppError(
      413,
      "BAD_REQUEST",
      uploadTooLargeMessage(String(c.req.query("kind") ?? ""), requestMime),
    );
  let kind = "";
  let originalName = "upload";
  let declaredMime = "";
  let bytes: ArrayBuffer;

  if (contentType.toLowerCase().startsWith("multipart/form-data")) {
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      throw new AppError(400, "BAD_REQUEST", "Choose the file again and retry the upload.");
    }
    const file = form.get("file");
    kind = String(form.get("kind") ?? "");
    if (!(file instanceof File))
      throw new AppError(400, "BAD_REQUEST", "Choose a file from your device.");
    originalName = file.name || "upload";
    declaredMime = (file.type.split(";")[0] ?? "").trim().toLowerCase();
    bytes = await file.arrayBuffer();
  } else {
    // Current native/web clients upload the original bytes directly to avoid
    // incompatible FormData implementations and unnecessary media copies.
    kind = String(c.req.query("kind") ?? "");
    originalName = String(c.req.query("name") ?? "upload").trim() || "upload";
    declaredMime = (contentType.split(";")[0] ?? "").trim().toLowerCase();
    bytes = await c.req.arrayBuffer();
  }

  if (!uploadKinds.has(kind))
    throw new AppError(400, "BAD_REQUEST", "Choose a file from your device.");
  let institution=user.universityId;
  if(kind==='map-capture'&&!firstRow(await database(c.env).execute(sql`select id from public.agent_profiles where user_id=${user.id}::uuid and university_id=${user.universityId}::uuid and status='ACTIVE' limit 1`)))throw new AppError(403,'FORBIDDEN','Map capture requires an approved campus agent account.');
  if(kind==='operations-document'){
    await requireAdminWorkspace(c.env);
    institution=await resolveAdminScope(c.env,user,c.req.query('universityId'),'documents.manage');
  }
  if (bytes.byteLength < 1)
    throw new AppError(400, "BAD_REQUEST", "Choose a file from your device.");

  const recent = await database(c.env).execute<{ allowed: boolean }>(
    sql`select app_private.consume_request_rate_limit('MEDIA_UPLOAD',${user.id},${user.operatorRoles.length ? 300 : 30},3600,3600) allowed`,
  );
  if (!firstRow(recent)?.allowed)
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Upload limit reached. Try again later.",
    );

  if (kind === "notification-sound") {
    // The same verified MP3/WAV media type is used by the admin catalogue and
    // by a student's private alarm choices. Publishing a sound to the campus
    // catalogue still requires notifications.manage in the notifications route.
    if (bytes.byteLength > 2 * 1024 * 1024)
      throw new AppError(400, "BAD_REQUEST", "Use an alarm sound smaller than 2 MB.");
  }

  const byteView = new Uint8Array(bytes);
  let mime = detectedMime(byteView) ?? (kind === "message" ? messageGif(byteView) : null);
  if (!mime && ["message","operations-document"].includes(kind)) {
    const inferredDocumentMime =
      openXmlDocumentMimes.has(declaredMime) || legacyDocumentMimes.has(declaredMime) || textDocumentMimes.has(declaredMime)
        ? declaredMime
        : documentMimeFromName(originalName);
    const zipSignature = byteView[0] === 0x50 && byteView[1] === 0x4b && [0x03, 0x05, 0x07].includes(byteView[2] ?? -1);
    const compoundSignature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((value, index) => byteView[index] === value);
    const headText = new TextDecoder().decode(byteView.slice(0, Math.min(byteView.length, 64)));

    if (openXmlDocumentMimes.has(inferredDocumentMime) && zipSignature) {
      mime = inferredDocumentMime;
    } else if (legacyDocumentMimes.has(inferredDocumentMime) && compoundSignature) {
      mime = inferredDocumentMime;
    } else if (textDocumentMimes.has(inferredDocumentMime)) {
      if ((inferredDocumentMime === "application/rtf" || inferredDocumentMime === "text/rtf") && headText.startsWith("{\\rtf")) {
        mime = "application/rtf";
      } else if (["text/plain", "text/csv"].includes(inferredDocumentMime) && looksLikeUtf8Text(byteView)) {
        mime = inferredDocumentMime;
      }
    }
  }
  if (!mime && kind === "resource" && (declaredMime === "text/plain" || originalName.toLowerCase().endsWith(".txt"))) {
    try {
      decodeAIText(byteView);
      mime = "text/plain";
    } catch {
      /* Binary, invalid encoding or oversized plain-text material. */
    }
  }
  if (
    kind === "message" &&
    declaredMime.startsWith("audio/") &&
    ["video/webm", "video/mp4"].includes(mime ?? "")
  ) {
    mime = mime === "video/webm" ? "audio/webm" : "audio/mp4";
  }
  if(kind==='map-capture'&&!mime?.startsWith('image/'))throw new AppError(400,'BAD_REQUEST','Capture a JPG, PNG or WebP campus photo.');
  if (song) {
    // A song is read to the end: many files called .mp3 are something else inside.
    const found = soundFile(byteView, originalName);
    if (!found.mime) throw new AppError(400, "BAD_REQUEST", found.problem);
    mime = found.mime;
  }
  const finalLimit =
    ["post", "message"].includes(kind) && mime?.startsWith("video/")
      ? postVideoUploadLimit
      // The database keeps M4A files at the ordinary limit.
      : song && mime !== "audio/mp4" ? songUploadLimit : standardUploadLimit;
  if (bytes.byteLength > finalLimit)
    throw new AppError(
      413,
      "BAD_REQUEST",
      uploadTooLargeMessage(kind, mime ?? declaredMime),
    );
  if (!mime || (kind === "notification-sound" ? !["audio/mpeg", "audio/wav"].includes(mime) : (mime.startsWith("audio/") && kind !== "message" && !song) || (["video/mp4", "video/webm"].includes(mime) ? !["post", "message"].includes(kind) : !privateKinds.has(kind) && !mime.startsWith("image/"))))
    throw new AppError(
      400,
      "BAD_REQUEST",
      "Use a JPG, PNG or WebP picture, an MP4/WebM video, audio, PDF, Word, Excel, PowerPoint, OpenDocument, text or CSV file.",
    );
  if (kind === "post" && mime.startsWith("video/"))
    await verifyPostVideo(mime, byteView.length, async (offset, length) => byteView.subarray(offset, offset + length));

  const bucket = privateKinds.has(kind) ? c.env.PRIVATE_BUCKET : c.env.MEDIA_BUCKET;
  if (!bucket)
    throw new AppError(
      503,
      "PROVIDER_UNAVAILABLE",
      "File storage is not connected yet.",
    );

  const mediaId = crypto.randomUUID();
  const key = `${user.id}/${kind}/${mediaId}`;
  await bucket.put(key, bytes, { httpMetadata: { contentType: mime } });
  try {
    await database(c.env).execute(
      sql`insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values(${mediaId}::uuid,${user.id}::uuid,${institution}::uuid,${kind},${key},${mime},${bytes.byteLength},${originalName.slice(0, 180)})`,
    );
  } catch (error) {
    await bucket.delete(key);
    throw error;
  }

  const origin = (c.env.PUBLIC_API_ORIGIN ?? new URL(c.req.url).origin).replace(
    /\/$/,
    "",
  );
  const url = `${origin}/v1/media/${mediaId}`;
  if (kind === "avatar")
    await database(c.env).execute(
      sql`update public.profiles set profile_image_url=${url},updated_at=now() where user_id=${user.id}::uuid`,
    );
  if (kind === "cover")
    await database(c.env).execute(
      sql`update public.profiles set cover_image_url=${url},updated_at=now() where user_id=${user.id}::uuid`,
    );

  return c.json(
    { id: mediaId, url, kind, content_type: mime, private: privateKinds.has(kind) },
    201,
  );
});
/** A link to one private file for one person. Lessons stay open for a study session, because every part is checked again as it is read. */
export async function fileLink(env: Bindings, requestOrigin: string, user: AuthenticatedUser, media: Media, requestId: string, later: (work: Promise<unknown>) => void) {
  const plays = media.kind === "resource" && /^(video|audio)\//.test(media.content_type), indexed = plays && /mp4$/.test(media.content_type) && !media.object_key.startsWith("bunny:");
  const known = indexed ? await lessonFile(env, media.id) : null;
  if (known && !known.known) later(prepareLessons(env, media.id).catch(() => undefined));
  if (storageEnabled(env) && !media.object_key.startsWith("bunny:") && !known?.lesson) {
    if (privateKinds.has(media.kind)) await recordAudit(env, { actorUserId: user.id, action: "private.file.read", targetType: "media", targetId: media.id, requestId });
    return signedPlayback(env, { ...media, private: privateKinds.has(media.kind) || media.object_key.startsWith("post-direct/") });
  }
  const expiresIn = plays ? 6 * 3600 : 90;
  // "list" says which form of the file this link plays, so a lesson never changes shape while someone is watching.
  const token = await new SignJWT({ viewer: user.id, ...(known?.lesson ? { list: 1 } : {}) })
    .setProtectedHeader({ alg: "HS256" }).setSubject(media.id).setIssuer("kampusone-api").setAudience("kampusone-private-file")
    .setIssuedAt().setExpirationTime(Math.floor(Date.now() / 1000) + expiresIn).sign(mediaKey(env));
  const origin = (env.PUBLIC_API_ORIGIN ?? requestOrigin).replace(/\/$/, "");
  return { url: `${origin}/v1/media/${media.id}?access=${encodeURIComponent(token)}`, expiresIn };
}
mediaRoutes.post("/:id/access", requireAuth, async (c) => {
  const user = currentUser(c);
  const media = firstRow(
    await database(c.env).execute<Media>(
      sql`select id,owner_user_id,institution_id,kind,object_key,content_type from public.media_objects where id=${id(c.req.param("id"))}::uuid and deleted_at is null`,
    ),
  );
  if (!media) throw new AppError(404, "NOT_FOUND", "File not found.");
  await canReadMedia(c.env, user, media);
  c.header("Cache-Control", "private, no-store");
  return c.json(await fileLink(c.env, new URL(c.req.url).origin, user, media, c.get("requestId"), (work) => afterAnswer(c, work)));
});
mediaRoutes.post('/:id/playback',requireAuth,async c=>{
 const media=firstRow(await database(c.env).execute<Media&{hidden?:boolean}>(sql`select id,owner_user_id,institution_id,kind,object_key,content_type,to_jsonb(m)->>'hidden_at' is not null hidden from public.media_objects m where id=${id(c.req.param('id'))}::uuid and deleted_at is null`));
 if(!media||(media.hidden&&!privateKinds.has(media.kind)))throw new AppError(404,'NOT_FOUND','This file is unavailable.');
 if(privateKinds.has(media.kind))await canReadMedia(c.env,currentUser(c),media);
 if(media.object_key.startsWith('bunny:'))throw new AppError(409,'CONFLICT','Open this video through its tutorial player.');
 c.header('Cache-Control','private, no-store');
 if(storageEnabled(c.env)){
  if(privateKinds.has(media.kind)){const user=currentUser(c);await recordAudit(c.env,{actorUserId:user.id,action:'private.file.read',targetType:'media',targetId:media.id,requestId:c.get('requestId')});}
  return c.json(await signedPlayback(c.env,{...media,private:privateKinds.has(media.kind)||media.object_key.startsWith('post-direct/')}));
 }
 const origin=(c.env.PUBLIC_API_ORIGIN??new URL(c.req.url).origin).replace(/\/$/,'');
 if(privateKinds.has(media.kind)){
  const token=await new SignJWT({viewer:currentUser(c).id}).setProtectedHeader({alg:'HS256'}).setSubject(media.id).setIssuer('kampusone-api').setAudience('kampusone-private-file').setIssuedAt().setExpirationTime('30m').sign(mediaKey(c.env));
  return c.json({url:origin+'/v1/media/'+media.id+'?access='+encodeURIComponent(token),expiresIn:1800});
 }
 return c.json({url:origin+'/v1/media/'+media.id,expiresIn:1800});
});
mediaRoutes.get("/:id", async (c) => {
  const mediaId = id(c.req.param("id"));
  const range = c.req.header("Range"), link = c.req.query("access");
  // The next part of a lesson that this link opened a moment ago.
  const watching = link && range ? playingLesson<StreamableMedia>(link) : null;
  let media = watching?.media.id === mediaId ? watching.media : range ? readPublicRangeMetadata(mediaId) : undefined;
  let lesson = media && watching ? watching.lesson : null;
  let withdrawn = false;
  if (!media) {
    const result = await database(c.env).execute<StreamableMedia>(
      // Read through JSON, so a database without the newer column still answers.
      sql`select id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,to_jsonb(m)->>'hidden_at' is not null hidden from public.media_objects m where id=${mediaId}::uuid and deleted_at is null`,
    );
    media = firstRow(result);
    // Its post was deleted or taken down. Staff who review it carry a short link of their own.
    if (media?.hidden && !privateKinds.has(media.kind)) {
      if (!await mayReviewFile(c.env, mediaId, c.req.query("access"))) throw new AppError(404, "NOT_FOUND", "File not found.");
      withdrawn = true;
    }
    if (media && range && !withdrawn && !privateKinds.has(media.kind)) rememberPublicRangeMetadata(media);
  }
  if (!media) throw new AppError(404, "NOT_FOUND", "File not found.");
  if (privateKinds.has(media.kind) && media !== watching?.media) {
    let user: AuthenticatedUser;
    let linkEnds = 0;
    const signed = link;
    if (signed) {
      let viewer: string;
      try {
        const { payload } = await jwtVerify(signed, mediaKey(c.env), {
          issuer: "kampusone-api",
          audience: "kampusone-private-file",
          algorithms: ["HS256"],
        });
        if (
          payload.sub !== media.id ||
          typeof payload.viewer !== "string" ||
          !/^[0-9a-f-]{36}$/.test(payload.viewer)
        )
          throw new Error("Invalid viewer");
        viewer = payload.viewer;
        linkEnds = Number(payload.exp ?? 0) * 1000;
        if (payload.list === 1) lesson = (await lessonFile(c.env, media.id)).lesson;
      } catch {
        throw new AppError(
          401,
          "UNAUTHENTICATED",
          "This file link has expired. Open the file again.",
        );
      }
      const record = await findUserById(c.env, viewer);
      if (!record)
        throw new AppError(403, "FORBIDDEN", "File access was revoked.");
      const restricted = firstRow(
        await database(c.env).execute(
          sql`select id from public.account_restrictions where user_id=${viewer}::uuid and revoked_at is null and starts_at<=now() and(ends_at is null or ends_at>now()) limit 1`,
        ),
      );
      if (restricted)
        throw new AppError(403, "FORBIDDEN", "File access was revoked.");
      user = toAuthenticatedUser(record);
    } else {
      await requireAuth(c, async () => {});
      user = currentUser(c);
    }
    await canReadMedia(c.env, user, media);
    if (signed && linkEnds && media.kind === "resource" && /^(video|audio)\//.test(media.content_type)) rememberPlaying(signed, media, lesson, linkEnds);
    if(!range)await recordAudit(c.env, {
      actorUserId: user.id,
      action: "private.file.read",
      targetType: "media",
      targetId: media.id,
      requestId: c.get("requestId"),
    });
  }
  const bucket = (privateKinds.has(media.kind)||media.object_key.startsWith("post-direct/"))
    ? c.env.PRIVATE_BUCKET
    : c.env.MEDIA_BUCKET;
  const size = lesson ? lessonSize(lesson) : Number(media.size_bytes);
  const selected=range?byteRange(range,size):null;
  if(range && !selected) { c.header("Content-Range",`bytes */${size}`);return c.body(null,416); }
  const part = selected ?? { offset: 0, length: size };
  const object = lesson && bucket ? null : await bucket?.get(media.object_key, selected ? {range:selected} : undefined);
  const body = lesson && bucket ? await lessonBody(bucket, media.object_key, lesson, part.offset, part.length) : object?.body;
  if (!body) throw new AppError(404, "NOT_FOUND", "File not found.");
  const total = object?.size ?? size;
  c.header("Content-Type", media.content_type);
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header(
    "Cache-Control",
    withdrawn || privateKinds.has(media.kind)
      ? "private, no-store"
      : "public, max-age=86400, immutable",
  );
  if (media.content_type === "application/pdf")
    c.header("Content-Disposition", 'inline; filename="document.pdf"');
  c.header("Accept-Ranges","bytes");
  if(object?.httpEtag)c.header("ETag",object.httpEtag);
  else if(lesson)c.header("ETag",`"${media.id}-${lesson.header_bytes}"`);
  if(selected) {
    c.header("Content-Range",`bytes ${part.offset}-${part.offset+part.length-1}/${total}`);
    c.header("Content-Length",String(part.length));return c.body(body,206);
  }
  c.header("Content-Length",String(total));
  return c.body(body);
});
