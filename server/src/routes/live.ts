import { Hono } from 'hono';
import { SignJWT,jwtVerify } from 'jose';
import { sql } from 'drizzle-orm';
import { requireAuth,currentUser } from '../middleware/auth';
import { allowedOrigins } from '../lib/config';
import { database,firstRow } from '../lib/database';
import { AppError } from '../lib/errors';
import { liveLease,liveScope,signalTyping } from '../lib/live-updates';
import { afterAnswer } from '../lib/after-answer';
import type { Bindings,Variables } from '../types';
export const liveRoutes=new Hono<{Bindings:Bindings;Variables:Variables}>();
const secret=(env:Bindings)=>{if(!env.JWT_SECRET||env.JWT_SECRET.length<32)throw new AppError(503,'FEATURE_DISABLED','Live updates are unavailable.');return new TextEncoder().encode(env.JWT_SECRET);};
// When the channel itself fails, as it does once a day's allowance is used up, apps are told to
// stop trying for a while. They look for changes themselves, as they did before the channel.
let resting=0;
function enabled(env:Bindings){if(env.LIVE_UPDATES_ENABLED!=='true'||!env.LIVE_USERS||resting>Date.now())throw new AppError(503,'FEATURE_DISABLED','Live updates are unavailable. Screens use bounded reconciliation.');}
liveRoutes.post('/ticket',requireAuth,async c=>{
  enabled(c.env);const user=currentUser(c);
  if(!user.sessionFamilyId)throw new AppError(401,'UNAUTHENTICATED','Refresh your session.');
  const rate=firstRow(await database(c.env).execute<{allowed:boolean}>(sql`select app_private.consume_request_rate_limit('LIVE_TICKET',${user.id},12,60,60) as allowed`));
  if(!rate?.allowed)throw new AppError(429,'RATE_LIMITED','Please wait before reconnecting live updates.');
  const expiresAt=Date.now()+60_000;
  const ticket=await new SignJWT({institutionId:user.universityId,family:user.sessionFamilyId}).setProtectedHeader({alg:'HS256'}).setSubject(user.id).setIssuer('kampusone-live').setAudience('live-upgrade').setJti(crypto.randomUUID()).setIssuedAt().setExpirationTime(Math.floor(expiresAt/1000)).sign(secret(c.env));
  const origin=new URL(c.env.PUBLIC_API_ORIGIN??c.req.url);
  if(origin.protocol!=='https:'&&c.env.ENVIRONMENT!=='local')throw new AppError(503,'FEATURE_DISABLED','Live origin must use HTTPS.');
  origin.protocol=origin.protocol==='https:'?'wss:':'ws:';origin.pathname='/v1/live';origin.search='';origin.hash='';
  c.header('Cache-Control','no-store');
  return c.json({ticket,url:origin.toString(),expiresAt});
});
liveRoutes.get('/',async c=>{
  enabled(c.env);
  // A phone names the server itself as its origin. The ticket, not the origin, is what lets someone in.
  const origin=c.req.header('Origin');if(origin&&!allowedOrigins(c.env).has(origin)&&origin!==new URL(c.env.PUBLIC_API_ORIGIN??c.req.url).origin&&origin!==new URL(c.req.url).origin)throw new AppError(403,'FORBIDDEN','This origin is not allowed.');
  if(c.req.header('Upgrade')?.toLowerCase()!=='websocket')throw new AppError(400,'BAD_REQUEST','Use a WebSocket upgrade.');
  const protocols=(c.req.header('Sec-WebSocket-Protocol')??'').split(',').map(v=>v.trim());
  const value=protocols.find(v=>v.startsWith('ticket.'))?.slice(7);
  if(!value||value.length>2000||!protocols.includes('kampusone-live'))throw new AppError(401,'UNAUTHENTICATED','Request a live ticket.');
  let claims;
  try{claims=(await jwtVerify(value,secret(c.env),{issuer:'kampusone-live',audience:'live-upgrade',algorithms:['HS256']})).payload;}catch{throw new AppError(401,'UNAUTHENTICATED','Your live ticket expired.');}
  const uuid=/^[0-9a-f-]{36}$/i;
  if(typeof claims.sub!=='string'||!uuid.test(claims.sub)||typeof claims.family!=='string'||!uuid.test(claims.family)||!(claims.institutionId===null||typeof claims.institutionId==='string'&&uuid.test(claims.institutionId)))throw new AppError(401,'UNAUTHENTICATED','Request a new live ticket.');
  const valid=firstRow(await database(c.env).execute(sql`select 1 as valid from public.users u join public.profiles p on p.user_id=u.id and p.deleted_at is null where u.id=${claims.sub}::uuid and u.status::text='ACTIVE' and u.deleted_at is null and p.university_id is not distinct from ${claims.institutionId as string|null}::uuid and exists(select 1 from public.refresh_tokens t where t.user_id=u.id and t.family_id=${claims.family}::uuid and t.revoked_at is null and t.expires_at>now()) and not exists(select 1 from public.account_restrictions r where r.user_id=u.id and r.revoked_at is null and r.starts_at<=now() and(r.ends_at is null or r.ends_at>now()))`));
  if(!valid)throw new AppError(401,'UNAUTHENTICATED','Your session is no longer available.');
  const stub=c.env.LIVE_USERS!.get(c.env.LIVE_USERS!.idFromName(liveScope(claims.sub,claims.institutionId as string|null)));
  try{return await stub.fetch('https://live.internal/connect',{headers:{Upgrade:'websocket','X-Live-Expires':String(Date.now()+liveLease)}});}
  catch(error){resting=Date.now()+10*60_000;console.warn(JSON.stringify({level:'warn',event:'live.channel_resting',message:error instanceof Error?error.message.slice(0,160):'unknown'}));throw new AppError(503,'FEATURE_DISABLED','Live updates are resting. Screens keep refreshing by themselves.');}
});

import { z } from '@kampusone/contracts';
import { input } from '../lib/input';

// A foreground client can cheaply detect a change without fetching all messages,
// downloading media links or marking a thread read. One round trip, no draft text.
liveRoutes.post('/pulse', requireAuth, async c => {
  const u = currentUser(c);
  const {kind,room,typing} = await input(c,z.object({
    kind:z.enum(['direct','circle','legacy']),room:z.string().uuid(),typing:z.boolean().optional(),
  }).strict());
  const me=sql`${u.id}::uuid`, campus=sql`${u.universityId}::uuid`, key=sql`${room}::uuid`;
  const blocked = (peer:ReturnType<typeof sql>)=>sql`exists(select 1 from public.user_blocks b
    where (b.blocker_id=${me} and b.blocked_id=${peer}) or (b.blocked_id=${me} and b.blocker_id=${peer}))`;
  // Keep the pulse small and ignore seen receipts. A changed reaction or edit
  // on the most recent visible message prompts a fetch even when its ID is unchanged.
  const groupStamp = (legacy:boolean) => sql`concat(a.id,':',a.edited_at,':',
    (select v.reaction_at from app_private.group_interactions v
      where v.legacy=${legacy} and v.post_id=a.id and v.reaction_at is not null and not ${blocked(sql`v.user_id`)}
      order by v.reaction_at desc limit 1))`;
  const membership = kind==='direct' ? sql`
    select t.status='ACCEPTED' and (t.suspended_until is null or t.suspended_until<=now())
      and (not t.padi_intro or t.recipient_id=${me} or exists(select 1 from public.direct_messages d
        where d.thread_id=t.id and d.sender_id=t.recipient_id)) writable,
      case when t.initiator_id=${me} then t.recipient_id else t.initiator_id end peer,
      concat(t.status,':',(select concat(m.id,':',m.unsent_at,':',m.edited_at) from public.direct_messages m
        where m.thread_id=t.id order by m.created_at desc,m.id desc limit 1)) stamp
    from public.direct_threads t where t.id=${key} and t.institution_id=${campus}
      and ${me} in (t.initiator_id,t.recipient_id) and t.status<>'DECLINED'
      and not ${blocked(sql`case when t.initiator_id=${me} then t.recipient_id else t.initiator_id end`)}`
  : kind==='legacy' ? sql`
    select (g.kind='STUDY_GROUP' or m.role='ADMIN') writable,null::uuid peer,
      (select ${groupStamp(true)} from public.student_group_posts a where a.group_id=g.id
        and not ${blocked(sql`a.author_user_id`)}
        order by a.created_at desc,a.id desc limit 1) stamp
    from public.student_groups g join public.student_group_members m on m.group_id=g.id
    where m.user_id=${me} and g.id=${key} and g.institution_id=${campus}`
  : sql`
    select (g.kind<>'info' or g.owner=m.user_id or m.is_admin) writable,null::uuid peer,
      (select ${groupStamp(false)} from app_private.circle_messages a where a.circle_id=g.id and a.deleted_at is null
        and not ${blocked(sql`a.author`)}
        order by a.created_at desc,a.id desc limit 1) stamp
    from app_private.circles g join app_private.circle_members m on m.circle_id=g.id
    where m.user_id=${me} and m.state='joined' and g.id=${key} and g.institution_id=${campus}`;
  const change=typing===undefined ? sql`` : typing ? sql`
    changed as (insert into app_private.chat_presence(user_id,institution_id,kind,room_id,expires_at)
      select ${me},${campus},${kind},${key},now()+interval '6 seconds' from permitted where writable
      on conflict(user_id) do update set institution_id=excluded.institution_id,kind=excluded.kind,
        room_id=excluded.room_id,expires_at=excluded.expires_at),`
    : sql`changed as (delete from app_private.chat_presence where user_id=${me}
      and room_id=${key} and kind=${kind} and institution_id=${campus}),`;
  const result=firstRow(await database(c.env).execute<{stamp:string;typing:unknown[];peer:string|null}>(sql`
    with permitted as (${membership}), ${change}
    peers as (select f.display_name,f.profile_image_url avatar_url
      from app_private.chat_presence p join public.profiles f on f.user_id=p.user_id and f.university_id=p.institution_id
      where p.kind=${kind} and p.room_id=${key} and p.institution_id=${campus}
        and p.user_id<>${me} and p.expires_at>now() and f.deleted_at is null and not ${blocked(sql`p.user_id`)}
      order by p.expires_at desc limit 3)
    select coalesce(stamp,'') stamp,coalesce((select jsonb_agg(peers) from peers),'[]'::jsonb) typing,peer from permitted`));
  if(!result)throw new AppError(404,'NOT_FOUND','Conversation unavailable.');
  c.header('Cache-Control','private, no-store');
  // The other side hears of it at once and does not have to keep asking.
  if(result.peer&&typing!==undefined)afterAnswer(c,signalTyping(c.env,result.peer,u.universityId??null,room));
  return c.json({stamp:result.stamp,typing:result.typing});
});
