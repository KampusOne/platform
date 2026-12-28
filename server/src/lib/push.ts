import type { Bindings } from '../types';

export const expoTokenPattern = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/;
const knownErrors = new Set(['DeviceNotRegistered','MessageTooBig','MessageRateExceeded','MismatchSenderId','InvalidCredentials','UNAUTHORIZED']);
function safeCode(value: unknown) { return typeof value === 'string' && knownErrors.has(value) ? value : 'PUSH_PROVIDER_FAILED'; }
export type PushResult = { status: 'ACCEPTED' | 'FAILED' | 'UNKNOWN'; ticketId?: string; errorCode?: string };
function headers(env: Bindings) {
 return { 'Content-Type': 'application/json', ...(env.EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}) };
}

type FcmServiceAccount={project_id:string;client_email:string;private_key:string;token_uri?:string};
let cachedFcmToken:{key:string;token:string;expiresAt:number}|null=null;
function base64Url(value:string|Uint8Array){
 const bytes=typeof value==='string'?new TextEncoder().encode(value):value;
 let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
 return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function privateKeyBytes(pem:string){
 const body=pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,'');
 const binary=atob(body),bytes=new Uint8Array(binary.length);
 for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
 return bytes.buffer;
}
async function fcmAccessToken(env:Bindings):Promise<{token?:string;errorCode?:string;uncertain?:boolean}>{
 if(!env.FCM_SERVICE_ACCOUNT_JSON)return{};
 let account:FcmServiceAccount;
 try{account=JSON.parse(env.FCM_SERVICE_ACCOUNT_JSON) as FcmServiceAccount;}catch{return{errorCode:'InvalidCredentials'};}
 if(!account.project_id||!account.client_email||!account.private_key)return{errorCode:'InvalidCredentials'};
 const now=Math.floor(Date.now()/1000),key=account.client_email+'@'+account.project_id;
 if(cachedFcmToken?.key===key&&cachedFcmToken.expiresAt>now+90)return{token:cachedFcmToken.token};
 try{
  const header=base64Url(JSON.stringify({alg:'RS256',typ:'JWT'}));
  const claims=base64Url(JSON.stringify({iss:account.client_email,scope:'https://www.googleapis.com/auth/firebase.messaging',aud:account.token_uri||'https://oauth2.googleapis.com/token',iat:now,exp:now+3600}));
  const signingInput=header+'.'+claims;
  const privateKey=await crypto.subtle.importKey('pkcs8',privateKeyBytes(account.private_key),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const signature=new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',privateKey,new TextEncoder().encode(signingInput)));
  const response=await fetch(account.token_uri||'https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},signal:AbortSignal.timeout(8000),body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:signingInput+'.'+base64Url(signature)}).toString()});
  if(!response.ok)return{errorCode:response.status>=500?`PUSH_HTTP_${response.status}`:'InvalidCredentials',uncertain:response.status>=500};
  const payload=await response.json() as{access_token?:string;expires_in?:number};
  if(!payload.access_token)return{errorCode:'InvalidCredentials'};
  cachedFcmToken={key,token:payload.access_token,expiresAt:now+Math.max(300,Number(payload.expires_in)||3600)};
  return{token:payload.access_token};
 }catch{return{errorCode:'PUSH_NETWORK_UNCERTAIN',uncertain:true};}
}
function fcmError(status:number,payload:any){
 const codes=Array.isArray(payload?.error?.details)?payload.error.details.map((detail:any)=>detail?.errorCode).filter(Boolean):[];
 if(status===401||status===403)return'InvalidCredentials';
 if(status===429||codes.includes('QUOTA_EXCEEDED'))return'MessageRateExceeded';
 if(codes.includes('UNREGISTERED'))return'DeviceNotRegistered';
 if(codes.includes('SENDER_ID_MISMATCH'))return'MismatchSenderId';
 if(status===413)return'MessageTooBig';
 return `PUSH_HTTP_${status}`;
}
async function sendFcmPush(env:Bindings,nativeToken:string,message:{title:string;body:string;path:string;id:string;actorUserId?:string;actorName?:string;actorImageUrl?:string;notificationId?:string;createdAt?:string;messageId?:string;preferenceCategory:string;attemptId?:string;kind?:string}):Promise<PushResult>{
 let account:FcmServiceAccount;try{account=JSON.parse(env.FCM_SERVICE_ACCOUNT_JSON||'') as FcmServiceAccount;}catch{return{status:'FAILED',errorCode:'InvalidCredentials'};}
 if(!account.project_id)return{status:'FAILED',errorCode:'InvalidCredentials'};
 const access=await fcmAccessToken(env);if(!access.token)return{status:access.uncertain?'UNKNOWN':'FAILED',errorCode:access.errorCode??'InvalidCredentials'};
 const presentation=presentationFor(message.preferenceCategory),ttl=message.preferenceCategory==='newsletter'?86400:message.preferenceCategory==='classReminders'?900:3600;
 const metadata={kind:message.kind??'kampusone-notification',path:message.path,...(message.attemptId?{attemptId:message.attemptId}:{deliveryId:message.id}),...(message.notificationId?{notificationId:message.notificationId}:{}),...(message.createdAt?{createdAt:message.createdAt}:{}),...(message.messageId?{messageId:message.messageId}:{}),preferenceCategory:message.preferenceCategory,...(message.actorUserId?{actorUserId:message.actorUserId,actorName:message.actorName??"KampusOne user",actorImageUrl:message.actorImageUrl??""}:{})};
 try{
  const response=await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`,{
   method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${access.token}`},signal:AbortSignal.timeout(8000),
   body:JSON.stringify({message:{token:nativeToken,notification:{title:message.title.slice(0,140),body:message.body.slice(0,1500)},android:{priority:'HIGH',ttl:`${ttl}s`,notification:{channel_id:presentation.channelId,...(message.createdAt?{event_time:message.createdAt}:{}),sound:'default',notification_priority:'PRIORITY_HIGH',default_vibrate_timings:true,visibility:'PRIVATE'}},data:{...metadata,body:JSON.stringify(metadata),categoryId:presentation.categoryId,channelId:presentation.channelId,vibrate:'true'}}})
  });
  if(response.ok){await response.json().catch(()=>null);return{status:'ACCEPTED'};}
  const payload=await response.json().catch(()=>null);const errorCode=fcmError(response.status,payload);
  return{status:response.status>=500?'UNKNOWN':'FAILED',errorCode};
 }catch{return{status:'UNKNOWN',errorCode:'PUSH_NETWORK_UNCERTAIN'};}
}
export type PushDeviceTarget={expoToken:string;nativeToken?:string|null;platform?:string|null};
function presentationFor(preferenceCategory:string){
 if(preferenceCategory==='orders')return{channelId:'kampusone-orders-v1',categoryId:'KAMPUSONE_ORDER'};
 if(preferenceCategory==='messages')return{channelId:'kampusone-messages-v1',categoryId:'KAMPUSONE_MESSAGE'};
 if(preferenceCategory==='newsletter')return{channelId:'kampusone-newsletter-v1',categoryId:'KAMPUSONE_NEWSLETTER'};
 if(['likes','commentLikes','comments','replies','reposts','quotes','follows','profilePosts','mentions'].includes(preferenceCategory))
  return{channelId:'kampusone-social-v1',categoryId:'KAMPUSONE_SOCIAL'};
 return{channelId:'kampusone-updates-v2',categoryId:'KAMPUSONE_UPDATE'};
}

export async function sendTestPush(env: Bindings, token: string, attemptId: string, nativeToken?: string | null, platform?: string | null): Promise<PushResult> {
 if(platform==='android'&&nativeToken&&env.FCM_SERVICE_ACCOUNT_JSON)return sendFcmPush(env,nativeToken,{title:'KampusOne notification test',body:'This is the test requested for this device.',path:'/notifications',id:attemptId,attemptId,kind:'notification-test',preferenceCategory:'campusUpdates'});
 if(!expoTokenPattern.test(token))return{status:'FAILED',errorCode:token.startsWith('fcm:')?'NativeCredentialsMissing':'INVALID_TOKEN'};
 try {
  const response = await fetch('https://exp.host/--/api/v2/push/send', {
   method: 'POST', headers: headers(env), signal: AbortSignal.timeout(8000),
   body: JSON.stringify({
    to: token,
    title: 'KampusOne notification test',
    body: 'This is the test requested for this device.',
    sound: 'default',
    priority: 'high',
    channelId: 'kampusone-updates-v2',
    categoryId: 'KAMPUSONE_UPDATE',
    data: { kind: 'notification-test', preferenceCategory:'campusUpdates', attemptId, path:'/notifications' }
   }),
  });
  if (!response.ok) return { status: response.status >= 500 ? 'UNKNOWN' : 'FAILED', errorCode: `PUSH_HTTP_${response.status}` };
  const result = await response.json() as { data?: {status?:string;id?:string;details?:{error?:string}} };
  if (result.data?.status === 'ok' && typeof result.data.id === 'string') return { status: 'ACCEPTED', ticketId: result.data.id };
  return { status: 'FAILED', errorCode: safeCode(result.data?.details?.error) };
 } catch { return { status: 'UNKNOWN', errorCode: 'PUSH_NETWORK_UNCERTAIN' }; }
}
export type PushReceipt={status:'RECEIPT_OK'|'FAILED'|'PENDING';errorCode?:string};
/** One request answers for up to 1,000 tickets. A ticket without an answer is still on its way. */
export async function fetchPushReceipts(env:Bindings,ticketIds:string[]):Promise<Map<string,PushReceipt>>{
 const all=(receipt:PushReceipt)=>new Map(ticketIds.map(id=>[id,receipt]));
 try{
  const response=await fetch('https://exp.host/--/api/v2/push/getReceipts',{method:'POST',headers:headers(env),signal:AbortSignal.timeout(8000),body:JSON.stringify({ids:ticketIds})});
  if(!response.ok)return all({status:'PENDING',errorCode:`RECEIPT_HTTP_${response.status}`});
  const result=await response.json() as {data?:Record<string,{status?:string;details?:{error?:string}}>};
  return new Map(ticketIds.map(id=>{const receipt=result.data?.[id];return [id,!receipt?{status:'PENDING'}:receipt.status==='ok'?{status:'RECEIPT_OK'}:{status:'FAILED',errorCode:safeCode(receipt.details?.error)}];}));
 }catch{return all({status:'PENDING',errorCode:'RECEIPT_NETWORK_UNAVAILABLE'});}
}
export const fetchPushReceipt=async(env:Bindings,ticketId:string):Promise<PushReceipt>=>(await fetchPushReceipts(env,[ticketId])).get(ticketId)!;
export type PushMessage={title:string;body:string;path:string;id:string;actorUserId?:string;actorName?:string;actorImageUrl?:string;notificationId?:string;createdAt?:string;messageId?:string;preferenceCategory:string};
function expoMessage(token:string,message:PushMessage){
 const presentation=presentationFor(message.preferenceCategory);
 return {
  to:token,
  title:message.title.slice(0,140),
  body:message.body.slice(0,1500),
  sound:'default',
  priority:'high',
  ttl:message.preferenceCategory==='newsletter'?86400:message.preferenceCategory==='classReminders'?900:3600,
  channelId:presentation.channelId,
  categoryId:presentation.categoryId,
  data:{
   kind:'kampusone-notification',
   path:message.path,
   deliveryId:message.id,
   ...(message.notificationId?{notificationId:message.notificationId}:{}),
   ...(message.createdAt?{createdAt:message.createdAt}:{}),
   ...(message.messageId?{messageId:message.messageId}:{}),
   preferenceCategory:message.preferenceCategory,
   ...(message.actorUserId?{actorUserId:message.actorUserId,actorName:message.actorName??"KampusOne user",actorImageUrl:message.actorImageUrl??""}:{}),
  }
 };
}
type ExpoTicket={status?:string;id?:string;details?:{error?:string}};
const ticketResult=(ticket:ExpoTicket|undefined):PushResult=>ticket?.status==='ok'&&ticket.id?{status:'ACCEPTED',ticketId:ticket.id}:{status:'FAILED',errorCode:safeCode(ticket?.details?.error)};
/** Expo takes a hundred pushes in one request and answers in the same order. */
async function sendExpo(env:Bindings,items:{token:string;message:PushMessage}[]):Promise<PushResult[]>{
 const same=(result:PushResult)=>items.map(()=>result);
 try{
  const bodies=items.map(({token,message})=>expoMessage(token,message));
  const response=await fetch('https://exp.host/--/api/v2/push/send',{method:'POST',headers:headers(env),signal:AbortSignal.timeout(8000),body:JSON.stringify(bodies.length===1?bodies[0]:bodies)});
  // One message Expo cannot read makes it refuse the whole request, and none was sent. Halve it until that one stands alone.
  if(response.status===400&&items.length>1){const half=Math.ceil(items.length/2);return (await Promise.all([sendExpo(env,items.slice(0,half)),sendExpo(env,items.slice(half))])).flat();}
  if(!response.ok)return same({status:response.status>=500?'UNKNOWN':'FAILED',errorCode:`PUSH_HTTP_${response.status}`});
  const payload=await response.json() as{data?:ExpoTicket|ExpoTicket[]},tickets=Array.isArray(payload.data)?payload.data:[payload.data];
  return items.map((_,index)=>ticketResult(tickets[index]));
 }catch{return same({status:'UNKNOWN',errorCode:'PUSH_NETWORK_UNCERTAIN'});}
}
export async function sendCampusPush(env:Bindings,token:string,message:PushMessage):Promise<PushResult>{
 return expoTokenPattern.test(token)?(await sendExpo(env,[{token,message}]))[0]!:{status:'FAILED',errorCode:'INVALID_TOKEN'};
}
/** Google has no bulk address, so an Android phone needs a request of its own. */
export const needsOwnRequest=(env:Bindings,device:PushDeviceTarget)=>device.platform==='android'&&Boolean(device.nativeToken)&&Boolean(env.FCM_SERVICE_ACCOUNT_JSON);
export async function sendDevicePush(env:Bindings,device:PushDeviceTarget,message:PushMessage):Promise<PushResult>{
 return (await sendDevicePushes(env,[{device,message}]))[0]!;
}
export async function sendDevicePushes(env:Bindings,sends:{device:PushDeviceTarget;message:PushMessage}[]):Promise<PushResult[]>{
 const results=new Array<PushResult>(sends.length),expo:{index:number;token:string;message:PushMessage}[]=[],own:number[]=[];
 sends.forEach(({device,message},index)=>{
  if(needsOwnRequest(env,device))own.push(index);
  else if(device.expoToken.startsWith('fcm:'))results[index]={status:'FAILED',errorCode:'NativeCredentialsMissing'};
  else if(!expoTokenPattern.test(device.expoToken))results[index]={status:'FAILED',errorCode:'INVALID_TOKEN'};
  else expo.push({index,token:device.expoToken,message});
 });
 // One sign-in to Google serves every phone in this run.
 if(own.length)await fcmAccessToken(env);
 const groups=Array.from({length:Math.ceil(expo.length/100)},(_,index)=>expo.slice(index*100,index*100+100));
 await Promise.all([
  ...own.map(async index=>{results[index]=await sendFcmPush(env,sends[index]!.device.nativeToken!,sends[index]!.message);}),
  ...groups.map(async group=>{(await sendExpo(env,group)).forEach((result,place)=>{results[group[place]!.index]=result;});}),
 ]);
 return results;
}

/** Data-only delivery is required for Android's native CallStyle receiver. */
export async function sendVoiceData(env: Bindings, token: string, data: Record<string,string>) {
  const access=await fcmAccessToken(env);
  if(!access.token)return false;
  const project=(JSON.parse(env.FCM_SERVICE_ACCOUNT_JSON!) as FcmServiceAccount).project_id;
  const response=await fetch('https://fcm.googleapis.com/v1/projects/'+encodeURIComponent(project)+'/messages:send',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+access.token},
    signal:AbortSignal.timeout(5000),body:JSON.stringify({message:{token,data,android:{priority:'HIGH',ttl:'40s',collapse_key:'voice'}}}),
  });
  await response.body?.cancel();
  return response.ok;
}
