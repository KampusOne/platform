import {createTeamRouter,publicBylines} from "./website-team";
import {cachedVersionedRead} from "../lib/cache-revision";
import {Hono,type Context} from 'hono';
import {sql} from 'drizzle-orm';
import {z} from '@kampusone/contracts';
import {database,firstRow} from '../lib/database';
import {currentUser,requireAuth} from '../middleware/auth';
import {resolveAdminScope} from '../lib/admin-access';
import {input} from '../lib/input';
import {AppError} from '../lib/errors';
import {sha256} from '../lib/security';
import {recordAudit} from '../lib/audit';
import type {Bindings,Variables} from '../types';
export const websiteRoutes=new Hono<{Bindings:Bindings;Variables:Variables}>();
type Settings={waitlist_enabled:boolean;ios_url:string;play_store_url:string};
async function settings(env:Bindings){return firstRow(await database(env).execute<Settings>(sql`select waitlist_enabled,ios_url,play_store_url from app_private.website_settings where singleton`))!;}
async function academicWaitlistReady(env:Bindings){return firstRow(await database(env).execute<{ready:boolean}>(sql`select count(*)=3 as ready from information_schema.columns where table_schema='app_private' and table_name='website_waitlist' and column_name in('faculty','department','current_level')`))?.ready===true;}
type AndroidRelease={sourceSha:string;versionName:string;versionCode:number;apkSha256:string;apkSizeBytes:number;objectKey:string;verifiedAt:string};
async function release(env:Bindings){const object=await env.MEDIA_BUCKET?.get('releases/android/latest.json');if(!object)return null;try{const data=await object.json<AndroidRelease>();if(!/^releases\/android\/[a-f0-9]{40}\.apk$/.test(data.objectKey)||!/^[a-f0-9]{64}$/.test(data.apkSha256)||!/^[a-f0-9]{40}$/.test(data.sourceSha)||data.objectKey!==`releases/android/${data.sourceSha}.apk`||!Number.isSafeInteger(data.apkSizeBytes))return null;return data;}catch{return null;}}
websiteRoutes.get('/config',async c=>{const [s,r,academicContextReady]=await Promise.all([cachedVersionedRead(c,'website-settings','website.settings','public',60,()=>settings(c.env)),release(c.env),academicWaitlistReady(c.env)]);c.header('Cache-Control','public,max-age=15');return c.json({waitlistEnabled:s.waitlist_enabled,waitlistAcademicContextReady:academicContextReady,iosUrl:s.ios_url,playStoreUrl:s.play_store_url,android:r?{version:r.versionName,sizeBytes:r.apkSizeBytes,sha256:r.apkSha256,url:(c.env.PUBLIC_API_ORIGIN??new URL(c.req.url).origin)+'/v1/website/download/android'}:null});});
websiteRoutes.get('/waitlist',async c=>{if(!(await settings(c.env)).waitlist_enabled)throw new AppError(404,'NOT_FOUND','Not found.');c.header('Cache-Control','no-store');return c.json({enabled:true});});
websiteRoutes.post('/waitlist',async c=>{
 if(!(await settings(c.env)).waitlist_enabled)throw new AppError(404,'NOT_FOUND','Not found.');
 const d=await input(c,z.object({email:z.string().trim().toLowerCase().email().max(254),fullName:z.string().trim().min(2).max(120),universityName:z.string().trim().max(180).default(''),faculty:z.string().trim().max(180).default(''),department:z.string().trim().max(180).default(''),currentLevel:z.string().trim().max(80).default(''),platform:z.enum(['ANDROID','IOS','BOTH']),contactConsent:z.literal(true),website:z.string().max(200).default('')}).strict());
 if(d.website)return c.json({status:'joined'},202);
 const key=await sha256(d.email),allowed=firstRow(await database(c.env).execute<{allowed:boolean}>(sql`select app_private.consume_request_rate_limit('WEBSITE_WAITLIST',${key},3,3600,3600)allowed`));
 if(!allowed?.allowed)throw new AppError(429,'RATE_LIMITED','Please wait before trying again.');
 const ready=await academicWaitlistReady(c.env);
 if(!ready&&(d.faculty||d.department||d.currentLevel))throw new AppError(503,'PROVIDER_UNAVAILABLE','Academic waitlist details are being prepared. Please try again shortly.');
 await database(c.env).execute(ready?sql`insert into app_private.website_waitlist(email,full_name,university_name,faculty,department,current_level,platform)values(${d.email},${d.fullName},${d.universityName},${d.faculty},${d.department},${d.currentLevel},${d.platform})on conflict(email)do nothing`:sql`insert into app_private.website_waitlist(email,full_name,university_name,platform)values(${d.email},${d.fullName},${d.universityName},${d.platform})on conflict(email)do nothing`);return c.json({status:'joined'},202);
});
websiteRoutes.get('/download/android',async c=>{
 const r=await release(c.env);if(!r||!c.env.MEDIA_BUCKET)throw new AppError(404,'NOT_FOUND','The Android download is being prepared. Please check again shortly.');
 const object=await c.env.MEDIA_BUCKET.get(r.objectKey,{range:c.req.raw.headers});if(!object)throw new AppError(404,'NOT_FOUND','This Android download is unavailable.');
 const h=new Headers({'Content-Type':'application/vnd.android.package-archive','Content-Disposition':`attachment; filename="KampusOne-Android-${r.versionName.replace(/[^0-9a-z.-]/gi,'')}.apk"`,'Cache-Control':'public,max-age=60','ETag':object.httpEtag,'Accept-Ranges':'bytes','X-Content-Type-Options':'nosniff'});let status=200;
 if(object.range&&'offset'in object.range){const offset=object.range.offset??0,length=object.range.length??object.size-offset;h.set('Content-Range',`bytes ${offset}-${offset+length-1}/${object.size}`);h.set('Content-Length',String(length));status=206;}else h.set('Content-Length',String(object.size));
 // Milestones count a download once, when it starts at byte 0; resumed ranges and HEAD checks are not new downloads.
 const startsAtZero=!object.range||!('offset' in object.range)||(object.range.offset??0)===0;
 if(c.req.method==='GET'&&startsAtZero){const count=database(c.env).execute(sql`insert into app_private.android_download_events(release_sha) select ${r.sourceSha} where to_regclass('app_private.android_download_events') is not null`).catch(()=>undefined);try{c.executionCtx.waitUntil(count);}catch{await count;}}
 return new Response(object.body,{status,headers:h});
});
/** Up to five images. The first one is always the cover that older clients read. */
const coverUrls=sql`case when jsonb_array_length(a.cover_urls)>0 and a.cover_urls->>0=a.cover_url then a.cover_urls
  when a.cover_url<>'' then jsonb_build_array(a.cover_url) else '[]'::jsonb end as cover_urls`;
/** About 200 words a minute, the usual reading speed on a phone. */
const readingMinutes=sql`greatest(1,round(array_length(regexp_split_to_array(btrim(a.body),'\\s+'),1)/200.0))::int as reading_minutes`;
const summary=sql`a.id,a.slug,a.title,a.excerpt,a.cover_url,a.cover_alt,${coverUrls},a.author_name,a.published_at,a.updated_at,a.category,a.tags,a.video_url<>'' as has_video,${readingMinutes},(select count(*)::int from app_private.website_article_likes where article_id=a.id)likes`;
const live=sql`a.status='PUBLISHED' and a.published_at<=now()`;
websiteRoutes.get('/articles',async c=>{
 const articles=await cachedVersionedRead(c,'website-articles','website.articles','published-v2',30,async()=>
  (await database(c.env).execute(sql`select ${summary},a.hide_from_search from public.website_articles a where ${live} order by a.published_at desc,a.id limit 200`)).rows);
 // Publication revisions are checked on each request; browser/CDN snapshots
 // would otherwise keep an archived article visible after invalidation.
 const byline=await publicBylines(c.env).catch(()=>null);
 c.header('Cache-Control','no-store');return c.json({articles:byline?articles.map(byline):articles});
});
websiteRoutes.get('/articles/:slug',async c=>{
 const slug=z.string().regex(/^[a-z0-9][a-z0-9-]{1,119}$/).safeParse(c.req.param('slug'));if(!slug.success)throw new AppError(404,'NOT_FOUND','Article not found.');
 const found=await cachedVersionedRead(c,'website-article','website.articles','v2:'+slug.data,30,async()=>{
  const db=database(c.env),row=firstRow(await db.execute<{id:string;category:string;tags:string[]}&Record<string,unknown>>(sql`select ${summary},a.body,a.video_url,a.seo_title,a.seo_description,a.hide_from_search from public.website_articles a where a.slug=${slug.data} and ${live}`));
  if(!row)throw new AppError(404,'NOT_FOUND','Article not found.');
  const related=await db.execute(sql`select ${summary} from public.website_articles a where a.id<>${row.id}::uuid and ${live} and not a.hide_from_search order by (cardinality(array(select unnest(a.tags) intersect select unnest(${sql.param(row.tags)}::text[])))) desc,(a.category=${row.category}) desc,a.published_at desc limit 3`);
  return {article:row,related:related.rows};
 });
 const byline=await publicBylines(c.env).catch(()=>null);
 c.header('Cache-Control','no-store');return c.json(byline?{article:byline(found.article),related:found.related.map(byline)}:found);
});
/** One line per visit to the public website. No cookie, address or name is stored. */
const visitInput=z.object({path:z.string().regex(/^\/[^\s?#]{0,199}$/),referrer:z.string().max(500).default(''),campaign:z.string().trim().max(80).default(''),width:z.number().int().min(0).max(10000).default(0)}).strict();
const sources:[RegExp,string][]=[[/(^|\.)google\./,'Google'],[/(^|\.)bing\.com$/,'Bing'],[/(^|\.)(facebook|fb)\.com$/,'Facebook'],[/(^|\.)instagram\.com$/,'Instagram'],[/(^|\.)(x|twitter)\.com$|^t\.co$/,'X'],[/(^|\.)whatsapp\.com$|^wa\.me$/,'WhatsApp'],[/(^|\.)tiktok\.com$/,'TikTok'],[/(^|\.)(youtube\.com|youtu\.be)$/,'YouTube'],[/(^|\.)(linkedin\.com|lnkd\.in)$/,'LinkedIn'],[/(^|\.)(t\.me|telegram\.org)$/,'Telegram'],[/(^|\.)chatgpt\.com$|(^|\.)perplexity\.ai$|(^|\.)claude\.ai$/,'AI assistant']];
export function visitSource(referrer:string){
 if(!referrer)return 'Direct';
 try{const host=new URL(referrer).hostname.toLowerCase().replace(/^www\./,'');if(/(^|\.)kampusone\.app$/.test(host))return null;return sources.find(([pattern])=>pattern.test(host))?.[1]??host.slice(0,120);}catch{return 'Direct';}
}
websiteRoutes.post('/visits',async c=>{
 const visit=visitInput.safeParse(await c.req.json().catch(()=>null)),agent=c.req.header('User-Agent')??'';
 if(!visit.success||/bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|python|axios/i.test(agent)||c.req.header('Sec-GPC')==='1')return c.body(null,204);
 const address=c.req.header('CF-Connecting-IP')??'',day=new Date().toISOString().slice(0,10),visitor=(await sha256([c.env.OTP_PEPPER??'visit',day,address,agent].join('|'))).slice(0,24);
 const allowed=firstRow(await database(c.env).execute<{allowed:boolean}>(sql`select app_private.consume_request_rate_limit('WEBSITE_VISIT',${visitor},120,3600,3600)allowed`));
 if(!allowed?.allowed)return c.body(null,204);
 const source=visitSource(visit.data.referrer),country=(c.req.raw as Request&{cf?:{country?:string}}).cf?.country,width=visit.data.width;
 await database(c.env).execute(sql`insert into app_private.website_visits(visitor,path,source,campaign,country,device) values(${visitor},${visit.data.path},${source??'Inside the website'},${visit.data.campaign||null},${country&&/^[A-Z]{2}$/.test(country)?country:null},${!width?'unknown':width<700?'phone':width<1100?'tablet':'computer'})`);
 return c.body(null,204);
});
websiteRoutes.put('/articles/:slug/like',requireAuth,async c=>{const user=currentUser(c),d=await input(c,z.object({liked:z.boolean()}).strict());const article=firstRow(await database(c.env).execute<{id:string}>(sql`select id from public.website_articles where slug=${c.req.param('slug')} and status='PUBLISHED'`));if(!article)throw new AppError(404,'NOT_FOUND','Article not found.');if(d.liked)await database(c.env).execute(sql`insert into app_private.website_article_likes(article_id,user_id)values(${article.id}::uuid,${user.id}::uuid)on conflict do nothing`);else await database(c.env).execute(sql`delete from app_private.website_article_likes where article_id=${article.id}::uuid and user_id=${user.id}::uuid`);const count=firstRow(await database(c.env).execute(sql`select count(*)::int likes from app_private.website_article_likes where article_id=${article.id}::uuid`));c.header('Cache-Control','private,no-store');return c.json({liked:d.liked,...count});});
websiteRoutes.get('/articles/:slug/like',requireAuth,async c=>{const u=currentUser(c),row=firstRow(await database(c.env).execute(sql`select exists(select 1 from app_private.website_article_likes l join public.website_articles a on a.id=l.article_id where a.slug=${c.req.param('slug')} and a.status='PUBLISHED'and l.user_id=${u.id}::uuid)liked`));c.header('Cache-Control','private,no-store');return c.json(row);});
async function globalAccess(c:Context<{Bindings:Bindings;Variables:Variables}>,permission:string){const scope=await resolveAdminScope(c.env,currentUser(c),undefined,permission);if(scope!==null)throw new AppError(403,'FORBIDDEN','The public website requires global content access.');}
websiteRoutes.use('/admin/*',requireAuth);
websiteRoutes.route('/',createTeamRouter(globalAccess));
websiteRoutes.get('/admin/settings',async c=>{await globalAccess(c,'content.view');return c.json(await settings(c.env));});
const downloadUrl=z.string().trim().max(1500).refine(s=>!s||/^https:\/\/(?:testflight\.apple\.com|apps\.apple\.com|play\.google\.com)\//.test(s),'Use an official app store or TestFlight URL.');
websiteRoutes.put('/admin/settings',async c=>{await globalAccess(c,'content.manage');const d=await input(c,z.object({waitlistEnabled:z.boolean(),iosUrl:downloadUrl,playStoreUrl:downloadUrl}).strict());const u=currentUser(c);await database(c.env).execute(sql`update app_private.website_settings set waitlist_enabled=${d.waitlistEnabled},ios_url=${d.iosUrl},play_store_url=${d.playStoreUrl},updated_by=${u.id}::uuid,updated_at=now()where singleton`);await recordAudit(c.env,{actorUserId:u.id,action:'website.settings.updated',targetType:'website',targetId:'settings',requestId:c.get('requestId'),metadata:d});return c.json({saved:true});});
websiteRoutes.get('/admin/waitlist',async c=>{await globalAccess(c,'content.view');const rows=await database(c.env).execute(sql`select w.id,w.email,w.full_name,w.university_name,coalesce(to_jsonb(w)->>'faculty','') as faculty,coalesce(to_jsonb(w)->>'department','') as department,coalesce(to_jsonb(w)->>'current_level','') as current_level,w.platform,w.created_at from app_private.website_waitlist w order by w.created_at desc limit 500`),count=firstRow(await database(c.env).execute(sql`select count(*)::int total from app_private.website_waitlist`));c.header('Cache-Control','private,no-store');return c.json({entries:rows.rows,...count});});
websiteRoutes.get('/admin/articles',async c=>{await globalAccess(c,'content.view');return c.json({articles:(await database(c.env).execute(sql`select * from public.website_articles order by updated_at desc limit 100`)).rows});});
const imageUrl=z.string().trim().max(1500).refine(value=>{
 if(!value)return true;
 try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password;}catch{return false;}
},'Choose a secure image URL.');
/** YouTube, Vimeo, or a video uploaded to KampusOne. */
const videoUrl=z.string().trim().max(1500).refine(value=>!value||/^https:\/\/(?:(?:www\.)?youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/|(?:www\.|player\.)?vimeo\.com\/|[^/]+\/(?:api\/)?v1\/media\/[0-9a-f-]{36}$)/i.test(value),'Use a YouTube or Vimeo link, or upload the video here.');
const articleDraft=z.object({id:z.string().uuid().optional(),revision:z.number().int().min(1).optional(),slug:z.string().regex(/^[a-z0-9][a-z0-9-]{1,119}$/),title:z.string().trim().min(3).max(180),excerpt:z.string().trim().max(600),body:z.string().trim().max(80000),coverUrl:imageUrl,coverUrls:z.array(imageUrl).max(5).optional(),authorName:z.string().trim().min(2).max(120),status:z.enum(['DRAFT','PUBLISHED','ARCHIVED']),
 seoTitle:z.string().trim().max(70).optional(),seoDescription:z.string().trim().max(200).optional(),category:z.string().trim().min(2).max(40).optional(),tags:z.array(z.string().trim().toLowerCase().regex(/^[\p{L}\p{N}][\p{L}\p{N} -]{1,39}$/u)).max(10).optional(),coverAlt:z.string().trim().max(200).optional(),videoUrl:videoUrl.optional(),hideFromSearch:z.boolean().optional(),publishAt:z.string().datetime().nullable().optional()}).strict()
 .refine(d=>d.body.length>=10||!!d.coverUrl,'Add a story or a photo.')
 .refine(d=>!d.coverUrls||(d.coverUrls[0]??'')===d.coverUrl&&d.coverUrls.every(Boolean)&&new Set(d.coverUrls).size===d.coverUrls.length,'Choose up to five different images.');
websiteRoutes.put('/admin/articles',async c=>{
 await globalAccess(c,'content.manage');
 const u=currentUser(c),d=await input(c,articleDraft),id=d.id??crypto.randomUUID(),covers=d.coverUrls??(d.coverUrl?[d.coverUrl]:[]);
 // An older editor sends one cover. It keeps the saved gallery unless that cover changed.
 const r=firstRow(await database(c.env).execute(sql`
  insert into public.website_articles(id,slug,title,excerpt,body,cover_url,cover_urls,author_name,status,created_by,updated_by,published_at)
  values(${id}::uuid,${d.slug},${d.title},${d.excerpt},${d.body},${d.coverUrl},${JSON.stringify(covers)}::jsonb,
   ${d.authorName},${d.status},${u.id}::uuid,${u.id}::uuid,case when ${d.status}='PUBLISHED' then coalesce(${d.publishAt??null}::timestamptz,now()) end)
  on conflict(id) do update set slug=excluded.slug,title=excluded.title,excerpt=excluded.excerpt,
   body=excluded.body,cover_url=excluded.cover_url,author_name=excluded.author_name,status=excluded.status,
   cover_urls=case when ${d.coverUrls===undefined}::boolean and website_articles.cover_url=excluded.cover_url
    then website_articles.cover_urls else excluded.cover_urls end,
   is_demo=false,revision=website_articles.revision+1,updated_by=excluded.updated_by,updated_at=now(),
   published_at=case when ${d.publishAt??null}::timestamptz is not null and ${d.status}='PUBLISHED' then ${d.publishAt??null}::timestamptz else coalesce(website_articles.published_at,excluded.published_at) end
  where website_articles.revision=${d.revision??null} returning id,revision`));
 // Older editors do not send these. Their saved values stay as they are.
 if(r&&(d.seoTitle??d.seoDescription??d.category??d.tags??d.coverAlt??d.videoUrl??d.hideFromSearch)!==undefined)await database(c.env).execute(sql`update public.website_articles set
   seo_title=coalesce(${d.seoTitle??null},seo_title),seo_description=coalesce(${d.seoDescription??null},seo_description),category=coalesce(${d.category??null},category),
   tags=coalesce(${d.tags?sql.param([...new Set(d.tags)]):null}::text[],tags),cover_alt=coalesce(${d.coverAlt??null},cover_alt),video_url=coalesce(${d.videoUrl??null},video_url),hide_from_search=coalesce(${d.hideFromSearch??null}::boolean,hide_from_search) where id=${id}::uuid`);
 if(!r)throw new AppError(409,'CONFLICT','This article changed. Reopen it before saving.');
 await recordAudit(c.env,{actorUserId:u.id,action:'website.article.saved',targetType:'website_article',targetId:id,requestId:c.get('requestId'),metadata:{slug:d.slug,status:d.status}});
 return c.json({article:r});
});
