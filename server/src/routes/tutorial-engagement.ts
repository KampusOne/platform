import {sql} from 'drizzle-orm';
import {Hono} from 'hono';
import {z} from '@kampusone/contracts';
import {database,firstRow} from '../lib/database';
import {AppError} from '../lib/errors';
import {id,input} from '../lib/input';
import {requireFeature} from '../lib/features';
import {materialCommerceReady} from '../lib/material-commerce';
import {unblockedAuthor} from '../lib/profile-safety';
import {currentUser} from '../middleware/auth';
import type {Bindings,Variables} from '../types';

export const tutorialEngagementRoutes=new Hono<{Bindings:Bindings;Variables:Variables}>();
async function access(env:Bindings,user:ReturnType<typeof currentUser>,resourceId:string){
 requireFeature(env,'TUTORIALS_ENABLED','Learning resources are unavailable.');
 if(!user.universityId)throw new AppError(403,'FORBIDDEN','Choose your university first.');
 const db=database(env);
 const ready=firstRow(await db.execute<{ready:boolean}>(sql`select to_regclass('app_private.tutorial_resource_views') is not null and to_regclass('app_private.tutorial_resource_likes') is not null and to_regclass('app_private.tutorial_resource_comments') is not null as ready`));
 if(!ready?.ready)throw new AppError(503,'PROVIDER_UNAVAILABLE','Tutorial engagement is not connected yet.');
 const resource=firstRow(await db.execute<{access_model:string;listing_id:string|null;tutor_user_id:string;resource_type:string}>(sql`
    select r.access_model,r.listing_id,r.resource_type,a.user_id as tutor_user_id
    from public.tutorial_resources r join public.agent_profiles a on a.id=r.tutor_profile_id
    where r.id=${resourceId}::uuid and r.university_id=${user.universityId}::uuid
      and r.status='PUBLISHED' and r.deleted_at is null and not r.is_demo
      and a.university_id=r.university_id and a.agent_type='TUTOR' and a.status='ACTIVE'
      and ${unblockedAuthor(user.id,sql`a.user_id`)}
 `));
 if(!resource)throw new AppError(404,'NOT_FOUND','This learning material is unavailable.');
 let allowed=resource.access_model==='FREE';
 if(resource.access_model==='BOOKING_INCLUDED'&&resource.listing_id){
   allowed=!!firstRow(await db.execute(sql`select id from public.tutorial_bookings where listing_id=${resource.listing_id}::uuid and student_user_id=${user.id}::uuid and status in ('CONFIRMED','COMPLETED') limit 1`));
 }
 if(resource.access_model==='PAID'&&await materialCommerceReady(env)){
   allowed=!!firstRow(await db.execute(sql`select id from app_private.tutorial_material_purchases where resource_id=${resourceId}::uuid and student_user_id=${user.id}::uuid and university_id=${user.universityId}::uuid and status='PAID' limit 1`));
 }
 if(!allowed)throw new AppError(403,'FORBIDDEN','Get access to this learning material first.');
 return resource;
}
async function summary(env:Bindings,userId:string,resourceId:string){
 const db=database(env);
 const counts=firstRow(await db.execute(sql`select
 (select count(*)::int from app_private.tutorial_resource_views where resource_id=${resourceId}::uuid) as views,
 (select count(*)::int from app_private.tutorial_resource_likes where resource_id=${resourceId}::uuid) as likes,
 exists(select 1 from app_private.tutorial_resource_likes where resource_id=${resourceId}::uuid and user_id=${userId}::uuid) as liked,
 (select count(*)::int from app_private.tutorial_resource_comments c where c.resource_id=${resourceId}::uuid and c.deleted_at is null and ${unblockedAuthor(userId,sql`c.user_id`)}) as comment_count,
 exists(select 1 from public.learning_saves where resource_id=${resourceId}::uuid and user_id=${userId}::uuid) as saved`));
 const comments=await db.execute(sql`select c.id,c.body,c.created_at,p.display_name,p.profile_image_url,(c.user_id=${userId}::uuid) as mine
 from app_private.tutorial_resource_comments c join public.profiles p on p.user_id=c.user_id and p.deleted_at is null
 where c.resource_id=${resourceId}::uuid and c.deleted_at is null and ${unblockedAuthor(userId,sql`c.user_id`)}
 order by c.created_at desc,c.id desc limit 50`);
 return {...counts,comments:comments.rows};
}
tutorialEngagementRoutes.use('/*',async(c,next)=>{c.header('Cache-Control','private, no-store');await next();});
tutorialEngagementRoutes.get('/:id',async c=>{
 const u=currentUser(c),resourceId=id(c.req.param('id'));await access(c.env,u,resourceId);
 return c.json(await summary(c.env,u.id,resourceId));
});
tutorialEngagementRoutes.put('/:id/view',async c=>{
 const u=currentUser(c),resourceId=id(c.req.param('id'));const r=await access(c.env,u,resourceId);
 if(r.resource_type!=='VIDEO')throw new AppError(400,'BAD_REQUEST','This view is for video lessons.');
 await database(c.env).execute(sql`insert into app_private.tutorial_resource_views(resource_id,user_id)values(${resourceId}::uuid,${u.id}::uuid) on conflict do nothing`);
 return c.json(await summary(c.env,u.id,resourceId));
});
tutorialEngagementRoutes.put('/:id/like',async c=>{
 const u=currentUser(c),resourceId=id(c.req.param('id'));await access(c.env,u,resourceId);const d=await input(c,z.object({liked:z.boolean()}));
 if(d.liked)await database(c.env).execute(sql`insert into app_private.tutorial_resource_likes(resource_id,user_id)values(${resourceId}::uuid,${u.id}::uuid)on conflict do nothing`);
 else await database(c.env).execute(sql`delete from app_private.tutorial_resource_likes where resource_id=${resourceId}::uuid and user_id=${u.id}::uuid`);
 return c.json(await summary(c.env,u.id,resourceId));
});
tutorialEngagementRoutes.post('/:id/comments',async c=>{
 const u=currentUser(c),resourceId=id(c.req.param('id'));await access(c.env,u,resourceId);
 const d=await input(c,z.object({requestId:z.string().uuid(),body:z.string().trim().min(1).max(500)}));
 const inserted=firstRow(await database(c.env).execute(sql`insert into app_private.tutorial_resource_comments(resource_id,user_id,request_id,body)values(${resourceId}::uuid,${u.id}::uuid,${d.requestId}::uuid,${d.body})on conflict(resource_id,user_id,request_id) do update set request_id=excluded.request_id where tutorial_resource_comments.body=excluded.body and tutorial_resource_comments.deleted_at is null returning id`));
 if(!inserted)throw new AppError(409,'CONFLICT','This comment request already exists.');
 return c.json(await summary(c.env,u.id,resourceId),201);
});
tutorialEngagementRoutes.delete('/:id/comments/:commentId',async c=>{
 const u=currentUser(c),resourceId=id(c.req.param('id')),commentId=id(c.req.param('commentId'));const resource=await access(c.env,u,resourceId);
 const removed=firstRow(await database(c.env).execute(sql`update app_private.tutorial_resource_comments set deleted_at=coalesce(deleted_at,now()) where id=${commentId}::uuid and resource_id=${resourceId}::uuid and (user_id=${u.id}::uuid or ${resource.tutor_user_id}::uuid=${u.id}::uuid) returning id`));
 if(!removed)throw new AppError(404,'NOT_FOUND','This comment is unavailable.');
 return c.json(await summary(c.env,u.id,resourceId));
});
