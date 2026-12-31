import {legacyHistory,redactPost,groupEvents} from "../lib/group-history";
import { groupTags, mentionedMember, studyNotices } from "../lib/group-mentions";
import { openGroupsOnly } from "../lib/closed-groups";
import { groupEngagementRoutes, engagementFields,validQuote } from "./group-engagement";
import {groupStudyRoutes} from "./group-study";
import {deliverCommunityPush} from '../services/community-push';
import {groupQuiz,recordQuiz,sameQuiz} from '../lib/group-quizzes';
import {Hono} from 'hono';
import {sql} from 'drizzle-orm';
import {z} from '@kampusone/contracts';
import {database,firstRow,sqlClient} from '../lib/database';
import {id,input} from '../lib/input';
import {AppError} from '../lib/errors';
import {recordAudit} from '../lib/audit';
import {currentUser,requireAuth} from '../middleware/auth';
import type {Bindings,Variables} from '../types';
export const studentGroupRoutes=new Hono<{Bindings:Bindings;Variables:Variables}>();
studentGroupRoutes.use('/*',requireAuth);
studentGroupRoutes.use('/:id/*',openGroupsOnly);
type Group={id:string;institution_id:string;owner_user_id:string;kind:string;name:string;description:string;guidelines:string;guidelines_version:number;keywords:string[];avatar_media_id:string|null;cover_media_id:string|null;members_can_post:boolean;joined_at:string|null;member_role:string|null;notifications_enabled:boolean|null};
const canPublish=(group:Group)=>!!group.joined_at&&(group.kind==='STUDY_GROUP'||group.member_role==='ADMIN');
const mediaUrl=(c:any,mediaId:string|null)=>mediaId?`${(c.env?.PUBLIC_API_ORIGIN??new URL(c.req.url).origin).replace(/\/$/,'')}/v1/media/${mediaId}`:null;
async function access(c:any,membership=false,withSummary=false){
 const u=currentUser(c),target=id(c.req.param('id'));
 const summary=withSummary?sql`,
 (select count(*)::int from public.student_group_members sm where sm.group_id=g.id) members,
 (select r.status from app_private.community_join_requests r where r.group_id=g.id and r.institution_id=g.institution_id and r.user_id=${u.id}::uuid limit 1) request_status,
 case when m.role='ADMIN' then (select count(*)::int from app_private.community_join_requests r where r.group_id=g.id and r.institution_id=g.institution_id and r.status='PENDING') end pending_requests`:sql``;
 const group=firstRow(await database(c.env).execute<Group>(sql`select g.*,m.joined_at,m.role member_role,m.notifications_enabled ${summary} from public.student_groups g left join public.student_group_members m on m.group_id=g.id and m.user_id=${u.id}::uuid where g.id=${target}::uuid and g.institution_id=${u.universityId}::uuid`));
 if(!group)throw new AppError(404,'NOT_FOUND','Community not found.');
 if(membership&&!group.joined_at)throw new AppError(403,'FORBIDDEN','Join this group to see its posts and study insights.');
 return {u,group};
}
studentGroupRoutes.post('/',async c=>{
 const u=currentUser(c);if(!u.universityId)throw new AppError(409,'CONFLICT','Choose your university first.');
 const d=await input(c,z.object({kind:z.enum(['COMMUNITY','STUDY_GROUP']),name:z.string().trim().min(3).max(100),description:z.string().trim().max(1000).default(''),keywords:z.array(z.string().trim().min(1).max(40)).max(12).default([]),requestId:z.string().uuid()}).strict());
 const client=sqlClient(c.env);
 const results=await client.transaction([
  client`select pg_advisory_xact_lock(hashtextextended(${u.id+'-groups'},0))`,
  client`insert into public.student_groups(institution_id,owner_user_id,kind,name,description,keywords,request_id) select ${u.universityId}::uuid,${u.id}::uuid,${d.kind},${d.name},${d.description},${d.keywords}::text[],${d.requestId}::uuid where (select count(*) from public.student_groups where owner_user_id=${u.id}::uuid)<20 on conflict(owner_user_id,request_id) do nothing returning id`,
  client`insert into public.student_group_members(group_id,institution_id,user_id,role) select id,institution_id,${u.id}::uuid,'ADMIN' from public.student_groups where owner_user_id=${u.id}::uuid and request_id=${d.requestId}::uuid on conflict do nothing`,
  client`select id,kind,name,description,keywords from public.student_groups where owner_user_id=${u.id}::uuid and request_id=${d.requestId}::uuid`,
 ]);
 const group=results[3]?.[0];if(!group)throw new AppError(409,'CONFLICT','You can create up to 20 communities and study groups.');if(group.kind!==d.kind||group.name!==d.name||group.description!==d.description||JSON.stringify(group.keywords)!==JSON.stringify(d.keywords))throw new AppError(409,'CONFLICT','This create request belongs to a different group. Start a new request.');
 return c.json({group},results[1]?.length?201:200);
});
studentGroupRoutes.get('/:id',async c=>{
 const {group}=await access(c,false,true);
 return c.json({group:{...group,quiz_enabled:true,admin_assignment:true,members_can_post:group.kind==="STUDY_GROUP",avatar_url:mediaUrl(c,group.avatar_media_id),cover_url:mediaUrl(c,group.cover_media_id)},canPost:canPublish(group)});
});
studentGroupRoutes.patch('/:id',async c=>{
 const {u,group}=await access(c,true);if(group.member_role!=='ADMIN')throw new AppError(403,'FORBIDDEN','Only community admins can edit the community.');
 const d=await input(c,z.object({name:z.string().trim().min(3).max(100),description:z.string().trim().max(1000),guidelines:z.string().trim().max(5000).optional(),membersCanPost:z.boolean(),avatarMediaId:z.string().uuid().nullable().optional(),coverMediaId:z.string().uuid().nullable().optional()}).strict());
 for(const mediaId of [d.avatarMediaId,d.coverMediaId])if(mediaId && mediaId!==group.avatar_media_id && mediaId!==group.cover_media_id){const media=firstRow(await database(c.env).execute(sql`select id from public.media_objects where id=${mediaId}::uuid and owner_user_id=${u.id}::uuid and institution_id=${u.universityId}::uuid and kind='post' and content_type like 'image/%' and deleted_at is null`));if(!media)throw new AppError(400,'BAD_REQUEST','Choose a community photo uploaded by your account.');}
 const avatar=d.avatarMediaId===undefined?group.avatar_media_id:d.avatarMediaId,cover=d.coverMediaId===undefined?group.cover_media_id:d.coverMediaId;
 await database(c.env).execute(sql`update public.student_groups g set name=${d.name},description=${d.description},guidelines=${d.guidelines??group.guidelines},guidelines_version=guidelines_version+case when guidelines is distinct from ${d.guidelines??group.guidelines} then 1 else 0 end,members_can_post=(g.kind='STUDY_GROUP'),avatar_media_id=${avatar}::uuid,cover_media_id=${cover}::uuid where g.id=${group.id}::uuid and g.institution_id=${u.universityId}::uuid and exists(select 1 from public.student_group_members m where m.group_id=g.id and m.user_id=${u.id}::uuid and m.role='ADMIN')`);
 await recordAudit(c.env,{actorUserId:u.id,universityId:u.universityId,action:'community.profile.updated',targetType:'student_group',targetId:group.id,requestId:c.get('requestId'),metadata:{membersCanPost:group.kind==='STUDY_GROUP',avatarMediaId:avatar}});
 return c.json({status:'saved'});
});
studentGroupRoutes.get('/:id/members',async c=>{
 const {u,group}=await access(c);
 const search=(c.req.query('q')||'').trim().slice(0,80);
 const rows=await database(c.env).execute(sql`select m.user_id,m.role,p.display_name,p.username,p.profile_image_url avatar_url,coalesce((to_jsonb(p)->>'public_badge_verified')::boolean,p.verification_status::text='VERIFIED',false) as verified,coalesce(to_jsonb(p)->>'public_badge_kind','STANDARD') as badge_kind from public.student_group_members m join public.profiles p on p.user_id=m.user_id and p.university_id=${u.universityId}::uuid and p.deleted_at is null join public.users u on u.id=m.user_id and u.status::text='ACTIVE' and u.deleted_at is null where m.group_id=${group.id}::uuid
 and strpos(lower(coalesce(p.username,'')||' '||p.display_name),lower(${search}::text))>0
 and not exists(select 1 from public.user_blocks b where (b.blocker_id=${u.id}::uuid and b.blocked_id=m.user_id) or (b.blocked_id=${u.id}::uuid and b.blocker_id=m.user_id)) order by (lower(p.username)=lower(${search}::text)) desc nulls last,(m.role='ADMIN') desc,m.joined_at limit 100`);
 return c.json({members:rows.rows});
});
studentGroupRoutes.patch('/:id/notifications',async c=>{
 const {u,group}=await access(c,true);const d=await input(c,z.object({enabled:z.boolean()}).strict());
 await database(c.env).execute(sql`update public.student_group_members set notifications_enabled=${group.kind==='COMMUNITY'&&d.enabled} where group_id=${group.id}::uuid and user_id=${u.id}::uuid and institution_id=${u.universityId}::uuid`);
 return c.json({notificationsEnabled:group.kind==='COMMUNITY'&&d.enabled});
});
studentGroupRoutes.post('/:id/join',async c=>{
 const {u,group}=await access(c);
 if(group.joined_at)return c.json({status:'joined'});
 if(group.kind==='COMMUNITY'){
  // Keep the approval boundary for existing moderated communities. Current
  // builds request membership using a public profile, without a student form.
  const form=await input(c,z.union([
   z.object({profileOnly:z.literal(true),guidelinesVersion:z.number().int().min(1),guidelinesAccepted:z.literal(true)}).strict(),
   z.object({fullName:z.string().trim().min(2).max(120),matriculationNumber:z.string().trim().min(2).max(60),department:z.string().trim().min(2).max(180),level:z.string().trim().min(1).max(30),nickname:z.string().trim().min(1).max(60),guidelinesVersion:z.number().int().min(1),guidelinesAccepted:z.literal(true)}).strict()
  ]));
  const profile='profileOnly' in form?firstRow(await database(c.env).execute<{display_name:string;username:string}>(sql`select p.display_name,p.username from public.profiles p where p.user_id=${u.id}::uuid and p.university_id=${u.universityId}::uuid and p.deleted_at is null`)):null;
  if('profileOnly' in form&&!profile)throw new AppError(409,'CONFLICT','Your student profile is unavailable.');
  const d='profileOnly' in form?{
   fullName:(profile?.display_name?.trim()||profile?.username||'Student').padEnd(2,'.').slice(0,120),
   nickname:(profile?.username||'Student').slice(0,60),
   matriculationNumber:'Not shared',department:'Not shared',level:'Not shared',guidelinesVersion:form.guidelinesVersion
  }:form;
  const request=firstRow(await database(c.env).execute(sql`insert into app_private.community_join_requests(group_id,institution_id,user_id,full_name,matriculation_number,department,level,nickname,guidelines_version,guidelines_snapshot)
   select g.id,g.institution_id,${u.id}::uuid,${d.fullName},${d.matriculationNumber},${d.department},${d.level},${d.nickname},g.guidelines_version,g.guidelines from public.student_groups g
   where g.id=${group.id}::uuid and g.institution_id=${u.universityId}::uuid and g.guidelines_version=${d.guidelinesVersion}
   on conflict(group_id,user_id) do update set full_name=excluded.full_name,matriculation_number=excluded.matriculation_number,department=excluded.department,level=excluded.level,nickname=excluded.nickname,guidelines_version=excluded.guidelines_version,guidelines_snapshot=excluded.guidelines_snapshot,guidelines_accepted_at=now(),status='PENDING',reviewed_at=null,reviewed_by=null where community_join_requests.status<>'APPROVED' returning id,status`));
  if(!request)throw new AppError(409,'CONFLICT','The community guidelines changed. Review them again before joining.');
  return c.json({status:'pending',request},202);
 }
 await database(c.env).execute(sql`insert into public.student_group_members(group_id,institution_id,user_id) values(${group.id}::uuid,${u.universityId}::uuid,${u.id}::uuid) on conflict do nothing`);
 return c.json({status:'joined'});
});
studentGroupRoutes.get('/:id/requests',async c=>{
 const {u,group}=await access(c,true);if(group.member_role!=='ADMIN')throw new AppError(403,'FORBIDDEN','Only community admins can review subscription requests.');
 const rows=await database(c.env).execute(sql`select r.id,r.user_id,r.full_name,r.matriculation_number,r.department,r.level,r.nickname,r.guidelines_version,r.guidelines_accepted_at,r.created_at,p.username,p.profile_image_url avatar_url from app_private.community_join_requests r join public.profiles p on p.user_id=r.user_id and p.university_id=r.institution_id and p.deleted_at is null where r.group_id=${group.id}::uuid and r.institution_id=${u.universityId}::uuid and r.status='PENDING'
   and exists(select 1 from public.student_group_members me where me.group_id=r.group_id and me.user_id=${u.id}::uuid and me.institution_id=r.institution_id and me.role='ADMIN')
   order by r.created_at,r.id limit 200`);
 return c.json({requests:rows.rows});
});
studentGroupRoutes.post('/:id/requests/review',async c=>{
 const {u,group}=await access(c,true);if(group.member_role!=='ADMIN')throw new AppError(403,'FORBIDDEN','Only community admins can approve subscription requests.');
 const d=await input(c,z.object({ids:z.array(z.string().uuid()).max(200).default([]),all:z.boolean().default(false),decision:z.enum(['APPROVED','DECLINED'])}).strict());
 if(!d.all&&!d.ids.length)throw new AppError(400,'BAD_REQUEST','Select at least one request.');
 const reviewed=firstRow(await database(c.env).execute(sql`select app_private.review_community_join_requests(${group.id}::uuid,${u.id}::uuid,${u.universityId}::uuid,${"{"+d.ids.join(",")+"}"}::uuid[],${d.all},${d.decision}) as count`));
 await recordAudit(c.env,{actorUserId:u.id,universityId:u.universityId,action:'community.requests.reviewed',targetType:'student_group',targetId:group.id,requestId:c.get('requestId'),metadata:{decision:d.decision,count:reviewed?.count??0}});
 return c.json({reviewed:reviewed?.count??0});
});
studentGroupRoutes.delete('/:id/join',async c=>{
 const {u,group}=await access(c,true);if(group.owner_user_id===u.id)throw new AppError(409,'CONFLICT','The creator must remain in the group.');
 const removed=firstRow(await database(c.env).execute(sql`with leaving as (
   select g.id,g.institution_id from public.student_groups g
   where g.id=${group.id}::uuid and g.institution_id=${u.universityId}::uuid and g.owner_user_id<>${u.id}::uuid for update of g
 ), removed as (
   delete from public.student_group_members m using leaving g where m.group_id=g.id and m.institution_id=g.institution_id
   and m.user_id=${u.id}::uuid returning m.group_id
 ), stopped as (
   update public.student_group_study_sessions set ended_at=least(now(),started_at+interval '12 hours')
   where group_id in (select group_id from removed) and institution_id=${u.universityId}::uuid and user_id=${u.id}::uuid and ended_at is null
 ), notices as (
   delete from public.in_app_notifications n using removed x where n.user_id=${u.id}::uuid and n.institution_id=${u.universityId}::uuid
   and n.path like '/community?id='||x.group_id||'&kind=%'
 ) select group_id from removed`));
 if(!removed) throw new AppError(409,'CONFLICT','Group ownership changed. Refresh and try again.');
 return c.json({status:'left'});
});
studentGroupRoutes.post('/:id/members',async c=>{
 const {u,group}=await access(c,true);if(group.member_role!=='ADMIN')throw new AppError(403,'FORBIDDEN','Only community admins can add members.');
 const d=await input(c,z.object({username:z.string().trim().min(3).max(30)}).strict());
 const added=firstRow(await database(c.env).execute(sql`insert into public.student_group_members(group_id,institution_id,user_id) select ${group.id}::uuid,${u.universityId}::uuid,p.user_id from public.profiles p join public.users target on target.id=p.user_id and target.status::text='ACTIVE' and target.deleted_at is null
   join public.student_group_members me on me.group_id=${group.id}::uuid and me.user_id=${u.id}::uuid and me.role='ADMIN' and me.institution_id=p.university_id
   where p.university_id=${u.universityId}::uuid and p.deleted_at is null and lower(p.username)=lower(${d.username.replace(/^@/,'')})
   and not exists(select 1 from public.user_blocks b where (b.blocker_id=me.user_id and b.blocked_id=p.user_id) or (b.blocker_id=p.user_id and b.blocked_id=me.user_id))
   and not exists(select 1 from public.account_restrictions r where r.user_id=p.user_id and r.revoked_at is null
     and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()))
   on conflict do nothing returning user_id`));
 if(!added)throw new AppError(409,'CONFLICT','That student is already a member, or their username was not found at your university.');return c.json({status:'added'},201);
});
studentGroupRoutes.get('/:id/posts',async c=>{
 const {u,group}=await access(c,true);
 const focus=c.req.query('post')?id(c.req.query('post')!):null;
 const before=c.req.query('before')?id(c.req.query('before')!):null,thread=c.req.query('replies')?id(c.req.query('replies')!):null;
 const history=c.req.query('timeline')==='yes' && c.req.query('files')!=='yes';
 const source=history?legacyHistory(group.id,u.id):sql`public.student_group_posts`;
 const rows=await database(c.env).execute(sql`select ${c.req.query("thread")==="yes"?engagementFields(true,u.id):sql``} ${groupQuiz(true,u.id)} p.*,case when p.is_kira then 'Kira' else coalesce(nullif(author_member.nickname,''),pr.display_name) end display_name,pr.username,case when not p.is_kira then pr.profile_image_url end avatar_url,
  f.content_type,f.original_name,f.size_bytes,f.kind media_kind,r.id quoted_id,left(r.body,160) reply_body,rf.id reply_media_id,rf.content_type reply_media_type,rf.kind reply_media_kind,
  case when r.is_kira then 'Kira' else rp.display_name end reply_author,
  (select count(*)::int from public.student_group_posts z where z.group_id=p.group_id and z.reply_to=p.id
   and not exists(select 1 from app_private.student_group_hidden h where h.post_id=z.id and h.user_id=${u.id}::uuid)
   and not exists(select 1 from public.user_blocks b where (b.blocker_id=z.author_user_id and b.blocked_id=${u.id}::uuid) or (b.blocked_id=z.author_user_id and b.blocker_id=${u.id}::uuid))) replies,coalesce((to_jsonb(pr)->>'public_badge_verified')::boolean,pr.verification_status::text='VERIFIED',false) as verified,coalesce(to_jsonb(pr)->>'public_badge_kind','STANDARD') as badge_kind,(select count(*)::int from public.student_group_comments where post_id=p.id) comment_count,(select count(*)::int from public.student_group_post_likes where post_id=p.id) like_count,exists(select 1 from public.student_group_post_likes where post_id=p.id and user_id=${u.id}::uuid) liked_by_me,(select option_index from public.student_group_votes where post_id=p.id and user_id=${u.id}::uuid) my_vote,coalesce((select jsonb_agg(jsonb_build_object('index',v.option_index,'count',v.n)) from(select option_index,count(*)::int n from public.student_group_votes where post_id=p.id group by option_index)v),'[]'::jsonb) votes from ${source} p join public.profiles pr on pr.user_id=p.author_user_id left join public.student_group_members author_member on author_member.group_id=p.group_id and author_member.user_id=p.author_user_id
 left join public.media_objects f on f.id=p.media_id and f.owner_user_id=p.author_user_id and f.institution_id=p.institution_id and f.deleted_at is null
 left join ${source} r on r.group_id=p.group_id and r.id=${history?sql`coalesce(p.reply_to,p.removed_parent)`:sql`p.reply_to`}
 and not exists(select 1 from app_private.student_group_hidden h where h.post_id=r.id and h.user_id=${u.id}::uuid)
 and not exists(select 1 from public.user_blocks b where (b.blocker_id=r.author_user_id and b.blocked_id=${u.id}::uuid) or (b.blocked_id=r.author_user_id and b.blocker_id=${u.id}::uuid))
 left join public.media_objects rf on rf.id=r.media_id and rf.owner_user_id=r.author_user_id and rf.institution_id=p.institution_id and rf.kind in ('message','post') and rf.deleted_at is null
 left join public.profiles rp on rp.user_id=r.author_user_id and rp.university_id=p.institution_id and rp.deleted_at is null
 where p.group_id=${group.id}::uuid and p.institution_id=${u.universityId}::uuid and pr.university_id=p.institution_id and pr.deleted_at is null
 and exists(select 1 from public.student_group_members me where me.group_id=p.group_id and me.institution_id=p.institution_id and me.user_id=${u.id}::uuid)
 and not exists(select 1 from app_private.student_group_hidden h where h.post_id=p.id and h.user_id=${u.id}::uuid)
 and not exists(select 1 from public.user_blocks b where (b.blocker_id=p.author_user_id and b.blocked_id=${u.id}::uuid) or (b.blocked_id=p.author_user_id and b.blocker_id=${u.id}::uuid))
 and (not ${c.req.query('files')==='yes'} or f.id is not null)
 and (${focus}::uuid is null or p.id=${focus}::uuid)
 and (${thread}::uuid is null or r.id=${thread}::uuid)
 and (${before}::uuid is null or (p.created_at,p.id)<(select b.created_at,b.id from ${source} b where b.id=${before}::uuid and b.group_id=p.group_id))
 order by p.created_at desc,p.id desc limit ${c.req.query('thread')==='yes'?60:100}`);
 const events=history&&!focus&&!thread?await groupEvents(c.env,true,group.id,u.id,group.institution_id,rows.rows,before):[];
 return c.json({events,posts:rows.rows.map((post:any)=>{
   const {removed_parent:_,...visible}=post;
   return redactPost({...visible,reply_to:post.quoted_id,media_url:mediaUrl(c,post.media_id??null)},true);
 })});
});
studentGroupRoutes.post('/:id/posts',async c=>{
 const {u,group}=await access(c,true);if(!canPublish(group))throw new AppError(403,'FORBIDDEN','This community currently allows only admin posts.');
 const d=await input(c,z.object({title:z.string().trim().max(140).default(''),body:z.string().trim().max(5000).default(''),mediaId:z.string().uuid().nullable().optional(),urgent:z.boolean().default(false),venue:z.string().trim().max(180).optional(),quoteCommentId:z.string().uuid().optional(),replyTo:z.string().uuid().optional(),question:z.boolean().default(false),answer:z.string().trim().min(1).max(3000).optional(),correct:z.number().int().min(0).max(5).optional(),pollOptions:z.array(z.string().trim().min(1).max(120)).max(6).default([]),requestId:z.string().uuid()}).strict());
 if((!d.body&&(!d.mediaId||d.question||d.pollOptions.length))||(d.answer&&!d.question)||(d.question&&d.pollOptions.length))throw new AppError(400,'BAD_REQUEST','Write a message or add a file.');
 if((d.correct!==undefined&&d.correct>=d.pollOptions.length)||d.pollOptions.length===1||new Set(d.pollOptions.map(v=>v.toLowerCase())).size!==d.pollOptions.length)throw new AppError(400,'BAD_REQUEST','A poll needs 2 to 6 different options.');
 if(d.urgent&&group.member_role!=='ADMIN')throw new AppError(403,'FORBIDDEN','Only an admin can send urgent alerts.');
 if(d.mediaId){const media=firstRow(await database(c.env).execute(sql`select id from public.media_objects where id=${d.mediaId}::uuid and owner_user_id=${u.id}::uuid and institution_id=${u.universityId}::uuid and (kind='message' or (kind='post' and content_type like 'image/%')) and deleted_at is null`));if(!media)throw new AppError(400,'BAD_REQUEST','Choose a file uploaded by your account.');}
 const title=(d.title||d.body.split('\n')[0]?.trim()||'Photo').slice(0,140);
 const post=firstRow(await database(c.env).execute<{id:string;inserted:boolean}>(sql`with posted as (insert into public.student_group_posts(group_id,institution_id,author_user_id,request_id,title,body,media_id,urgent,venue,poll_options,author_role,reply_to,question,answer,quote_comment_id) select g.id,g.institution_id,${u.id}::uuid,${d.requestId}::uuid,${title},${d.body},${d.mediaId??null}::uuid,${d.urgent},${d.venue??null},${JSON.stringify(d.pollOptions)}::jsonb,m.role,${d.replyTo??null}::uuid,${d.question},${d.answer??null},${d.quoteCommentId??null}::uuid from public.student_groups g join public.student_group_members m on m.group_id=g.id and m.user_id=${u.id}::uuid where g.id=${group.id}::uuid and g.institution_id=${u.universityId}::uuid and (g.kind='STUDY_GROUP' or m.role='ADMIN')
 and (${validQuote(true,d.quoteCommentId,d.replyTo,u.id)}) and (${d.replyTo??null}::uuid is null or exists(select 1 from public.student_group_posts a where a.group_id=g.id and a.id=${d.replyTo??null}::uuid
 and not exists(select 1 from app_private.student_group_hidden h where h.post_id=a.id and h.user_id=m.user_id)
 and not exists(select 1 from public.user_blocks b where (b.blocker_id=a.author_user_id and b.blocked_id=m.user_id) or (b.blocked_id=a.author_user_id and b.blocker_id=m.user_id)))) and (not ${d.urgent} or m.role='ADMIN') on conflict(author_user_id,request_id) do update set request_id=excluded.request_id where not student_group_posts.is_kira and student_group_posts.group_id=excluded.group_id and student_group_posts.question=excluded.question and student_group_posts.answer is not distinct from excluded.answer and student_group_posts.quote_comment_id is not distinct from excluded.quote_comment_id and student_group_posts.reply_to is not distinct from excluded.reply_to and student_group_posts.title=excluded.title and student_group_posts.body=excluded.body and student_group_posts.media_id is not distinct from excluded.media_id and student_group_posts.poll_options=excluded.poll_options and student_group_posts.urgent=excluded.urgent and student_group_posts.venue is not distinct from excluded.venue ${sameQuiz(true,d.correct)}
 returning id,group_id,author_user_id author,(xmax=0) inserted), ${recordQuiz(true,d.correct)} ${studyNotices(d.body)}
 select id,inserted from posted`));
 if(!post)throw new AppError(409,'CONFLICT','This save request belongs to a different post. Start a new draft.');
 const tags=groupTags(d.body);
 if(group.kind==='COMMUNITY' && (tags.all || tags.handles.length)){
   const prefix=(d.urgent?'community-urgent:':'community-post:')+post.id+':';
   await database(c.env).execute(sql`with revised as (
    update public.in_app_notifications n set path=n.path||'&post='||${post.id}::text,
    body=coalesce('@'||a.username,a.display_name,'A member')||' mentioned you.'
    from public.profiles p, public.profiles a
    where n.institution_id=${u.universityId}::uuid and n.actor_user_id=${u.id}::uuid
    and a.user_id=n.actor_user_id and p.user_id=n.user_id and p.university_id=n.institution_id
    and n.dedupe_key=${prefix}::text||n.user_id and n.path not like '%&post=%' and ${mentionedMember(d.body)}
    returning n.body,n.dedupe_key)
    update app_private.notification_outbox o set body=r.body from revised r
    where o.dedupe_key=r.dedupe_key and o.channel='PUSH' and o.state='PENDING'`);
 }
 try{c.executionCtx.waitUntil(deliverCommunityPush(c.env).catch(()=>undefined));}catch{/* Cron drains queued delivery outside Worker runtimes. */}return c.json({post:{id:post.id}},201);
});
studentGroupRoutes.delete('/:id/posts/:postId',async c=>{
 const {u,group}=await access(c,true),postId=id(c.req.param('postId'));
 const result=await database(c.env).execute<{id:string;author_user_id:string}>(sql`with removed as (
   delete from public.student_group_posts p using public.student_group_members m
   where p.id=${postId}::uuid and p.group_id=${group.id}::uuid and p.institution_id=${u.universityId}::uuid
   and m.group_id=p.group_id and m.institution_id=p.institution_id and m.user_id=${u.id}::uuid and (p.author_user_id=m.user_id or m.role='ADMIN')
   returning p.id,p.author_user_id,p.institution_id
 ), notices as (
   delete from public.in_app_notifications n using removed p where n.institution_id=p.institution_id and
   n.dedupe_key in ('community-post:'||p.id||':'||n.user_id,'community-urgent:'||p.id||':'||n.user_id,'study-tag:'||p.id||':'||n.user_id)
 ) select id,author_user_id from removed`);
 const deleted=firstRow(result);if(!deleted)throw new AppError(404,'NOT_FOUND','Post not found or you cannot delete it.');
 if(deleted.author_user_id!==u.id)await database(c.env).execute(sql`update app_private.removed_group_posts set by_admin=true where id=${postId}::uuid and group_id=${group.id}::uuid and institution_id=${u.universityId}::uuid`);
 await recordAudit(c.env,{actorUserId:u.id,universityId:u.universityId,action:'community.post.deleted',targetType:'student_group_post',targetId:postId,requestId:c.get('requestId'),metadata:{groupId:group.id,ownPost:deleted.author_user_id===u.id}});
 return c.json({deleted:true});
});
studentGroupRoutes.get('/:id/likes',async c=>{
 const {u,group}=await access(c,true),ids=z.array(z.string().uuid()).min(1).max(50).safeParse((c.req.query('ids')??'').split(','));
 if(!ids.success)throw new AppError(400,'BAD_REQUEST','Choose valid community posts.');
 const result=await database(c.env).execute(sql`select p.id,exists(select 1 from public.student_group_post_likes l where l.post_id=p.id and l.user_id=${u.id}::uuid) liked,(select count(*)::int from public.student_group_post_likes l where l.post_id=p.id) like_count from public.student_group_posts p where p.id=any(${'{'+ids.data.join(',')+'}'}::uuid[]) and p.group_id=${group.id}::uuid and p.institution_id=${u.universityId}::uuid`);
 return c.json({likes:result.rows});
});
studentGroupRoutes.put('/:id/posts/:postId/like',async c=>{
 const {u,group}=await access(c,true),postId=id(c.req.param('postId'));
 const result=firstRow(await database(c.env).execute(sql`with target as(select id,group_id,institution_id from public.student_group_posts where id=${postId}::uuid and group_id=${group.id}::uuid and institution_id=${u.universityId}::uuid),added as(insert into public.student_group_post_likes(post_id,group_id,institution_id,user_id) select id,group_id,institution_id,${u.id}::uuid from target on conflict(post_id,user_id) do nothing returning post_id) select target.id,true liked,((select count(*) from public.student_group_post_likes l where l.post_id=target.id)+(select count(*) from added))::int like_count from target`));
 if(!result)throw new AppError(404,'NOT_FOUND','Post not found.');return c.json(result);
});
studentGroupRoutes.delete('/:id/posts/:postId/like',async c=>{
 const {u,group}=await access(c,true),postId=id(c.req.param('postId'));
 const result=firstRow(await database(c.env).execute(sql`with target as(select id from public.student_group_posts where id=${postId}::uuid and group_id=${group.id}::uuid and institution_id=${u.universityId}::uuid),removed as(delete from public.student_group_post_likes where post_id=${postId}::uuid and group_id=${group.id}::uuid and institution_id=${u.universityId}::uuid and user_id=${u.id}::uuid returning post_id) select target.id,false liked,greatest(0,(select count(*) from public.student_group_post_likes l where l.post_id=target.id)-(select count(*) from removed))::int like_count from target`));
 if(!result)throw new AppError(404,'NOT_FOUND','Post not found.');return c.json(result);
});
studentGroupRoutes.get('/:id/posts/:postId/comments',async c=>{
 const {u,group}=await access(c,true);
 const rows=await database(c.env).execute(sql`select c.id,c.body,c.media_id,c.created_at,c.author_user_id,p.display_name,p.username,p.profile_image_url avatar_url,coalesce((to_jsonb(p)->>'public_badge_verified')::boolean,p.verification_status::text='VERIFIED',false) as verified,coalesce(to_jsonb(p)->>'public_badge_kind','STANDARD') as badge_kind from public.student_group_comments c join public.profiles p on p.user_id=c.author_user_id where c.group_id=${group.id}::uuid and c.post_id=${id(c.req.param('postId'))}::uuid and c.institution_id=${u.universityId}::uuid order by c.created_at,c.id limit 200`);return c.json({comments:rows.rows.map((comment:any)=>({...comment,media_url:mediaUrl(c,comment.media_id??null)}))});
});
studentGroupRoutes.post('/:id/posts/:postId/comments',async c=>{
 const {u,group}=await access(c,true);if(!canPublish(group))throw new AppError(403,'FORBIDDEN','Only admins can post announcements.');const d=await input(c,z.object({body:z.string().trim().max(2000).default(''),mediaId:z.string().uuid().nullable().optional(),requestId:z.string().uuid().optional()}).strict());
 if(!d.body&&!d.mediaId)throw new AppError(400,'BAD_REQUEST','Write a reply or add an image.');
 if(d.mediaId){const media=firstRow(await database(c.env).execute(sql`select id from public.media_objects where id=${d.mediaId}::uuid and owner_user_id=${u.id}::uuid and institution_id=${u.universityId}::uuid and kind='post' and content_type like 'image/%' and deleted_at is null`));if(!media)throw new AppError(400,'BAD_REQUEST','Choose an image uploaded by your account.');}
 const comment=firstRow(await database(c.env).execute(sql`insert into public.student_group_comments(post_id,group_id,institution_id,author_user_id,body,media_id,request_id) select id,group_id,institution_id,${u.id}::uuid,${d.body},${d.mediaId??null}::uuid,${d.requestId??null}::uuid from public.student_group_posts where id=${id(c.req.param('postId'))}::uuid and group_id=${group.id}::uuid and institution_id=${u.universityId}::uuid on conflict(author_user_id,request_id) do update set request_id=excluded.request_id where student_group_comments.post_id=excluded.post_id and student_group_comments.group_id=excluded.group_id and student_group_comments.body=excluded.body and student_group_comments.media_id is not distinct from excluded.media_id returning id`));if(!comment)throw new AppError(404,'NOT_FOUND','Post not found.');return c.json({comment},201);
});
studentGroupRoutes.delete('/:id/posts/:postId/comments/:commentId',async c=>{
 const {u,group}=await access(c,true);const result=await database(c.env).execute(sql`delete from public.student_group_comments where id=${id(c.req.param('commentId'))}::uuid and post_id=${id(c.req.param('postId'))}::uuid and group_id=${group.id}::uuid and institution_id=${u.universityId}::uuid and(author_user_id=${u.id}::uuid or ${group.member_role}='ADMIN') returning id`);if(!firstRow(result))throw new AppError(404,'NOT_FOUND','Comment not found or you cannot delete it.');return c.json({deleted:true});
});
studentGroupRoutes.post('/:id/posts/:postId/vote',async c=>{
 const {u,group}=await access(c,true),d=await input(c,z.object({optionIndex:z.number().int().min(0).max(5)}).strict()),postId=id(c.req.param('postId'));
 // A quiz answer is final. A poll choice can change. Hidden and blocked posts take no votes.
 const vote=firstRow(await database(c.env).execute(sql`insert into public.student_group_votes(post_id,group_id,institution_id,user_id,option_index)
  select p.id,p.group_id,p.institution_id,m.user_id,${d.optionIndex}
  from public.student_group_posts p join public.student_group_members m on m.group_id=p.group_id and m.institution_id=p.institution_id and m.user_id=${u.id}::uuid
  where p.id=${postId}::uuid and p.group_id=${group.id}::uuid and p.institution_id=${u.universityId}::uuid and jsonb_array_length(p.poll_options)>${d.optionIndex}
   and not exists(select 1 from app_private.student_group_hidden h where h.post_id=p.id and h.user_id=m.user_id)
   and not exists(select 1 from public.user_blocks b where (b.blocker_id=p.author_user_id and b.blocked_id=m.user_id) or (b.blocked_id=p.author_user_id and b.blocker_id=m.user_id))
  on conflict(post_id,user_id) do update set option_index=excluded.option_index
   where student_group_votes.option_index=excluded.option_index or not exists(select 1 from app_private.group_quizzes q where q.group_post_id=student_group_votes.post_id)
  returning option_index,(select correct from app_private.group_quizzes where group_post_id=${postId}::uuid) correct`));
 if(!vote)throw new AppError(404,'NOT_FOUND','Choice unavailable or answer already saved.');
 return c.json({vote,correct:vote.correct});
});
studentGroupRoutes.route("/",groupStudyRoutes(true));
studentGroupRoutes.route("/",groupEngagementRoutes(true));
studentGroupRoutes.post('/:id/delete',async c=>{
 const {u,group}=await access(c,true);
 const d=await input(c,z.object({ids:z.array(z.string().uuid()).min(1).max(500),scope:z.enum(['me','everyone'])}).strict());
 const ids=[...new Set(d.ids)];
 const allowed=sql`with eligible as (
  select p.id,p.institution_id from public.student_group_posts p join public.student_group_members m
   on m.group_id=p.group_id and m.user_id=${u.id}::uuid and m.institution_id=p.institution_id
  where p.group_id=${group.id}::uuid and p.institution_id=${u.universityId}::uuid and p.id=any(${'{'+ids.join(',')+'}'}::uuid[])
   and (${d.scope==='me'} or p.author_user_id=m.user_id or m.role='ADMIN') for update of p
 ), permitted as (select * from eligible where (select count(*) from eligible)=${ids.length})`;
 const changed=await database(c.env).execute(d.scope==='me'?sql`${allowed}, notices as (
   delete from public.in_app_notifications n using permitted p where n.institution_id=p.institution_id and n.user_id=${u.id}::uuid
   and n.dedupe_key in ('community-post:'||p.id||':'||n.user_id,'community-urgent:'||p.id||':'||n.user_id,'study-tag:'||p.id||':'||n.user_id)
  )
  insert into app_private.student_group_hidden(post_id,institution_id,user_id)
  select id,institution_id,${u.id}::uuid from permitted on conflict do nothing returning post_id`:
 sql`${allowed}, audited as (insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,outcome,metadata)
   select ${u.id}::uuid,institution_id,'community.messages.deleted','student_group',${group.id},'succeeded',jsonb_build_object('messages',jsonb_agg(id)) from permitted group by institution_id),
 notices as (delete from public.in_app_notifications n using permitted p where n.institution_id=p.institution_id and n.dedupe_key in ('community-post:'||p.id||':'||n.user_id,'community-urgent:'||p.id||':'||n.user_id,'study-tag:'||p.id||':'||n.user_id))
 delete from public.student_group_posts p using permitted x where p.id=x.id returning p.id`);
 if(!changed.rows.length)throw new AppError(403,'FORBIDDEN','Only the sender or an admin can delete for everyone.');
 if(d.scope==='everyone') {
   const removed=changed.rows.map(row=>row.id);
   await database(c.env).execute(sql`update app_private.removed_group_posts set by_admin=true
     where group_id=${group.id}::uuid and institution_id=${u.universityId}::uuid
       and id=any(${'{'+removed.join(',')+'}'}::uuid[]) and author_user_id<>${u.id}::uuid`);
 }
 return c.json({deleted:changed.rows.length});
});
