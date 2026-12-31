import { sql, type SQL } from 'drizzle-orm';
import { database } from '../lib/database';
import { AppError } from '../lib/errors';
import { escapeEmailHtml as escapeTemplateHtml, renderBroadcastEmail } from '../lib/email-template';
import { emailStyles, renderStyledEmail, type EmailDesign } from '../lib/email-styles';
import { resolveAdminScope } from '../lib/admin-access';
import { inGroup, type PeopleGroup } from '../lib/people-group';
import type { Bindings } from '../types';

export type EmailBindings = Bindings & { RESEND_WEBHOOK_SECRET?: string };
export type EmailSegment = { role: 'ALL'|'STUDENT'|'AGENT'|'VENDOR'|'TUTOR'|'RIDER'|'BUYER'|'STAFF'; userIds: string[]; facultyId?: string; departmentId?: string; agentStatus?: 'ACTIVE'|'PAUSED'|'SUSPENDED'; /** Only people who got this earlier email. */ follows?: string|undefined; /** The first email of the conversation, so mail apps keep the follow-ups together. */ thread?: string|undefined; /** Schools of a state or a kind, people who just joined, or accounts that still lack something. */ group?: PeopleGroup|undefined };
export type Campaign = { id:string; institution_id:string|null; created_by:string; persona_id:string; kind:'OPERATIONAL'|'MARKETING'; subject:string; body:string; segment:EmailSegment; revision:number; status:string; scheduled_at:string|null; display_name:string; reviewed_snapshot_id:string|null; design?:Partial<EmailDesign>|null };
export type AudienceMember = { user_id:string;email:string;display_name:string;institution_id:string|null;eligible:boolean;suppressed:boolean;consented:boolean };
export type EmailContent = { from:string; reply_to?:string; subject:string; body:string; senderName:string; kind:'OPERATIONAL'|'MARKETING'; postalAddress:string; apiOrigin:string; design?:EmailDesign; thread?:{id:string;reply:boolean} };
export type EmailPayload = { from:string;to:string[];subject:string;html:string;text:string;reply_to?:string;headers?:Record<string,string> };

export const escapeEmailHtml = escapeTemplateHtml;
export function emailProviderStatus(env:EmailBindings) {
 return { sendingConfigured:Boolean(env.RESEND_API_KEY&&env.RESEND_FROM_EMAIL),webhookConfigured:Boolean(env.RESEND_WEBHOOK_SECRET),unsubscribeConfigured:Boolean(env.PUBLIC_API_ORIGIN) };
}
export function requireBroadcastProvider(env:EmailBindings) {
 if(!env.RESEND_API_KEY||!env.RESEND_FROM_EMAIL||!env.PUBLIC_API_ORIGIN)
  throw new AppError(503,'PROVIDER_UNAVAILABLE','Campaign email requires a configured Resend sender and public email-preference origin.');
}
export function freezeEmailContent(env:EmailBindings,campaign:Campaign,postalAddress:string|null):EmailContent {
 const configured=env.RESEND_FROM_EMAIL?.trim()??'';
 const address=(configured.match(/<([^<>]+)>$/)?.[1]??configured).trim();
 if(!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(address)||/[\r\n]/.test(campaign.display_name))throw new AppError(503,'PROVIDER_UNAVAILABLE','The campaign sender address is not configured correctly.');
 let origin:URL;
 try{origin=new URL(env.PUBLIC_API_ORIGIN??'');}catch{throw new AppError(503,'PROVIDER_UNAVAILABLE','The public API origin is required for email preferences.');}
 if(origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash||(origin.protocol!=='https:'&&env.ENVIRONMENT!=='local'))throw new AppError(503,'PROVIDER_UNAVAILABLE','The public API origin must be an HTTPS origin.');
 return {from:`${campaign.display_name} <${address}>`,...(env.RESEND_REPLY_TO?{reply_to:env.RESEND_REPLY_TO}:{}),subject:campaign.subject,body:campaign.body,senderName:campaign.display_name,kind:campaign.kind,postalAddress:postalAddress??'',apiOrigin:origin.origin,...(hasDesign(campaign.design)?{design:campaign.design}:{}),thread:{id:campaign.segment.thread??campaign.segment.follows??campaign.id,reply:Boolean(campaign.segment.follows)}};
}
const hasDesign=(design:Campaign['design']):design is EmailDesign=>Boolean(design?.style&&design.style!=='night'&&(emailStyles as readonly string[]).includes(design.style));
/** Stands where `{name}` was typed, until each person's own first name takes its place. It needs no escaping in HTML or JSON. */
export const nameMark='K1FIRSTNAMEMARK';
export function firstName(name:string|null|undefined){const word=(name??'').replace(/[^\p{L}\p{M}\p{N} '’-]/gu,'').trim().split(/\s+/)[0]?.replace(/^['’-]+|['’-]+$/g,'').slice(0,30)??'';return word.length>1&&!/^(?:kampusone|deleted)$/i.test(word)?word:'there';}
const named=(text:string)=>text.replace(/\{\s*(?:first ?)?name\s*\}/gi,nameMark);
/** Everyone's copy is the same but for the address, the unsubscribe token and the first name. */
export function composeBroadcastPayload(content:EmailContent,email:string,token:string,isTest=false,name?:string):EmailPayload {
 const unsubscribe=`${content.apiOrigin}/v1/email/unsubscribe/${token}`;
 const subject=`${isTest?'[Test] ':''}${named(content.subject)}`;
 const render=content.design?(input:Parameters<typeof renderBroadcastEmail>[0])=>renderStyledEmail({...input,design:{...content.design!,...(content.design!.heading?{heading:named(content.design!.heading)}:{})}}):renderBroadcastEmail;
 const rendered=render({
  subject:named(content.subject),
  body:named(content.body),
  senderName:content.senderName,
  kind:content.kind,
  ...(content.postalAddress?{postalAddress:content.postalAddress}:{}),
  ...(content.kind==='MARKETING'?{unsubscribeUrl:unsubscribe}:{}),
  ...(isTest?{isTest:true}:{}),
 });
 const own=(text:string)=>name===undefined?text:text.replaceAll(nameMark,name);
 const mark=content.thread?`<campaign-${content.thread.id}@kampusone.app>`:'';
 const headers={...(content.kind==='MARKETING'?{'List-Unsubscribe':`<${unsubscribe}>`,'List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}:{}),...(mark?{References:mark,...(content.thread!.reply?{'In-Reply-To':mark}:{})}:{})};
 return {from:content.from,to:[email],subject:own(subject),html:own(rendered.html),text:own(rendered.text),...(content.reply_to?{reply_to:content.reply_to}:{}),...(Object.keys(headers).length?{headers}:{})};
}

/** Tenant membership includes assigned staff who do not hold a student profile at that campus. */
const campusMember=(campus:SQL):SQL=>sql`(exists(select 1 from public.profiles p where p.user_id=u.id and p.deleted_at is null and p.university_id=${campus})
 or exists(select 1 from public.agent_profiles a where a.user_id=u.id and a.university_id=${campus})
 or exists(select 1 from app_private.staff_access st where st.user_id=u.id and st.status='ACTIVE' and(st.all_universities or ${campus}=any(st.university_ids)))
 or(not exists(select 1 from app_private.staff_access st where st.user_id=u.id) and exists(select 1 from public.operator_roles o where o.user_id=u.id and(o.expires_at is null or o.expires_at>now()) and(o.university_id=${campus} or o.role='PLATFORM_ADMIN'))))`;
export const emailUniversityMembership=(universityId:string|null):SQL=>universityId?campusMember(sql`${universityId}::uuid`):sql`true`;

export async function audienceForCampaign(env:Bindings,c:Campaign):Promise<AudienceMember[]> {
 const scope=c.institution_id;const s=c.segment;let role:SQL=sql`true`;
 const agentScope=scope?sql`and a.university_id=${scope}::uuid`:sql``;
 if(s.role==='STUDENT')role=sql`'STUDENT'=any(u.roles::text[])`;
 if(['AGENT','VENDOR','TUTOR','RIDER'].includes(s.role))role=sql`exists(select 1 from public.agent_profiles a where a.user_id=u.id ${agentScope} ${s.role==='AGENT'?sql``:sql`and a.agent_type=${s.role}`} and a.status=${s.agentStatus??'ACTIVE'})`;
 if(s.role==='BUYER')role=sql`exists(select 1 from public.orders o where o.buyer_user_id=u.id ${scope?sql`and o.university_id=${scope}::uuid`:sql``})`;
 if(s.role==='STAFF')role=sql`(exists(select 1 from app_private.staff_access st where st.user_id=u.id and st.status='ACTIVE' and ${scope?sql`(st.all_universities or ${scope}::uuid=any(st.university_ids))`:sql`true`}) or(not exists(select 1 from app_private.staff_access st where st.user_id=u.id) and exists(select 1 from public.operator_roles o where o.user_id=u.id and(o.expires_at is null or o.expires_at>now()) and ${scope?sql`(o.university_id=${scope}::uuid or o.role='PLATFORM_ADMIN')`:sql`true`})))`;
 const rows=await database(env).execute<AudienceMember>(sql`select u.id as user_id,lower(u.email) as email,coalesce(p.display_name,'KampusOne member') as display_name,${scope}::uuid as institution_id,
 (x.email is null and(${c.kind}='OPERATIONAL' or coalesce(ep.marketing_opt_in,true))) as eligible,x.email is not null as suppressed,coalesce(ep.marketing_opt_in,true) as consented
 from public.users u left join public.profiles p on p.user_id=u.id and p.deleted_at is null
 left join app_private.email_preferences ep on ep.user_id=u.id left join app_private.email_suppressions x on x.email=lower(u.email)
 where u.deleted_at is null and u.status::text='ACTIVE' and u.email_verified_at is not null
 and ${emailUniversityMembership(scope)}
 and ${role} ${s.userIds.length?sql`and u.id=any(${sql.param(s.userIds)}::uuid[])`:sql``}
 ${s.follows?sql`and exists(select 1 from app_private.email_recipients got where got.campaign_id=${s.follows}::uuid and got.user_id=u.id and not got.is_test and got.status in ('ACCEPTED','DELIVERED'))`:sql``}
 ${s.group?sql`and ${inGroup(s.group)}`:sql``}
 ${s.facultyId?sql`and p.faculty_id=${s.facultyId}::uuid`:sql``} ${s.departmentId?sql`and p.department_id=${s.departmentId}::uuid`:sql``}
 order by u.id limit 10001`);
 if(rows.rows.length>10000)throw new AppError(409,'CONFLICT','This segment exceeds 10,000 accounts. Narrow the university or role selection.');
 return rows.rows;
}

/** Svix specification: sign raw id.timestamp.body; reject old/future attempts. */
export async function verifyResendSignature(raw:string,headers:Headers,secret:string,now=Date.now()) {
 const id=headers.get('svix-id')??'',timestamp=headers.get('svix-timestamp')??'',signatures=headers.get('svix-signature')??'';
 if(!id||id.length>200||!/^\d+$/.test(timestamp)||Math.abs(now/1000-Number(timestamp))>300||signatures.length>2048||!secret.startsWith('whsec_'))return false;
 try{
  const bytes=Uint8Array.from(atob(secret.slice(6)),c=>c.charCodeAt(0));
  const key=await crypto.subtle.importKey('raw',bytes,{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const message=new TextEncoder().encode(`${id}.${timestamp}.${raw}`);
  for(const value of signatures.split(' ')) {
   const [version,signature]=value.split(',');if(version!=='v1'||!signature)continue;
   if(await crypto.subtle.verify('HMAC',key,Uint8Array.from(atob(signature),c=>c.charCodeAt(0)),message))return true;
  }
 }catch{return false;}return false;
}

export async function reconcileEmailEvents(env:Bindings,provider:string|string[]) {
 await database(env).execute(sql`update app_private.email_recipients r set status=case
 when exists(select 1 from app_private.email_delivery_events e where e.provider_email_id=r.provider_email_id and e.event_type='email.complained') then 'COMPLAINED'
 when exists(select 1 from app_private.email_delivery_events e where e.provider_email_id=r.provider_email_id and e.event_type='email.bounced') then 'BOUNCED'
 when exists(select 1 from app_private.email_delivery_events e where e.provider_email_id=r.provider_email_id and e.event_type in('email.failed','email.suppressed')) then 'FAILED'
 when exists(select 1 from app_private.email_delivery_events e where e.provider_email_id=r.provider_email_id and e.event_type='email.delivered') then 'DELIVERED' else r.status end,
 delivered_at=coalesce(r.delivered_at,(select min(e.occurred_at) from app_private.email_delivery_events e where e.provider_email_id=r.provider_email_id and e.event_type='email.delivered'))
 where r.provider_email_id=any(${sql.param([provider].flat())}::text[])`);
}

type Claimed={id:string;user_id:string;requested_by:string;institution_id:string|null;campaign_id:string;email:string;kind:string;payload:EmailPayload;attempts:number;is_test:boolean;batch_id:string};
type Answer={id?:string;name?:string;data?:{id?:string}[]}|null;
/** One request can carry a hundred emails. A refused batch is sent one by one, at most this many in a run. */
const singles=15;
async function provider(env:EmailBindings,path:string,key:string,body:unknown){
 const response=await fetch('https://api.resend.com'+path,{method:'POST',headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
 return {status:response.status,ok:response.ok,answer:await response.json().catch(()=>null) as Answer};
}
const passing=(status:number,answer:Answer)=>status===429||status>=500||(status===409&&answer?.name==='concurrent_idempotent_requests');

export async function deliverQueuedBroadcasts(env:EmailBindings) {
 if(env.UNIFIED_SCHEMA_READY!=='true'||!env.RESEND_API_KEY||!env.RESEND_FROM_EMAIL||!env.PUBLIC_API_ORIGIN)return {accepted:0,skipped:0};
 const db=database(env),claimed=(await db.execute<Claimed>(sql`select * from app_private.claim_broadcast_batch(100)`)).rows.sort((a,b)=>a.id<b.id?-1:1);
 let accepted=0,skipped=0;
 const mark=(rows:{id:string}[],change:SQL)=>rows.length?db.execute(sql`update app_private.email_recipients r set lease_until=null,${change} where r.id=any(${sql.param(rows.map(row=>row.id))}::uuid[]) and r.status='PROCESSING'`):undefined;
 if(claimed.length){
  // Recheck mutable eligibility at the final boundary, not only at audience review.
  const checks=new Map((await db.execute<{id:string;enabled:boolean;allowed:boolean;sender:string|null}>(sql`select r.id,controls.enabled,sender.email sender,
   coalesce(u.deleted_at is null and u.status::text='ACTIVE' and u.email_verified_at is not null and lower(u.email)=r.email
   and (r.institution_id is null or ${campusMember(sql`r.institution_id`)})
   and not exists(select 1 from app_private.email_suppressions s where s.email=r.email)
   and (r.kind='OPERATIONAL' or not exists(select 1 from app_private.email_preferences p where p.user_id=u.id and not p.marketing_opt_in))
   and c.status<>'CANCELLED',false) allowed
   from app_private.email_recipients r join app_private.email_campaigns c on c.id=r.campaign_id cross join app_private.email_delivery_controls controls left join public.users u on u.id=r.user_id
   left join public.users sender on sender.id=r.requested_by and sender.status::text='ACTIVE' and sender.deleted_at is null
   where r.id=any(${sql.param(claimed.map(row=>row.id))}::uuid[])`)).rows.map(row=>[row.id,row]));
  // One person usually sends the whole batch. Revoked staff authority stops future email.
  const senders=new Map<string,Promise<boolean>>();
  const senderAllowed=(row:Claimed)=>{
   const key=row.requested_by+'|'+(row.institution_id??''),email=checks.get(row.id)?.sender;
   if(!senders.has(key))senders.set(key,!email?Promise.resolve(false):resolveAdminScope(env,{id:row.requested_by,email,roles:[],operatorRoles:[],universityId:null},row.institution_id??undefined,'broadcasts.send')
    .then(scope=>row.institution_id!==null||scope===null,error=>{if(!(error instanceof AppError)||error.status!==403)throw error;return false;}));
   return senders.get(key)!;
  };
  const repeated=claimed[0]!.attempts>1;
  if(claimed.some(row=>checks.get(row.id)?.enabled===false)){
   await mark(claimed,sql`status='PENDING',next_attempt_at=now()+interval '1 minute',batch_id=${repeated?sql`r.batch_id`:sql`null`}`);
   return {accepted,skipped};
  }
  const allowed:Claimed[]=[],changed:Claimed[]=[],revoked:Claimed[]=[];
  for(const row of claimed)(!await senderAllowed(row)?revoked:checks.get(row.id)?.allowed?allowed:changed).push(row);
  await mark(revoked,sql`status='SKIPPED',last_error_code='SENDER_ACCESS_REVOKED',batch_id=null`);
  await mark(changed,sql`status='SKIPPED',last_error_code='PREFERENCE_OR_ACCOUNT_CHANGED',batch_id=null`);
  skipped=revoked.length+changed.length;
  const receive=async(rows:{id:string;receipt:string}[])=>{
   if(!rows.length)return;
   await db.execute(sql`update app_private.email_recipients r set status='ACCEPTED',provider_email_id=x.receipt,accepted_at=now(),lease_until=null,last_error_code=null,batch_id=null
    from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) x(id uuid,receipt text) where r.id=x.id and r.status='PROCESSING'`);
   if(env.RESEND_WEBHOOK_SECRET)await reconcileEmailEvents(env,rows.map(row=>row.receipt));
   accepted+=rows.length;
  };
  const later=sql`next_attempt_at=now()+make_interval(mins=>least(120,power(2,r.attempts)::int))`;
  if(allowed.length&&repeated&&skipped){
   // Someone left a batch whose answer never came. Asking again without them could send the others a second copy.
   await mark(allowed,sql`status='UNKNOWN',last_error_code='RECONCILIATION_REQUIRED'`);
  }else if(allowed.length)try{
   const {status,ok,answer}=await provider(env,'/emails/batch','kampusone-broadcast-batch/'+allowed[0]!.batch_id,allowed.map(row=>row.payload));
   if(ok){
    const receipts=answer?.data??[];
    if(receipts.length!==allowed.length||receipts.some(item=>!item?.id))throw new Error('MISSING_PROVIDER_RECEIPT');
    await receive(allowed.map((row,index)=>({id:row.id,receipt:receipts[index]!.id!})));
   }else if(passing(status,answer))await mark(allowed,sql`status=case when r.attempts<6 then 'PENDING' else 'FAILED' end,last_error_code=${'PROVIDER_HTTP_'+status},${later}`);
   else if(status===409)await mark(allowed,sql`status='UNKNOWN',last_error_code='PROVIDER_HTTP_409'`);
   else if(allowed.length===1)await mark(allowed,sql`status='FAILED',last_error_code=${'PROVIDER_HTTP_'+status},batch_id=null`);
   else{
    // One wrong address makes the provider refuse all of them, and none was sent. Find it one by one.
    const now=allowed.slice(0,singles),good:{id:string;receipt:string}[]=[],bad:Claimed[]=[],again:Claimed[]=[],unsure:Claimed[]=[];
    await mark(allowed.slice(singles),sql`status='PENDING',last_error_code='BATCH_REFUSED',next_attempt_at=now()+interval '1 minute',batch_id=null`);
    for(const row of now)try{
     const one=await provider(env,'/emails','kampusone-broadcast/'+row.id,row.payload);
     if(one.ok&&one.answer?.id)good.push({id:row.id,receipt:one.answer.id});
     else(one.ok?unsure:passing(one.status,one.answer)?again:bad).push(row);
    }catch{unsure.push(row);}
    await receive(good);
    await mark(bad,sql`status='FAILED',last_error_code=${'PROVIDER_HTTP_'+status},batch_id=null`);
    await mark(again,sql`status='PENDING',last_error_code='PROVIDER_BUSY',batch_id=null,${later}`);
    await mark(unsure,sql`status='UNKNOWN',last_error_code='DELIVERY_UNCONFIRMED',batch_id=null`);
   }
  }catch{
   // A timeout can hide an accepted send. Preserve the exact people, payload and key.
   await mark(allowed,sql`status=case when r.attempts>=6 then 'UNKNOWN' else 'PENDING' end,last_error_code='DELIVERY_UNCONFIRMED',${later}`);
  }
 }
 await db.execute(sql`update app_private.email_campaigns c set status=case when exists(select 1 from app_private.email_recipients r where r.campaign_id=c.id and not r.is_test and r.status in('PENDING','PROCESSING')) then 'SENDING' else 'COMPLETED' end,updated_at=now() where c.status in('QUEUED','SENDING') and(c.scheduled_at is null or c.scheduled_at<=now())`);
 return {accepted,skipped};
}
