import {Hono} from 'hono';
import {z} from '@kampusone/contracts';
import {sql} from 'drizzle-orm';
import {currentUser,requireAuth} from '../middleware/auth';
import {database,firstRow} from '../lib/database';
import {resolveAdminScope} from '../lib/admin-access';
import {input} from '../lib/input';
import {AppError} from '../lib/errors';
import type {Bindings,Variables} from '../types';
import {reportWindow} from '../lib/admin-reporting';
export const usageRoutes=new Hono<{Bindings:Bindings,Variables:Variables}>();
usageRoutes.use('*',requireAuth);
const sample=z.object({id:z.string().uuid(),ownerUserId:z.string().uuid(),platform:z.enum(['android','ios','web']),screen:z.string().regex(/^[a-zA-Z0-9_\-/()\[\]]{1,100}$/),startedAt:z.iso.datetime(),endedAt:z.iso.datetime(),seconds:z.number().positive().max(60)}).strict();
type Sample=z.infer<typeof sample>;
const outside=(d:Sample,now=Date.now())=>{const start=Date.parse(d.startedAt),end=Date.parse(d.endedAt);return end<=start||end-start>61000||end>now+120000||start<now-48*3600000||Math.abs((end-start)/1000-d.seconds)>1;};
/** One statement for any number of samples: the school, the hourly limit and the rows. */
async function record(env:Bindings,user:{id:string;universityId?:string|null},samples:Sample[]){
 const row=firstRow(await database(env).execute<{school:string|null;allowed:boolean|null;recorded:number}>(sql`with place as materialized(select coalesce(${user.universityId??null}::uuid,(select a.university_id from public.agent_profiles a where a.user_id=${user.id}::uuid and a.status='ACTIVE' order by a.verified_at desc limit 1)) school),
   rate as materialized(select app_private.consume_request_rate_limit('FOREGROUND_USAGE',${user.id},300,3600,3600) allowed from place where school is not null),
   kept as(insert into app_private.foreground_usage_samples(id,user_id,institution_id,platform,screen,started_at,ended_at,seconds) select x.id,${user.id}::uuid,place.school,x.platform,x.screen,x."startedAt",x."endedAt",x.seconds from jsonb_to_recordset(${JSON.stringify(samples)}::jsonb) x(id uuid,platform text,screen text,"startedAt" timestamptz,"endedAt" timestamptz,seconds numeric),place,rate where rate.allowed on conflict(id) do nothing returning 1)
  select (select school from place)::text school,(select allowed from rate) allowed,(select count(*)::int from kept) recorded`));
 if(!row?.school)return false;
 if(!row.allowed)throw new AppError(429,'RATE_LIMITED','Usage reporting will resume shortly.');
 return true;
}
usageRoutes.post('/',async c=>{const d=await input(c,sample),u=currentUser(c);if(d.ownerUserId!==u.id)throw new AppError(403,'FORBIDDEN','This sample belongs to another account.');if(outside(d))throw new AppError(400,'BAD_REQUEST','This foreground sample is outside its collection window.');return await record(c.env,u,[d])?c.json({recorded:true},201):c.json({recorded:false});});
/** Apps collect for a minute or two and send once. What is too old or malformed is dropped, so one bad sample cannot hold the rest back. */
usageRoutes.post('/batch',async c=>{const {samples}=await input(c,z.object({samples:z.array(z.unknown()).min(1).max(60)}).strict()),u=currentUser(c),good=samples.flatMap(value=>{const read=sample.safeParse(value);return read.success&&read.data.ownerUserId===u.id&&!outside(read.data)?[read.data]:[];});return c.json({recorded:good.length>0&&await record(c.env,u,good),taken:good.length},201);});
usageRoutes.get('/admin/today',async c=>{
 const scope=await resolveAdminScope(c.env,currentUser(c),c.req.query('universityId'),'analytics.view'),db=database(c.env);
 const window=reportWindow(c.req.query('date'));
 const scoped=sql`(${scope}::uuid is null or s.institution_id=${scope}::uuid)and s.ended_at>=${window.start}::timestamptz and s.ended_at<${window.end}::timestamptz`;
 const ready=firstRow(await db.execute<{ready:boolean}>(sql`select to_regclass('app_private.foreground_usage_samples')is not null ready`))?.ready;
 if(!ready)return c.json({ready:false,message:'Foreground usage awaits the database update.'});
 const [totals,users,screens]=await Promise.all([
  db.execute(sql`select round(coalesce(sum(s.seconds),0),0)::int foreground_seconds,count(distinct s.user_id)::int users,count(*)::int samples,${window.day}::text as "day" from app_private.foreground_usage_samples s where ${scoped}`),
  db.execute(sql`select s.user_id,p.display_name,p.username,round(sum(s.seconds),0)::int foreground_seconds,array_agg(distinct s.platform)platforms from app_private.foreground_usage_samples s left join public.profiles p on p.user_id=s.user_id where ${scoped} group by s.user_id,p.display_name,p.username order by foreground_seconds desc limit 500`),
  db.execute(sql`select s.screen,round(sum(s.seconds),0)::int foreground_seconds from app_private.foreground_usage_samples s where ${scoped} group by s.screen order by foreground_seconds desc limit 30`)
 ]);
 c.header('Cache-Control','private, no-store');
 return c.json({ready:true,totals:firstRow(totals),users:users.rows,screens:screens.rows,timeZone:'Africa/Lagos',definition:'Measured time while KampusOne is visible in the foreground, sampled in intervals of at most one minute. Background and other apps are excluded. Multiple devices are added together. Offline samples can arrive for 48 hours; this is not Android’s system screen-time report.'});
});
