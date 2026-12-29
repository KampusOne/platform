import { afterAnswer } from "../lib/after-answer";
import { rankFeedPage } from "../lib/feed-rank";
import { reachCursor, reachPage, reachSQL } from "../lib/feed-reach";
import { discoveryCursor, discoveryPage, discoverySQL } from "../lib/feed-discovery";
import { queueFeedReview } from "../lib/feed-moderation";
import {opportunityTypes} from '../../../packages/contracts/src/opportunities';
import { feedExperienceReady } from "../lib/feed-experience";
import { sql, type SQL } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { z } from "@kampusone/contracts";
import { hideFilesLater } from "../lib/content-files";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { input } from "../lib/input";
import { sha256 } from "../lib/security";
import { commentRepliesSchemaReady, nextFeedCursor, parseFeedCursor, socialSchemaReady, visiblePost } from "../lib/feed-social";
import { currentUser, requireAuth } from "../middleware/auth";
import {
  requireUnblocked,
  unblockedAuthor,
} from "../lib/profile-safety";
import type { Bindings, Variables } from "../types";
import { notifyFeedInteraction } from "../services/feed-notifications";
import { notifyProfilePostPublished } from "../services/profile-post-notifications";
import { notifyPostMentions } from "../services/post-mentions";

type Env = { Bindings: Bindings; Variables: Variables };
type User = ReturnType<typeof currentUser>;
const uuid = z.string().uuid();
const pageSize = 40;
export const feedSocialRoutes = new Hono<Env>();

feedSocialRoutes.post('/activity', requireAuth, async c => {
  const user = currentUser(c), university = campus(user);
  const data = await input(c, z.object({
    requestId: z.string().uuid(), category: z.enum(['EVENT','SPORTS','OPPORTUNITY']),
    opportunityType: z.enum(opportunityTypes).optional(), title:z.string().trim().min(3).max(180),
    description:z.string().trim().min(4).max(5000), venue:z.string().trim().max(300).optional(),
    startsAt:z.string().datetime().optional(), deadline:z.string().datetime().optional(),
    registrationUrl:z.string().url().refine(value=>new URL(value).protocol==='https:', 'Use an HTTPS link.').optional(),
    mediaIds:z.array(z.string().uuid()).max(5).default([]),
  }).strict());
  const activity = {opportunityType:data.category==='OPPORTUNITY' ? data.opportunityType??'OTHER' : null,venue:data.venue??null,startsAt:data.startsAt??null,deadline:data.deadline??null,registrationUrl:data.registrationUrl??null};
  if (data.category==='OPPORTUNITY' ? !data.deadline : !data.startsAt) throw new AppError(400,'BAD_REQUEST','Choose the date before publishing.');
  const existing = firstRow(await database(c.env).execute<{id:string;title:string;body:string;activity:unknown}>(sql`select id,title,body,audience->'activity' as activity from public.feed_posts where author_user_id=${user.id}::uuid and client_request_id=${data.requestId}::uuid`));
  if (existing) {
    if(existing.title!==data.title || existing.body!==data.description || JSON.stringify(existing.activity)!==JSON.stringify(activity)) {
      const old=existing.activity as Record<string,unknown>;
      if (existing.title!==data.title || existing.body!==data.description || Object.entries(activity).some(([key,value])=>old?.[key]!==value)) throw new AppError(409,'CONFLICT','This publish request belongs to another update.');
    }
    return c.json({id:existing.id});
  }
  const limit=firstRow(await database(c.env).execute<{allowed:boolean}>(sql`select app_private.consume_request_rate_limit('STUDENT_POST',${await sha256(user.id)},10,3600,3600) allowed`));
  if(!limit?.allowed)throw new AppError(429,'RATE_LIMITED','Please wait before publishing again.');
  const media=data.mediaIds.length ? (await database(c.env).execute<{id:string;content_type:string}>(sql`select id,content_type from public.media_objects where id in (${sql.join(data.mediaIds.map(id=>sql`${id}::uuid`),sql`,`)}) and owner_user_id=${user.id}::uuid and institution_id=${university}::uuid and kind='post' and content_type like 'image/%' and deleted_at is null`)).rows : [];
  if(media.length!==data.mediaIds.length)throw new AppError(400,'BAD_REQUEST','Wait for your own photos to finish uploading.');
  const origin=(c.env.PUBLIC_API_ORIGIN??new URL(c.req.url).origin).replace(/\/$/,'');
  const photos=data.mediaIds.map(id=>({id,url:origin+'/v1/media/'+id,type:media.find(item=>item.id===id)!.content_type}));
  const audience={studentPost:true,activity,media:photos,...(photos.length?{mediaType:'image'}:{})};
  const result=firstRow(await database(c.env).execute<{id:string}>(sql`with source as(insert into public.content_sources(university_id,name,owner_user_id) values(${university}::uuid,${'student:'+user.id},${user.id}::uuid) on conflict(university_id,name) do update set owner_user_id=excluded.owner_user_id returning id) insert into public.feed_posts(university_id,source_id,author_user_id,category,title,summary,body,image_url,audience,status,published_at,client_request_id) select ${university}::uuid,id,${user.id}::uuid,${data.category},${data.title},${data.description.slice(0,500)},${data.description},${photos[0]?.url??null},${JSON.stringify(audience)}::jsonb,'PUBLISHED',now(),${data.requestId}::uuid from source on conflict(author_user_id,client_request_id) where client_request_id is not null do update set client_request_id=excluded.client_request_id where feed_posts.body=excluded.body and feed_posts.title=excluded.title returning id`));
  if(!result)throw new AppError(409,'CONFLICT','This publish request belongs to another update.');
  return c.json({id:result.id},201);
});

// Suggestion collections must run before /:id so their names are never parsed as UUIDs.
feedSocialRoutes.get("/mentions", requireAuth, async c => {
  const user = currentUser(c), university = campus(user);
  const query = (c.req.query("q") ?? "").replace(/^@/, "").trim().toLowerCase().slice(0, 30);
  if (query && !/^[a-z0-9_]+$/.test(query)) return c.json({ profiles: [] });
  const prefix = query.replace(/[\\%_]/g, "\\$&") + "%";
  const result = await database(c.env).execute(sql`
    select p.user_id,p.username,p.display_name,p.profile_image_url,
      coalesce((to_jsonb(p)->>'public_badge_verified')::boolean,p.verification_status::text='VERIFIED',false) as verified,
      coalesce(to_jsonb(p)->>'public_badge_kind','STANDARD') as badge_kind
    from public.profiles p join public.users account on account.id=p.user_id
    where p.deleted_at is null and account.deleted_at is null and account.status::text='ACTIVE'
      and p.username is not null and p.university_id=${university}::uuid
      and ${unblockedAuthor(user.id,sql`p.user_id`)}
      and (${query}='' or p.username ilike ${prefix})
    order by case when lower(p.username)=${query} then 0 else 1 end,lower(p.username),p.user_id limit 8
  `);
  c.header("Cache-Control","private, no-store");
  return c.json({ profiles: result.rows });
});
feedSocialRoutes.get("/hashtags", requireAuth, async c => {
  const user=currentUser(c),university=campus(user);
  const query=(c.req.query("q")??"").replace(/^#/,"").normalize("NFC").toLowerCase().slice(0,60);
  if(query&&!/^[\p{L}\p{M}\p{N}_]+$/u.test(query))return c.json({hashtags:[]});
  const prefix=query.replace(/[\\%_]/g,"\\$&")+"%";
  const rows=await database(c.env).execute(sql`
    select tag,count(distinct post_id)::int as count from (
      select posts.id as post_id,lower((match.parts)[2]) as tag
      from (select posts.id,concat_ws(' ',posts.title,posts.summary,posts.body) words from public.feed_posts posts
        where ${visiblePost(university)} and ${unblockedAuthor(user.id,sql`posts.author_user_id`)} order by posts.published_at desc limit 3000) posts
      cross join lateral regexp_matches(posts.words,'(^|[^[:alnum:]_/#])#([[:alnum:]_]+)','g') as match(parts)
      where posts.words like '%#%'
    ) tags where tag ilike ${prefix}
    group by tag order by case when tag=${query} then 0 else 1 end,count(distinct post_id) desc,tag limit 8
  `);
  c.header("Cache-Control","private, no-store");
  return c.json({hashtags:rows.rows});
});

function id(value: string) {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw new AppError(400, "BAD_REQUEST", "This post or comment link is not valid.");
  return parsed.data;
}
function campus(user: User) {
  if (!user.universityId) throw new AppError(409, "CONFLICT", "Complete your student profile to use the feed.", { onboardingRequired: true });
  return user.universityId;
}
async function requireSocial(c: Context<Env>) {
  if (!await socialSchemaReady(c.env)) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Comments and reposts are being connected. Please try again shortly.");
}
async function requireReplies(c: Context<Env>) {
  await requireSocial(c);
  if (!await commentRepliesSchemaReady(c.env)) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Comment replies are being connected. Please try again shortly.");
}
async function rateLimit(c: Context<Env>, kind: string, limit: number) {
  const result = await database(c.env).execute<{ allowed: boolean }>(sql`
    select app_private.consume_request_rate_limit(${kind}, ${await sha256(currentUser(c).id)}, ${limit}, 3600, 3600) as allowed
  `);
  if (!firstRow(result)?.allowed) throw new AppError(429, "RATE_LIMITED", "Please wait before trying that again.");
}

export async function publishingFeedReady(env: Bindings) {
  return env.UNIFIED_SCHEMA_READY === "true";
}

function projection(user: User, withViews: boolean, withPublishing: boolean) {
  const views = withViews ? sql`(select count(*)::int from public.feed_post_views v where v.post_id = posts.id)` : sql`null::integer`;
  return sql`posts.id, posts.category, posts.title, posts.summary, posts.body,
    posts.image_url, posts.audience->>'mediaType' as media_type, coalesce(posts.audience->'media', '[]'::jsonb) as media, posts.audience->'activity' as activity, posts.urgent, posts.sponsored, posts.published_at, posts.correction_note,
    case when posts.audience->>'studentPost' = 'true'
      then coalesce(author.display_name, 'KampusOne student') else sources.name end as source_name,
    case when posts.audience->>'studentPost' = 'true' then nullif(author.username, '') else null end as source_username,
    case when posts.audience->>'studentPost' = 'true'
      then coalesce((to_jsonb(author)->>'public_badge_verified')::boolean, author.verification_status::text='VERIFIED', false) else sources.verified end as source_verified,
    case when posts.audience->>'studentPost'='true' then coalesce(to_jsonb(author)->>'public_badge_kind','STANDARD') else 'STANDARD' end as source_badge_kind,
    coalesce(posts.author_user_id = ${user.id}::uuid, false) as can_delete,
    case when posts.audience->>'visibility' = 'PUBLIC' then 'PUBLIC' else 'CAMPUS' end as visibility,
    true as social_enabled,
    case when posts.audience->>'studentPost'='true' and author.user_id is not null then posts.author_user_id else null end as source_user_id,
    case when posts.audience->>'studentPost' = 'true' then author.profile_image_url else null end as source_image_url,
    ${views} as view_count,
    (select count(*)::int from public.feed_likes likes where likes.post_id = posts.id
      and ${unblockedAuthor(user.id, sql`likes.user_id`)}) as like_count,
    exists(select 1 from public.feed_likes likes where likes.post_id = posts.id and likes.user_id = ${user.id}::uuid) as liked,
    exists(select 1 from public.feed_bookmarks b where b.post_id = posts.id and b.user_id = ${user.id}::uuid) as bookmarked,
    (select count(*)::int from public.feed_comments comments where comments.post_id = posts.id
      and comments.deleted_at is null and ${unblockedAuthor(user.id, sql`comments.author_user_id`)}) as comment_count,
    (select count(*)::int from public.feed_reposts r where r.post_id = posts.id
      and ${unblockedAuthor(user.id, sql`r.user_id`)}) as repost_count,
    exists(select 1 from public.feed_reposts r where r.post_id = posts.id and r.user_id = ${user.id}::uuid) as reposted,
    ${withPublishing ? sql`(select jsonb_build_object(
      'format', publishing.format,
      'anonymousPoll', publishing.anonymous_poll,
      'closesAt', publishing.closes_at,
      'myVote', (select vote.option_id from app_private.poll_votes vote where vote.post_id=posts.id and vote.user_id=${user.id}::uuid limit 1),
      'options', case when publishing.format='POLL' then (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', option.id,
          'label', option.label,
          'votes', (select count(*)::int from app_private.poll_votes tally where tally.post_id=option.post_id and tally.option_id=option.id)
        ) order by option.id),'[]'::jsonb)
        from public.poll_options option where option.post_id=posts.id
      ) else '[]'::jsonb end
    ) from public.publishing_posts publishing
      where publishing.post_id=posts.id and publishing.institution_id=posts.university_id
      limit 1)` : sql`null::jsonb`} as publishing,
    posts.quoted_post_id,
    case when quoted.id is null then null else jsonb_build_object(
      'id', quoted.id, 'title', quoted.title, 'summary', quoted.summary, 'body', quoted.body,
      'image_url', quoted.image_url, 'media_type', quoted.audience->>'mediaType', 'media', coalesce(quoted.audience->'media', '[]'::jsonb), 'published_at', quoted.published_at,
      'source_image_url', case when quoted.audience->>'studentPost' = 'true' then quoted_author.profile_image_url else null end,
      'source_name', case when quoted.audience->>'studentPost' = 'true' then coalesce(quoted_author.display_name, 'KampusOne student') else quoted_source.name end,
      'source_badge_kind', case when quoted.audience->>'studentPost'='true' then coalesce(to_jsonb(quoted_author)->>'public_badge_kind','STANDARD') else 'STANDARD' end,
      'source_verified', case when quoted.audience->>'studentPost' = 'true' then coalesce((to_jsonb(quoted_author)->>'public_badge_verified')::boolean, quoted_author.verification_status::text='VERIFIED', false) else quoted_source.verified end
    ) end as quoted_post`;
}
function joins(user: User, quotedAuthorVisible: SQL) {
  return sql`join public.content_sources sources on sources.id = posts.source_id
    left join public.profiles author on author.user_id = posts.author_user_id and author.deleted_at is null
    left join public.feed_posts quoted on quoted.id = posts.quoted_post_id
      and quoted.status in ('PUBLISHED', 'CORRECTED') and quoted.published_at <= now()
      and (quoted.university_id = ${campus(user)}::uuid or quoted.audience->>'visibility' = 'PUBLIC')
      and ${quotedAuthorVisible}
    left join public.content_sources quoted_source on quoted_source.id = quoted.source_id
    left join public.profiles quoted_author on quoted_author.user_id = quoted.author_user_id and quoted_author.deleted_at is null`;
}
export { projection as feedPostProjection, joins as feedPostJoins };
async function readPost(c: Context<Env>, postId: string) {
  const user = currentUser(c);
  const postAuthorVisible = unblockedAuthor(user.id, sql`posts.author_user_id`);
  const quotedAuthorVisible = unblockedAuthor(user.id, sql`quoted.author_user_id`);
  const [withViews, withPublishing] = await Promise.all([
    feedExperienceReady(c.env),
    publishingFeedReady(c.env),
  ]);
  const result = await database(c.env).execute(sql`
    select ${c.env.FEED_REVIEW_ENABLED === "true"}::boolean as review_enabled, ${projection(user, withViews, withPublishing)} from public.feed_posts posts ${joins(user, quotedAuthorVisible)}
    where posts.id = ${postId}::uuid and ${visiblePost(campus(user))} and ${postAuthorVisible} limit 1
  `);
  const post = firstRow(result);
  if (!post) throw new AppError(404, "NOT_FOUND", "This post is unavailable. It may have been deleted or may be campus-restricted.");
  return post;
}

feedSocialRoutes.get("/", requireAuth, async (c, next) => {
  if (!await socialSchemaReady(c.env)) return next();
  c.header("Cache-Control", "private, no-store");
  const user = currentUser(c);
  const university = campus(user);
  const reached = reachCursor(c.req.query("cursor")), { cursor, skip } = discoveryCursor(reached ? undefined : c.req.query("cursor"));
  const author = c.req.query("author") ? id(c.req.query("author")!) : null;
  const repostedBy = c.req.query("repostedBy") ? id(c.req.query("repostedBy")!) : null;
  if (author && repostedBy) throw new AppError(400, "BAD_REQUEST", "Choose either posts or reposts for a profile.");
  const category = c.req.query("category")?.toUpperCase() || null;
  const opportunityType = c.req.query("opportunityType")?.toUpperCase() || null;
  // Only people this reader follows: what they wrote and what they passed on.
  const following = c.req.query("following") === "1" && !author && !repostedBy;
  const search = c.req.query("q")?.trim().slice(0, 200) || null;
  const tag = search && /^#[\p{L}\p{M}\p{N}_]+$/u.test(search) ? search.slice(1).toLowerCase() : null;
  const searchFilter = tag
    ? sql`concat_ws(' ',posts.title,posts.summary,posts.body) ~* ${'(^|[^[:alnum:]_/#])#'+tag+'($|[^[:alnum:]_])'}`
    : search ? sql`concat_ws(' ',posts.title,posts.summary,posts.body,author.display_name,sources.name) ilike ${'%'+search.replace(/[\\%_]/g,'\\$&')+'%'}`
    : sql`true`;

  const requestedLimit = Number(c.req.query("limit") ?? pageSize);
  const pageLimit = Number.isInteger(requestedLimit) && requestedLimit > 0
    ? Math.max(10, Math.min(pageSize, requestedLimit))
    : pageSize;
  const [withViews, withPublishing] = await Promise.all([
    feedExperienceReady(c.env),
    publishingFeedReady(c.env),
  ]);
  const postAuthorVisible = unblockedAuthor(user.id, sql`posts.author_user_id`);
  const quotedAuthorVisible = unblockedAuthor(user.id, sql`quoted.author_user_id`);
  const repostActorVisible = unblockedAuthor(user.id, sql`r.user_id`);
  if (author) await requireUnblocked(c.env, user.id, author);
  if (repostedBy) {
    await requireUnblocked(c.env, user.id, repostedBy);
    const privacy = firstRow(await database(c.env).execute<{ hide_reposts: boolean }>(sql`
      select coalesce((p.settings->>'hideReposts')::boolean, false) as hide_reposts
      from public.profiles p
      join public.users account on account.id = p.user_id and account.status::text = 'ACTIVE'
      where p.user_id = ${repostedBy}::uuid and p.deleted_at is null
      limit 1
    `));
    if (!privacy) throw new AppError(404, "NOT_FOUND", "This student profile is not available.");
    if (repostedBy !== user.id && privacy.hide_reposts)
      throw new AppError(403, "FORBIDDEN", "This student's reposts are private.");

    const repostResult = await database(c.env).execute(sql`
      select ${projection(user, withViews, withPublishing)}, target_repost.created_at as activity_at,
        to_char(target_repost.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at,
        jsonb_build_object('user_id', target_repost.user_id, 'name', coalesce(reposter.display_name, 'KampusOne user')) as repost_by
      from public.feed_reposts target_repost
      join public.feed_posts posts on posts.id = target_repost.post_id
      ${joins(user, quotedAuthorVisible)}
      left join public.profiles reposter on reposter.user_id = target_repost.user_id and reposter.deleted_at is null
      where target_repost.user_id = ${repostedBy}::uuid
        and ${visiblePost(university)}
        and ${postAuthorVisible}
        and (${category}::text is null or posts.category = ${category})
        and (${opportunityType}::text is null or coalesce(posts.audience->'activity'->>'opportunityType','OTHER')=${opportunityType})
      and ${searchFilter}
        and (${cursor?.at ?? null}::timestamptz is null or
          (target_repost.created_at, posts.id) < (${cursor?.at ?? null}::timestamptz, ${cursor?.id ?? null}::uuid))
      order by target_repost.created_at desc, posts.id desc
      limit ${pageLimit + 1}
    `);
    const reposts = repostResult.rows.slice(0, pageLimit);
    return c.json({
      posts: reposts,
      nextCursor: repostResult.rows.length > pageLimit ? nextFeedCursor(reposts[reposts.length - 1]!, "activity_at") : null,
    });
  }

  const ranked = c.req.query("order") === "ranked" && !author && !category && !search && !opportunityType && !following;
  // Everything competes. A page that began with the older order also ends with it.
  if (ranked && withViews && c.env.FEED_REACH === "true" && (reached || !c.req.query("cursor"))) {
    const at = reached?.at ?? new Date().toISOString();
    const page = await database(c.env).execute(sql`${reachSQL(user.id, university, reached, at, pageLimit)}
      select ${c.env.FEED_REVIEW_ENABLED === "true"}::boolean as review_enabled,picked.score as rank_score,picked.boosted as rank_boosted,picked.pinned as rank_pinned,picked.trend as rank_trend,picked.watch as watch_enabled,
        ${projection(user, withViews, withPublishing)}, posts.published_at as activity_at, to_char(posts.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at,
        case when latest.user_id is null then null else jsonb_build_object('user_id', latest.user_id, 'name', latest.display_name) end as repost_by
      from picked join public.feed_posts posts on posts.id=picked.id ${joins(user, quotedAuthorVisible)}
      left join lateral (select r.user_id, p.display_name from public.feed_reposts r join public.profiles p on p.user_id = r.user_id and p.deleted_at is null where r.post_id = posts.id and ${repostActorVisible} order by r.created_at desc, r.user_id desc limit 1) latest on true
      order by picked.score desc,picked.id desc`);
    return c.json(reachPage(page.rows, pageLimit, at));
  }
  // Discovery reserves places for a pin and new campus videos. Without it, the ranked page is unchanged.
  const discovery = ranked && withViews && c.env.FEED_DISCOVERY_V2 === "true"
    ? discoverySQL(user.id, university, cursor, skip, pageLimit, c.env.FEED_SPOTLIGHT_ENABLED === "true") : null;
  const signals = ranked ? sql`
    exists(select 1 from public.profile_follows f where f.follower_id=${user.id}::uuid and f.followed_id=posts.author_user_id) as rank_followed,
    ${withViews ? sql`exists(select 1 from public.feed_post_views v where v.post_id=posts.id and v.user_id=${user.id}::uuid)` : sql`false`} as rank_seen,
  ` : sql``;
  const fits = sql`${visiblePost(university)}
      and ${postAuthorVisible}
      and (${author}::uuid is null or posts.author_user_id=${author}::uuid)
      and (${category}::text is null or posts.category = ${category})
      and (${opportunityType}::text is null or coalesce(posts.audience->'activity'->>'opportunityType','OTHER')=${opportunityType})
      and ${searchFilter}
      and (${cursor?.at ?? null}::timestamptz is null or
        (posts.published_at, posts.id) < (${cursor?.at ?? null}::timestamptz, ${cursor?.id ?? null}::uuid))
    ${!discovery && skip.length ? sql`and posts.id not in (${sql.join(skip.map((postId) => sql`${postId}::uuid`), sql`,`)})` : sql``}`;
  // First the ids of one page, each from a list that is already in order: this campus, what is public, or the people
  // somebody follows. Names, counts and pictures are read for these few posts only.
  const names = search ? sql`join public.content_sources sources on sources.id=posts.source_id left join public.profiles author on author.user_id=posts.author_user_id and author.deleted_at is null` : sql``;
  const first = sql`order by posts.published_at desc,posts.id desc limit ${pageLimit + 1}`;
  const lists = following ? [
    sql`select near.* from public.profile_follows f join lateral (select posts.id,posts.published_at from public.feed_posts posts ${names} where posts.author_user_id=f.followed_id and ${fits} ${first}) near on true where f.follower_id=${user.id}::uuid order by near.published_at desc,near.id desc limit ${pageLimit + 1}`,
    sql`select posts.id,posts.published_at from public.profile_follows f join public.feed_reposts passed on passed.user_id=f.followed_id join public.feed_posts posts on posts.id=passed.post_id ${names} where f.follower_id=${user.id}::uuid and ${unblockedAuthor(user.id, sql`passed.user_id`)} and ${fits} group by posts.id,posts.published_at ${first}`,
  ] : [
    sql`select posts.id,posts.published_at from public.feed_posts posts ${names} where posts.university_id=${university}::uuid and ${fits} ${first}`,
    sql`select posts.id,posts.published_at from public.feed_posts posts ${names} where posts.audience->>'visibility'='PUBLIC' and ${fits} ${first}`,
  ];
  const page = discovery ? sql`${discovery.cte}` : sql`with page as materialized(select * from((${lists[0]})union(${lists[1]}))found order by published_at desc,id desc limit ${pageLimit + 1})`;
  const result = await database(c.env).execute(sql`
    ${page}
    select ${c.env.FEED_REVIEW_ENABLED === "true"}::boolean as review_enabled, ${discovery?.signals ?? sql``} ${signals} ${projection(user, withViews, withPublishing)}, posts.published_at as activity_at,
      to_char(posts.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at,
      case when latest.user_id is null then null else jsonb_build_object('user_id', latest.user_id, 'name', latest.display_name) end as repost_by
    from ${discovery ? sql`public.feed_posts posts ${discovery.from}` : sql`page join public.feed_posts posts on posts.id=page.id`} ${joins(user, quotedAuthorVisible)}
    left join lateral (
      select r.created_at, r.user_id, p.display_name from public.feed_reposts r
      join public.profiles p on p.user_id = r.user_id and p.deleted_at is null
      where r.post_id = posts.id and ${repostActorVisible}
      order by ${following ? sql`exists(select 1 from public.profile_follows f where f.follower_id=${user.id}::uuid and f.followed_id=r.user_id) desc,` : sql``} r.created_at desc, r.user_id desc limit 1
    ) latest on ${author}::uuid is null
    ${discovery ? sql`where ${fits}` : sql``}
    order by ${discovery?.order ?? sql``} activity_at desc, posts.id desc limit ${pageLimit + 1}
  `);
  if (discovery) return c.json(discoveryPage(result.rows, pageLimit, skip, Date.now()));
  const posts = result.rows.slice(0, pageLimit);
  const nextCursor = result.rows.length > pageLimit ? [nextFeedCursor(posts[posts.length - 1]!, "activity_at"), ...skip].join("~") : null;
  if (!ranked) return c.json({ posts, nextCursor, ...(following ? { following: true } : {}) });
  const ordered = rankFeedPage(posts, Date.now()).map(({ rank_followed, rank_seen, ...post }) => post);
  return c.json({ posts: ordered, nextCursor });
});

feedSocialRoutes.get("/:id", requireAuth, async (c, next) => {
  if (!await socialSchemaReady(c.env)) return next();
  c.header("Cache-Control", "private, no-store");
  return c.json({ post: await readPost(c, id(c.req.param("id"))) });
});

// A separate endpoint fails closed on older Workers that would ignore a new
// audience field and publish a campus-only post to the shared feed.
feedSocialRoutes.post("/", requireAuth, c=>publishStudentPost(c,false));
feedSocialRoutes.post("/campus-post", requireAuth, c=>publishStudentPost(c,true));
async function publishStudentPost(c:Context<Env>,campusOnly:boolean) {
  await requireSocial(c);
  const user = currentUser(c);
  const university = campus(user);
  const mediaInput = z.object({
    mediaId: uuid,
    width: z.number().int().positive().max(10000).optional(),
    height: z.number().int().positive().max(10000).optional(),
  });
  const data = await input(
    c,
    z.object({
      body: z.string().trim().max(5000),
      language:z.enum(['en','pcm','yo','ig','ha','und']).default('und'),
      requestId: uuid,
      mediaId: uuid.optional(),
      media: z.array(mediaInput).max(5).optional(),
      quotedPostId: uuid.optional(),
    })
      .refine((value) => !(value.mediaId && value.media?.length), "Choose either the legacy media field or the media list.")
      .refine((value) => value.body.length > 0 || Boolean(value.mediaId) || Boolean(value.media?.length), "Add a message or photo."),
  );

  const requestedMedia = data.media?.length
    ? data.media
    : data.mediaId
      ? [{ mediaId: data.mediaId }]
      : [];
  const origin = (c.env.PUBLIC_API_ORIGIN ?? new URL(c.req.url).origin).replace(/\/$/, "");
  const resolvedMedia: Array<{ mediaId: string; url: string; type: string; width?: number; height?: number }> = [];

  // One read checks every attachment. A post can mix up to five images and videos.
  const stored = requestedMedia.length ? (await database(c.env).execute<{ id: string; content_type: string }>(sql`
    select id,content_type from public.media_objects
    where id in (${sql.join(requestedMedia.map((item) => sql`${item.mediaId}::uuid`), sql`,`)})
      and owner_user_id=${user.id}::uuid and institution_id=${university}::uuid
      and kind='post' and deleted_at is null
  `)).rows : [];
  const storedById = new Map(stored.map((item) => [item.id, item]));
  for (const item of requestedMedia) {
    const mediaObject = storedById.get(item.mediaId.toLowerCase());
    if (!mediaObject || !["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm"].includes(mediaObject.content_type))
      throw new AppError(400, "BAD_REQUEST", "Choose your own image or supported video.");
    resolvedMedia.push({
      mediaId: item.mediaId,
      url: `${origin}/v1/media/${item.mediaId}`,
      type: mediaObject.content_type,
      ...("width" in item && item.width ? { width: item.width } : {}),
      ...("height" in item && item.height ? { height: item.height } : {}),
    });
  }

  const imageUrl = resolvedMedia[0]?.url ?? null;
  const mediaType = resolvedMedia[0]?.type ?? null;
  const mediaPayload = data.media?.length
    ? resolvedMedia.map(({ url, type, width, height }) => ({
        url,
        type,
        ...(width ? { width } : {}),
        ...(height ? { height } : {}),
      }))
    : [];
  const mediaPayloadJson = JSON.stringify(mediaPayload);
  const hasMediaArray = Boolean(data.media?.length);

  // Retry before quota consumption; a reused key may not change the payload.
  const retry = firstRow(
    await database(c.env).execute<{
      id: string;
      body: string;
      image_url: string | null;
      quoted_post_id: string | null;
      language: string;
      media_matches: boolean;
      campus_only: boolean;
    }>(sql`
      select id, body, image_url, quoted_post_id,coalesce(audience->>'language','und') as language,
        coalesce(audience->>'campusOnly','false')='true' as campus_only,
        coalesce(audience->'media', '[]'::jsonb) = ${mediaPayloadJson}::jsonb as media_matches
      from public.feed_posts
      where author_user_id = ${user.id}::uuid and client_request_id = ${data.requestId}::uuid
      limit 1
    `),
  );
  if (retry) {
    if (
      retry.body !== data.body ||
      retry.language !== data.language ||
      Boolean(retry.campus_only) !== campusOnly ||
      (retry.quoted_post_id ?? null) !== (data.quotedPostId ?? null) ||
      (retry.image_url ?? null) !== imageUrl ||
      (hasMediaArray && !retry.media_matches)
    )
      throw new AppError(409, "CONFLICT", "This draft changed. Submit it as a new post.");
    afterAnswer(c, notifyProfilePostPublished(c.env,retry.id).then(() => notifyPostMentions(c.env,retry.id,user.id)));
    return c.json({ id: retry.id }, 200);
  }

  await rateLimit(c, "STUDENT_POST", 10);
  const quotedTargetVisible = unblockedAuthor(user.id, sql`posts.author_user_id`);
  // Quotes retain references, not copies; campus-only originals stay campus-only.
  const result = await database(c.env).execute(sql`
    with target as (
      select posts.id, posts.audience from public.feed_posts posts
      where posts.id = ${data.quotedPostId ?? null}::uuid
        and ${visiblePost(university)}
        and ${quotedTargetVisible}
      for update
    ), source as (
      insert into public.content_sources(university_id, name, owner_user_id)
      values(${university}::uuid, ${"student:" + user.id}, ${user.id}::uuid)
      on conflict(university_id, name) do update set owner_user_id = excluded.owner_user_id returning id
    )
    insert into public.feed_posts(
      university_id, source_id, author_user_id, category, title, summary, body,
      image_url, audience, status, published_at, client_request_id, quoted_post_id
    )
    select
      ${university}::uuid,
      source.id,
      ${user.id}::uuid,
      'UPDATE',
      ${Array.from(data.body.padEnd(4, " ")).slice(0, 180).join("")},
      ${Array.from(data.body.padEnd(4, " ")).slice(0, 500).join("")},
      ${data.body},
      ${imageUrl},
      jsonb_build_object(
        'studentPost', true,
        'language',${data.language}::text,
        'mediaType', ${mediaType}::text,
        'media', ${mediaPayloadJson}::jsonb,
        'campusOnly', ${campusOnly}::boolean,
        'visibility', case when not ${campusOnly}::boolean and (${data.quotedPostId ?? null}::uuid is null
          or (select audience->>'visibility' from target) = 'PUBLIC') then 'PUBLIC' else 'CAMPUS' end
      ),
      'PUBLISHED',
      now(),
      ${data.requestId}::uuid,
      ${data.quotedPostId ?? null}::uuid
    from source
    where ${data.quotedPostId ?? null}::uuid is null or exists(select 1 from target)
    on conflict(author_user_id, client_request_id) where client_request_id is not null
    do update set client_request_id = excluded.client_request_id
      where feed_posts.body = excluded.body
        and coalesce(feed_posts.audience->>'language','und')=coalesce(excluded.audience->>'language','und')
        and coalesce(feed_posts.audience->>'campusOnly','false')=excluded.audience->>'campusOnly'
        and feed_posts.image_url is not distinct from excluded.image_url
        and feed_posts.quoted_post_id is not distinct from excluded.quoted_post_id
        and (
          ${hasMediaArray}::boolean = false
          or coalesce(feed_posts.audience->'media', '[]'::jsonb) = coalesce(excluded.audience->'media', '[]'::jsonb)
        )
    returning id
  `);
  const post = firstRow(result) as { id: string } | undefined;
  if (!post)
    throw new AppError(409, "CONFLICT", "The original post is unavailable or this request belongs to a different draft.");
  queueFeedReview(c, post.id, university, data.body);
  afterAnswer(c, notifyProfilePostPublished(c.env, post.id).then(() => notifyPostMentions(c.env,post.id,user.id)));
  return c.json(post, 201);
}

feedSocialRoutes.delete("/:id", requireAuth, async (c, next) => {
  if (!await socialSchemaReady(c.env)) return next();
  c.header("Cache-Control", "private, no-store");
  const user = currentUser(c);
  const postId = id(c.req.param("id"));
  const result = await database(c.env).execute(sql`
    with removed as (
      update public.feed_posts set status = 'ARCHIVED',
        updated_at = now()
      where id = ${postId}::uuid and author_user_id = ${user.id}::uuid
        and (university_id = ${campus(user)}::uuid or audience->>'visibility' = 'PUBLIC') returning id
    ), bookmarks as (delete from public.feed_bookmarks where post_id in (select id from removed)),
    reposts as (delete from public.feed_reposts where post_id in (select id from removed))
    select id from removed
  `);
  if (!firstRow(result)) throw new AppError(404, "NOT_FOUND", "This post is unavailable or you do not have permission to delete it.");
  hideFilesLater(c, "POST", postId);
  return c.json({ id: postId, deleted: true });
});

feedSocialRoutes.get("/:id/comments", requireAuth, async (c) => {
  c.header("Cache-Control", "private, no-store");
  await requireReplies(c);
  const user = currentUser(c);
  const postId = id(c.req.param("id"));
  const parentParam = c.req.query("parentCommentId");
  const parentId = parentParam === undefined ? null : id(parentParam);
  const parentAuthorVisible = unblockedAuthor(user.id, sql`parent_comment.author_user_id`);
  const commentAuthorVisible = unblockedAuthor(user.id, sql`comments.author_user_id`);
  // Whether the post and the comment above may be read, and the page itself, are asked together.
  const above = parentId ? database(c.env).execute(sql`
    select parent_comment.deleted_at is not null as is_deleted
    from public.feed_comments parent_comment
    where parent_comment.id = ${parentId}::uuid
      and parent_comment.post_id = ${postId}::uuid
      and ${parentAuthorVisible}
    limit 1
  `) : Promise.resolve(null);
  const cursor = parseFeedCursor(c.req.query("cursor")), withPictures = await feedExperienceReady(c.env);
  // The page is chosen from the index first, so a post with thousands of comments opens as fast as any other.
  const [, parents, result] = await Promise.all([readPost(c, postId), above, database(c.env).execute(sql`
    with page as materialized (
      select comments.id from public.feed_comments comments
      join public.feed_posts posts on posts.id = comments.post_id
      where comments.post_id = ${postId}::uuid and ${parentId ? sql`comments.parent_comment_id = ${parentId}::uuid` : sql`comments.parent_comment_id is null`}
        and (comments.deleted_at is null or exists(select 1 from public.feed_comments child where child.post_id = comments.post_id and child.parent_comment_id = comments.id
          and ${unblockedAuthor(user.id, sql`child.author_user_id`)}))
        and ${visiblePost(campus(user))}
        and ${commentAuthorVisible}
        and (${cursor?.at ?? null}::timestamptz is null or (comments.created_at, comments.id) > (${cursor?.at ?? null}::timestamptz, ${cursor?.id ?? null}::uuid))
      order by comments.created_at, comments.id limit ${pageSize + 1}
    )
    select comments.id,
      (select count(*)::int from public.feed_comment_likes l where l.comment_id=comments.id
        and ${unblockedAuthor(user.id, sql`l.user_id`)}) as like_count,
      exists(select 1 from public.feed_comment_likes l where l.comment_id=comments.id and l.user_id=${user.id}::uuid) as liked,
      case when comments.deleted_at is null then comments.body else '' end as body,
      comments.created_at, comments.parent_comment_id, comments.deleted_at is not null as is_deleted,
      to_char(comments.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at,
      case when comments.deleted_at is null then coalesce(author.display_name, 'KampusOne user') else 'Comment deleted' end as author_name,
      author.user_id as author_user_id, author.profile_image_url as author_image_url, author.username as author_username,
      coalesce((to_jsonb(author)->>'public_badge_verified')::boolean, author.verification_status::text='VERIFIED', false) as author_verified,coalesce(to_jsonb(author)->>'public_badge_kind','STANDARD') as author_badge_kind,
      comments.deleted_at is null and comments.author_user_id = ${user.id}::uuid as can_delete,
      (select count(*)::int from public.feed_comments replies where replies.post_id = comments.post_id and replies.parent_comment_id = comments.id
        and ${unblockedAuthor(user.id, sql`replies.author_user_id`)}
        and (replies.deleted_at is null or exists(select 1 from public.feed_comments child where child.post_id = replies.post_id and child.parent_comment_id = replies.id
          and ${unblockedAuthor(user.id, sql`child.author_user_id`)}))) as reply_count${withPictures ? sql`,
      (select media.id from public.media_objects media where comments.deleted_at is null and media.id = comments.media_object_id and media.owner_user_id = comments.author_user_id and media.deleted_at is null and media.kind = 'post') as picture_id` : sql``}
    from page join public.feed_comments comments on comments.id = page.id
    left join public.profiles author on author.user_id = comments.author_user_id and author.deleted_at is null and comments.deleted_at is null
    order by comments.created_at, comments.id
  `)]);
  const parent = parents ? firstRow(parents) : null;
  if (parentId && !parent) throw new AppError(404, "NOT_FOUND", "This comment is unavailable.");
  const home = (c.env.PUBLIC_API_ORIGIN ?? new URL(c.req.url).origin).replace(/\/$/, "");
  const comments = result.rows.slice(0, pageSize).map(({ picture_id, ...comment }) => withPictures ? { ...comment, image_url: picture_id ? `${home}/v1/media/${String(picture_id)}` : null } : comment);
  return c.json({ comments, parentDeleted: parent?.is_deleted === true, nextCursor: result.rows.length > pageSize ? nextFeedCursor(comments[comments.length - 1]!, "created_at") : null });
});

feedSocialRoutes.post("/:id/comments", requireAuth, async (c) => {
  c.header("Cache-Control", "private, no-store");
  await requireReplies(c);
  const user = currentUser(c);
  const university = campus(user);
  const postId = id(c.req.param("id"));
  const data = await input(c, z.object({ body: z.string().trim().min(1).max(2000), requestId: uuid, parentCommentId: uuid.optional() }));
  const parentId = data.parentCommentId ?? null;
  const postAuthorVisible = unblockedAuthor(user.id, sql`posts.author_user_id`);
  const parentAuthorVisible = unblockedAuthor(user.id, sql`parents.author_user_id`);
  const retry = firstRow(await database(c.env).execute(sql`
    select id, post_id, body, parent_comment_id, deleted_at from public.feed_comments
    where author_user_id = ${user.id}::uuid and client_request_id = ${data.requestId}::uuid limit 1
  `));
  if (retry && (retry.post_id !== postId || retry.body !== data.body || (retry.parent_comment_id ?? null) !== parentId || retry.deleted_at))
    throw new AppError(409, "CONFLICT", "This draft or reply target changed. Send it as a new message.");
  if (!retry) await rateLimit(c, "FEED_COMMENT", 60);
  const result = await database(c.env).execute(sql`
    with target as (
      select posts.id, posts.university_id from public.feed_posts posts
      where posts.id = ${postId}::uuid
        and ${visiblePost(university)}
        and ${postAuthorVisible}
      for update
    ), parent as (
      select parents.id from public.feed_comments parents
      join target on target.id = parents.post_id and target.university_id = parents.institution_id
      where parents.id = ${parentId}::uuid
        and ${parentAuthorVisible}
        and (parents.deleted_at is null or ${retry?.id ?? null}::uuid is not null)
      for update of parents
    ), saved as (
      insert into public.feed_comments(post_id, institution_id, author_user_id, body, client_request_id, parent_comment_id)
      select id, university_id, ${user.id}::uuid, ${data.body}, ${data.requestId}::uuid, ${parentId}::uuid from target
      where ${parentId}::uuid is null or exists(select 1 from parent)
      on conflict(author_user_id, client_request_id) do update set client_request_id = excluded.client_request_id
        where feed_comments.post_id = excluded.post_id and feed_comments.body = excluded.body and feed_comments.deleted_at is null
          and feed_comments.parent_comment_id is not distinct from excluded.parent_comment_id
      returning id, body, created_at, author_user_id, parent_comment_id
    )
    select saved.id, saved.body, saved.created_at, saved.parent_comment_id, false as is_deleted, true as can_delete,
      coalesce(author.display_name, 'KampusOne user') as author_name,
      author.user_id as author_user_id, author.profile_image_url as author_image_url, author.username as author_username,
      coalesce((to_jsonb(author)->>'public_badge_verified')::boolean, author.verification_status::text='VERIFIED', false) as author_verified,coalesce(to_jsonb(author)->>'public_badge_kind','STANDARD') as author_badge_kind,
      (select count(*)::int from public.feed_comments replies where replies.post_id = ${postId}::uuid and replies.parent_comment_id = saved.id
        and ${unblockedAuthor(user.id, sql`replies.author_user_id`)}
        and (replies.deleted_at is null or exists(select 1 from public.feed_comments child where child.post_id = replies.post_id and child.parent_comment_id = replies.id
          and ${unblockedAuthor(user.id, sql`child.author_user_id`)}))) as reply_count
    from saved left join public.profiles author on author.user_id = saved.author_user_id and author.deleted_at is null
  `);
  const comment = firstRow(result);
  if (!comment) throw new AppError(409, "CONFLICT", "The post or comment is unavailable, or this message request has already changed. Your draft has not been cleared.");
  if (!retry) afterAnswer(c, notifyFeedInteraction(c.env, postId, user.id, "comment"));
  return c.json({ comment }, retry ? 200 : 201);
});

feedSocialRoutes.delete("/:id/comments/:commentId", requireAuth, async (c) => {
  c.header("Cache-Control", "private, no-store");
  await requireReplies(c);
  const user = currentUser(c);
  campus(user);
  const postId = id(c.req.param("id"));
  const commentId = id(c.req.param("commentId"));
  // Parent-post ownership does not authorize deleting somebody else's comment.
  // Soft deletion never cascades to other people's replies.
  const result = await database(c.env).execute(sql`
    update public.feed_comments set deleted_at = coalesce(deleted_at, now())
    where id = ${commentId}::uuid and post_id = ${postId}::uuid and author_user_id = ${user.id}::uuid returning id
  `);
  if (!firstRow(result)) throw new AppError(404, "NOT_FOUND", "This comment is unavailable or you do not have permission to delete it.");
  // A fresh snapshot sees replies that committed while the delete waited for the parent lock.
  const thread = firstRow(await database(c.env).execute<{ retained: boolean; reply_count: number }>(sql`
    select exists(select 1 from public.feed_comments retained_reply where retained_reply.post_id = ${postId}::uuid
        and retained_reply.parent_comment_id = ${commentId}::uuid
        and ${unblockedAuthor(user.id, sql`retained_reply.author_user_id`)}) as retained,
      (select count(*)::int from public.feed_comments replies where replies.post_id = ${postId}::uuid and replies.parent_comment_id = ${commentId}::uuid
        and ${unblockedAuthor(user.id, sql`replies.author_user_id`)}
        and (replies.deleted_at is null or exists(select 1 from public.feed_comments child where child.post_id = replies.post_id and child.parent_comment_id = replies.id
          and ${unblockedAuthor(user.id, sql`child.author_user_id`)}))) as reply_count
  `));
  hideFilesLater(c, "COMMENT", commentId);
  return c.json({ id: commentId, deleted: true, retained: thread?.retained ?? false, reply_count: thread?.reply_count ?? 0 });
});

feedSocialRoutes.put("/:id/repost", requireAuth, async (c) => {
  await requireSocial(c);
  const user = currentUser(c);
  const postId = id(c.req.param("id"));
  const postAuthorVisible = unblockedAuthor(user.id, sql`posts.author_user_id`);
  await rateLimit(c, "FEED_REPOST", 60);
  const result = await database(c.env).execute(sql`
    with target as (
      select posts.id, posts.university_id from public.feed_posts posts
      where posts.id = ${postId}::uuid
        and ${visiblePost(campus(user))}
        and ${postAuthorVisible}
      for update
    ), saved as (
      insert into public.feed_reposts(post_id, institution_id, user_id)
      select id, university_id, ${user.id}::uuid from target on conflict(post_id, user_id) do nothing
      returning post_id
    ) select target.id, exists(select 1 from saved) as created from target
  `);
  const repost = firstRow(result) as { id: string; created?: boolean } | undefined;
  if (!repost) throw new AppError(404, "NOT_FOUND", "This post is no longer available to repost.");
  if (repost.created) afterAnswer(c, notifyFeedInteraction(c.env, postId, user.id, "repost"));
  return c.json({ reposted: true, post: await readPost(c, postId) });
});

feedSocialRoutes.delete("/:id/repost", requireAuth, async (c) => {
  await requireSocial(c);
  const user = currentUser(c);
  campus(user);
  const postId = id(c.req.param("id"));
  await database(c.env).execute(sql`delete from public.feed_reposts where post_id = ${postId}::uuid and user_id = ${user.id}::uuid`);
  return c.json({ reposted: false });
});

feedSocialRoutes.put("/:id/bookmark", requireAuth, async (c, next) => {
  if (!await socialSchemaReady(c.env)) return next();
  const user = currentUser(c);
  const postId = id(c.req.param("id"));
  const postAuthorVisible = unblockedAuthor(user.id, sql`posts.author_user_id`);
  const result = await database(c.env).execute(sql`
    with target as (select posts.id from public.feed_posts posts where posts.id = ${postId}::uuid and ${visiblePost(campus(user))} and ${postAuthorVisible} for update),
    saved as (insert into public.feed_bookmarks(user_id, post_id) select ${user.id}::uuid, id from target on conflict do nothing returning post_id)
    select id,exists(select 1 from saved) as created from target
  `);
  if (!firstRow(result)) throw new AppError(404, "NOT_FOUND", "This post is unavailable.");
  if (firstRow(result)?.created) afterAnswer(c, notifyFeedInteraction(c.env, postId, user.id, "favourite"));
  return c.json({ bookmarked: true });
});
