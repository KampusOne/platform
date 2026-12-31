import {redactPost,groupEvents} from "../lib/group-history";
import { inboxTag, mentionedMember } from "../lib/group-mentions";
import { closedGroupsSoon, openGroupsOnly, withoutClosed } from "../lib/closed-groups";
import { groupEngagementRoutes, engagementFields,validQuote } from "./group-engagement";
import { groupStudyRoutes } from "./group-study";
import { groupQuiz, recordQuiz, sameQuiz } from "../lib/group-quizzes";
import { Hono } from "hono";
import { sql, type SQL } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { database, firstRow } from "../lib/database";
import { id, input } from "../lib/input";
import { AppError } from "../lib/errors";
import { currentUser } from "../middleware/auth";
import type { Bindings, Variables } from "../types";
import { deliverCommunityPush } from "../services/community-push";

export const circleRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
circleRoutes.get("/", closedGroupsSoon);
circleRoutes.use("/:id/*", openGroupsOnly);
const missing = () => new AppError(404, "NOT_FOUND", "This group or invite is unavailable.");
const fields = sql`g.id,g.name,g.owner,g.description,g.guidelines,g.kind,g.private,g.manual,m.state,m.notifications_enabled,m.is_admin admin,
 case when not g.private or m.state='joined' then g.avatar_media_id end avatar_media_id,
 case when not g.private or m.state='joined' then g.cover_media_id end cover_media_id,
 (select count(*)::int from app_private.circle_members n where n.circle_id=g.id and n.state='joined') members`;
const validJoin = z.object({ invite: z.string().uuid().optional() }).strict();
const visible = (me: string, alias: SQL = sql`a`,history=false) =>
  sql`${history?sql``:sql`${alias}.deleted_at is null and`} not exists(
    select 1 from public.user_blocks b where (b.blocker_id=${me}::uuid and b.blocked_id=${alias}.author)
      or (b.blocked_id=${me}::uuid and b.blocker_id=${alias}.author))
    and not exists(select 1 from app_private.circle_hidden h where h.message_id=${alias}.id and h.user_id=${me}::uuid)`;
const profile = {
  name: z.string().trim().min(3).max(90),
  description: z.string().trim().max(500),
  guidelines: z.string().trim().max(1500).default(""),
  manual: z.boolean(),
};
circleRoutes.get("/", async (c) => {
  const u = currentUser(c),
    chats = c.req.query("chat") === "true",
    q = (c.req.query("q") || "").trim().slice(0, 80);
  const groups = await database(c.env)
    .execute(sql`select ${fields},last.body,last.created_at,m.last_seen,last.author,tag.post_id tag_post,tag.body tag_body from app_private.circles g
 left join app_private.circle_members m on g.id=m.circle_id and m.user_id=${u.id}::uuid
 ${inboxTag(false)}
 left join lateral (select coalesce(nullif(left(a.body,90),''),'Attachment') body,a.created_at,a.author
  from app_private.circle_messages a join public.profiles p on p.user_id=a.author and p.deleted_at is null and p.university_id=g.institution_id
  where a.circle_id=g.id and m.state='joined' and ${visible(u.id)} order by a.created_at desc,a.id desc limit 1) last on true
 where g.institution_id=${u.universityId}::uuid and (g.kind='chat')=${chats} and (not g.private or m.state in ('joined','pending'))
 and strpos(lower(g.name||' '||g.description),lower(${q}::text))>0
 order by (m.state='joined') desc nulls last,coalesce(last.created_at,g.created_at) desc limit 150`);
  return c.json({ groups: await withoutClosed(c.env, groups.rows as { id: string }[]) });
});
circleRoutes.post("/", async (c) => {
  const u = currentUser(c),
    d = await input(
      c,
      z
        .object({
          ...profile,
          kind: z.enum(["info", "study", "chat"]),
          private: z.boolean(),
          requestId: z.string().uuid(),
        })
        .strict(),
    );
  const secret = d.kind === "chat" || d.private;
  const result = firstRow(
    await database(c.env).execute(sql`with created as (
 insert into app_private.circles(institution_id,owner,request_id,name,description,kind,private,manual,guidelines)
 values(${u.universityId}::uuid,${u.id}::uuid,${d.requestId}::uuid,${d.name},${d.description},${d.kind},${secret},${secret && d.manual},${d.guidelines})
 on conflict(owner,request_id) do update set name=circles.name where circles.institution_id=excluded.institution_id and circles.kind=excluded.kind and circles.private=excluded.private and circles.manual=excluded.manual and circles.name=excluded.name and circles.description=excluded.description and circles.guidelines=excluded.guidelines returning id,owner
 ), membership as (insert into app_private.circle_members(circle_id,user_id,state) select id,owner,'joined' from created on conflict do nothing)
 select id from created`),
  );
  if (!result) throw new AppError(409, "CONFLICT", "Please start a new group.");
  return c.json(result, 201);
});
circleRoutes.get("/:id", async (c) => {
  const u = currentUser(c),
    key = id(c.req.param("id")),
    invited = c.req.query("invite") === "yes",
    db = database(c.env);
  const group = firstRow(
    await db.execute<{
      id: string;
      owner: string;
      state: string | null;
      kind: string;
    }>(sql`select ${fields},case when m.state='joined' then g.invite end invite from app_private.circles g left join app_private.circle_members m on m.circle_id=g.id and m.user_id=${u.id}::uuid
 where g.institution_id=${u.universityId}::uuid and ${invited ? sql`g.invite=${key}::uuid` : sql`g.id=${key}::uuid and (not g.private or m.state in ('joined','pending'))`}`),
  );
  if (!group) throw missing();
  if (group.state !== "joined") return c.json({ group, posts: [], requests: [] });
  const focus = c.req.query("post") ? id(c.req.query("post")!) : null;
  const before = c.req.query("before") ? id(c.req.query("before")!) : null;
  const thread = c.req.query("replies") ? id(c.req.query("replies")!) : null;
  const history=c.req.query("timeline")==="yes" && c.req.query("files")!=="yes";
  const posts = await db.execute(sql`
    select a.deleted_at is not null as removed, a.by_admin, ${c.req.query("thread")==="yes"?engagementFields(false,u.id):sql``} ${groupQuiz(false,u.id)} case when a.author=${u.id}::uuid then a.request_id end request_id,a.id,a.author,a.created_at,a.edited_at,a.body,a.is_kira,case when a.is_kira then 'Kira' else p.display_name end display_name,case when not a.is_kira then p.profile_image_url end avatar,a.kind,a.answer,a.options,
      f.id media_id,f.content_type,f.original_name,f.size_bytes,
      r.id reply_to,left(r.body,160) reply_body,rf.id reply_media_id,rf.content_type reply_media_type,case when r.is_kira then 'Kira' else rp.display_name end reply_author,
      (select count(*)::int from app_private.circle_messages z where z.circle_id=a.circle_id and z.reply_to=a.id and ${visible(u.id, sql`z`)}) replies,
      case when a.kind='poll' then (select choice from app_private.circle_votes where message_id=a.id and user_id=${u.id}::uuid) end my_vote,
      case when a.kind='poll' then (select jsonb_object_agg(choice,n) from (select choice,count(*)::int n from app_private.circle_votes where message_id=a.id group by choice) counts) end votes
    from app_private.circle_messages a
    join app_private.circles g on g.id=a.circle_id and g.institution_id=${u.universityId}::uuid
    join app_private.circle_members m on m.circle_id=g.id and m.user_id=${u.id}::uuid and m.state='joined'
    join public.profiles p on p.user_id=a.author and p.deleted_at is null and p.university_id=g.institution_id
    left join public.media_objects f on f.id=a.media_id and f.owner_user_id=a.author and f.institution_id=g.institution_id and f.kind='message' and f.deleted_at is null
    left join app_private.circle_messages r on r.id=a.reply_to and r.circle_id=a.circle_id and ${visible(u.id, sql`r`)}
    left join public.media_objects rf on rf.id=r.media_id and rf.owner_user_id=r.author and rf.institution_id=g.institution_id and rf.kind='message' and rf.deleted_at is null
    left join public.profiles rp on rp.user_id=r.author and rp.deleted_at is null and rp.university_id=g.institution_id
    where a.circle_id=${group.id}::uuid and ${visible(u.id,sql`a`,history)} and (${focus}::uuid is null or a.id=${focus}::uuid)
      and (not ${c.req.query("files") === "yes"} or f.id is not null) and (${thread}::uuid is null or r.id=${thread}::uuid)
      and (${before}::uuid is null or (a.created_at,a.id)<(select b.created_at,b.id from app_private.circle_messages b where b.id=${before}::uuid and b.circle_id=a.circle_id))
    order by a.created_at desc,a.id desc limit 60`);
  const requests =
    u.id === group.owner
      ? (
          await db.execute(
            sql`select m.user_id,p.display_name,p.profile_image_url avatar from app_private.circle_members m join public.profiles p on p.user_id=m.user_id and p.university_id=${u.universityId}::uuid and p.deleted_at is null where m.circle_id=${group.id}::uuid and m.state='pending' order by m.last_seen limit 100`,
          )
        ).rows
      : [];
  const events=history&&!focus&&!thread?await groupEvents(c.env,false,group.id,u.id,u.universityId!,posts.rows,before):[];
  return c.json({ group: { ...group, quiz_enabled: true, admin_assignment: true }, events, posts: posts.rows.map(row=>redactPost(row,false)).reverse(), requests });
});
circleRoutes.post("/:id/settings", async (c) => {
  const u = currentUser(c),
    d = await input(
      c,
      z
        .object({
          ...profile,
          private: z.boolean().optional(),
          avatarMediaId: z.string().uuid().nullable(),
          coverMediaId: z.string().uuid().nullable(),
        })
        .strict(),
    );
  // Profile art in a private circle is stored in the private message bucket.
  const visibility = sql`coalesce(${d.private ?? null}::boolean,g.private)`;
  const picture = (
    value: string | null,
  ) => sql`(${value}::uuid is null or exists(select 1 from public.media_objects f
   where f.id=${value}::uuid and (f.owner_user_id=g.owner or f.id in (g.avatar_media_id,g.cover_media_id)) and f.institution_id=g.institution_id and f.deleted_at is null
    and f.content_type like 'image/%' and f.kind=case when ${visibility} then 'message' else 'post' end))`;
  const result = firstRow(
    await database(c.env)
      .execute(sql`with changed as (update app_private.circles g set name=${d.name},description=${d.description},
  guidelines=${d.guidelines},private=${visibility},invite=case when g.private<>${visibility} then gen_random_uuid() else g.invite end,manual=(${visibility} and ${d.manual}),avatar_media_id=${d.avatarMediaId}::uuid,cover_media_id=${d.coverMediaId}::uuid
  where id=${id(c.req.param("id"))}::uuid and institution_id=${u.universityId}::uuid and owner=${u.id}::uuid
  and (g.kind<>'chat' or ${visibility}) and ${picture(d.avatarMediaId)} and ${picture(d.coverMediaId)}
  and exists(select 1 from app_private.circle_members own where own.circle_id=g.id and own.user_id=g.owner and own.state='joined')
  returning id,institution_id,private,manual
 ), audit as (
  insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,outcome,metadata)
  select ${u.id}::uuid,institution_id,'circle.profile.updated','circle',id::text,'succeeded',
   jsonb_build_object('private',private,'manual',manual) from changed
 ) select id from changed`),
  );
  if (!result)
    throw new AppError(403, "FORBIDDEN", "Only the owner can edit this group with their own pictures.");
  return c.json(result);
});
circleRoutes.post("/:id/renew-invite", async (c) => {
  const u = currentUser(c);
  const result = firstRow(
    await database(c.env).execute(sql`update app_private.circles set invite=gen_random_uuid()
  where id=${id(c.req.param("id"))}::uuid and institution_id=${u.universityId}::uuid and owner=${u.id}::uuid and private returning invite`),
  );
  if (!result) throw missing();
  return c.json(result);
});
circleRoutes.post("/:id/join", async (c) => {
  const u = currentUser(c),
    d = await input(c, validJoin);
  const result = firstRow(
    await database(c.env).execute(sql`insert into app_private.circle_members(circle_id,user_id,state)
 select id,${u.id}::uuid,case when manual then 'pending' else 'joined' end from app_private.circles
 where id=${id(c.req.param("id"))}::uuid and institution_id=${u.universityId}::uuid and (not private or invite=${d.invite ?? null}::uuid)
 on conflict(circle_id,user_id) do update set state=circle_members.state returning state`),
  );
  if (!result) throw missing();
  return c.json(result);
});
circleRoutes.post("/:id/review", async (c) => {
  const u = currentUser(c),
    d = await input(c, z.object({ member: z.string().uuid(), accept: z.boolean() }).strict());
  const result = firstRow(
    await database(c.env).execute(
      sql`update app_private.circle_members m set state=${d.accept ? "joined" : "declined"} from app_private.circles g where m.circle_id=g.id and m.user_id=${d.member}::uuid and g.owner=${u.id}::uuid and m.state='pending' and g.institution_id=${u.universityId}::uuid and g.id=${id(c.req.param("id"))}::uuid returning m.state`,
    ),
  );
  if (!result) throw missing();
  return c.json(result);
});
circleRoutes.post("/:id/leave", async (c) => {
  const u = currentUser(c);
  const left = firstRow(
    await database(c.env).execute(
      sql`with leaving as (
       select g.id,g.institution_id from app_private.circles g
       where g.id=${id(c.req.param("id"))}::uuid and g.institution_id=${u.universityId}::uuid and g.owner<>${u.id}::uuid
       for update of g
      ), removed as (
       delete from app_private.circle_members m using leaving g where m.circle_id=g.id and m.user_id=${u.id}::uuid
       and m.state in ('joined','pending') returning m.circle_id
      ), stopped as (
       update public.student_group_study_sessions set ended_at=least(now(),started_at+interval '12 hours')
       where circle_id in (select circle_id from removed) and user_id=${u.id}::uuid and institution_id=${u.universityId}::uuid and ended_at is null
      ), notices as (
       delete from public.in_app_notifications n using removed x where n.user_id=${u.id}::uuid and n.institution_id=${u.universityId}::uuid
       and (n.path='/circle?id='||x.circle_id or n.path like '/circle?id='||x.circle_id||'&post=%')
      ) select circle_id from removed`,
    ),
  );
  if (!left) throw missing();
  return c.json({ left: true });
});
const messageSchema = z
  .object({
    requestId: z.string().uuid(),
    body: z.string().trim().max(3000),
    mediaId: z.string().uuid().optional(),
    quoteCommentId:z.string().uuid().optional(),
    replyTo: z.string().uuid().optional(),
    kind: z.enum(["message", "poll", "question"]).default("message"),
    options: z.array(z.string().trim().min(1).max(120)).max(6).default([]),
    answer: z.string().trim().min(1).max(3000).optional(),
    correct: z.number().int().min(0).max(5).optional(),
  })
  .strict()
  .refine((d) => {
    if (!d.body && (!d.mediaId || d.kind !== "message")) return false;
    if (d.correct !== undefined && (d.kind !== "poll" || d.correct >= d.options.length)) return false;
    if (d.answer && d.kind !== "question") return false;
    if (d.kind === "poll")
      return (
        d.options.length >= 2 && new Set(d.options.map((v) => v.toLowerCase())).size === d.options.length
      );
    return !d.options.length;
  });
circleRoutes.post("/:id/posts", async (c) => {
  const u = currentUser(c),
    d = await input(c, messageSchema);
  const mentioned = mentionedMember(d.body);
  const result = firstRow(
    await database(c.env).execute<{ id: string; has_alerts: boolean }>(sql`with posted as (
 insert into app_private.circle_messages(circle_id,author,request_id,body,media_id,reply_to,kind,options,answer,quote_comment_id)
 select g.id,m.user_id,${d.requestId}::uuid,${d.body},${d.mediaId ?? null}::uuid,${d.replyTo ?? null}::uuid,${d.kind},${JSON.stringify(d.options)}::jsonb,${d.answer ?? null},${d.quoteCommentId??null}::uuid
 from app_private.circles g join app_private.circle_members m on g.id=m.circle_id and m.state='joined' and m.user_id=${u.id}::uuid
 where g.institution_id=${u.universityId}::uuid and g.id=${id(c.req.param("id"))}::uuid and (g.kind<>'info' or g.owner=m.user_id or m.is_admin)
 and (${d.mediaId ?? null}::uuid is null or exists(select 1 from public.media_objects f where f.id=${d.mediaId ?? null}::uuid and f.kind='message' and f.owner_user_id=m.user_id and f.institution_id=g.institution_id and f.deleted_at is null))
 and (${validQuote(false,d.quoteCommentId,d.replyTo,u.id)})
 and (${d.replyTo ?? null}::uuid is null or exists(select 1 from app_private.circle_messages a where a.circle_id=g.id and a.id=${d.replyTo ?? null}::uuid and ${visible(u.id)}))
 on conflict(author,request_id) do update set body=circle_messages.body
 where circle_messages.circle_id=excluded.circle_id and circle_messages.body=excluded.body and circle_messages.kind=excluded.kind and not circle_messages.is_kira and circle_messages.deleted_at is null
 and circle_messages.media_id is not distinct from excluded.media_id and circle_messages.quote_comment_id is not distinct from excluded.quote_comment_id and circle_messages.reply_to is not distinct from excluded.reply_to
 ${sameQuiz(false, d.correct)} and circle_messages.options=excluded.options and circle_messages.answer is not distinct from excluded.answer
 returning id,circle_id,author,(xmax=0) inserted
 ), ${recordQuiz(false, d.correct)} alerts as (
 insert into public.in_app_notifications(user_id,institution_id,actor_user_id,title,body,path,dedupe_key)
 select m.user_id,g.institution_id,n.author,g.name,coalesce('@'||a.username,a.display_name,'A member')||
   case when ${mentioned} then ' mentioned you.' else ' posted an update.' end,
   '/circle?id='||g.id||'&post='||n.id,
   (case when ${mentioned} then 'circle-tag:' else 'circle-info:' end)||n.id||':'||m.user_id
 from posted n join app_private.circles g on n.circle_id=g.id and n.inserted
 join app_private.circle_members m on g.id=m.circle_id and m.state='joined' and m.user_id<>n.author and (g.kind<>'info' or m.notifications_enabled)
 join public.profiles a on a.user_id=n.author and a.university_id=g.institution_id and a.deleted_at is null join public.profiles p on p.user_id=m.user_id and p.university_id=g.institution_id and p.deleted_at is null
 join public.users u on u.id=p.user_id and u.status::text='ACTIVE' and u.deleted_at is null
 where (g.kind='info' or ${mentioned}) and not exists(select 1 from public.user_blocks b where (b.blocker_id=m.user_id and b.blocked_id=n.author) or (b.blocker_id=n.author and b.blocked_id=m.user_id))
 and not exists(select 1 from public.account_restrictions r where r.user_id=u.id and r.revoked_at is null and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()))
 on conflict(dedupe_key) do nothing returning user_id,title,body,dedupe_key
 ), sent as (insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key) select user_id,'PUSH',title,body,dedupe_key from alerts on conflict(dedupe_key) do nothing)
 select id,exists(select 1 from alerts) has_alerts from posted`),
  );
  if (!result)
    throw new AppError(
      403,
      "FORBIDDEN",
      "You can’t send this message. Check your access, attachment or reply.",
    );
  if (result.has_alerts)
    try {
      c.executionCtx.waitUntil(deliverCommunityPush(c.env).catch(() => undefined));
    } catch {
      /* Scheduled delivery drains the queue. */
    }
  return c.json({ id: result.id }, 201);
});
circleRoutes.post("/:id/posts/:post/vote", async (c) => {
  const u = currentUser(c),
    d = await input(c, z.object({ choice: z.number().int().min(0).max(5) }).strict());
  const result = firstRow(
    await database(c.env).execute(sql`
 insert into app_private.circle_votes(institution_id,message_id,user_id,choice)
 select g.institution_id,a.id,m.user_id,${d.choice}
 from app_private.circle_messages a join app_private.circles g on a.circle_id=g.id and g.institution_id=${u.universityId}::uuid
 join app_private.circle_members m on m.circle_id=g.id and m.state='joined' and m.user_id=${u.id}::uuid
 where g.id=${id(c.req.param("id"))}::uuid and a.id=${id(c.req.param("post"))}::uuid and a.kind='poll'
 and jsonb_array_length(a.options)>${d.choice} and ${visible(u.id)}
 on conflict(message_id,user_id) do update set choice=excluded.choice
 where circle_votes.choice=excluded.choice or not exists(select 1 from app_private.group_quizzes q where q.circle_post_id=circle_votes.message_id)
 returning choice,(select correct from app_private.group_quizzes where circle_post_id=${id(c.req.param("post"))}::uuid) correct`),
  );
  if (!result) throw missing();
  return c.json(result);
});
circleRoutes.post("/:id/delete", async (c) => {
  const u = currentUser(c),
    d = await input(
      c,
      z
        .object({ ids: z.array(z.string().uuid()).min(1).max(500), scope: z.enum(["me", "everyone"]) })
        .strict(),
    );
  const ids = [...new Set(d.ids)],
    target = id(c.req.param("id"));
  // Keep tombstones for page cursors and request-id deduplication. A mixed or
  // cross-group batch must fail as a unit, even if some messages are eligible.
  const eligible = sql`with eligible as (
  select a.id,g.institution_id from app_private.circle_messages a
  join app_private.circles g on g.id=a.circle_id and g.institution_id=${u.universityId}::uuid
  join app_private.circle_members m on m.circle_id=g.id and m.state='joined' and m.user_id=${u.id}::uuid
  where g.id=${target}::uuid and a.id=any(${"{" + ids.join(",") + "}"}::uuid[]) and ${visible(u.id)}
   and (${d.scope === "me"} or a.author=m.user_id or g.owner=m.user_id) for update of a
 ), permitted as (select * from eligible where (select count(*) from eligible)=${ids.length})`;
  const result = firstRow(
    await database(c.env).execute(
      d.scope === "me"
        ? sql`${eligible}, notices as (
    delete from public.in_app_notifications n using permitted p where n.institution_id=p.institution_id and n.user_id=${u.id}::uuid
      and n.dedupe_key in ('circle-info:'||p.id||':'||n.user_id,'circle-tag:'||p.id||':'||n.user_id)
   )
   insert into app_private.circle_hidden(institution_id,message_id,user_id)
   select institution_id,id,${u.id}::uuid from permitted on conflict do nothing returning message_id`
        : sql`${eligible}, purge as (delete from app_private.circle_votes where message_id in (select id from permitted)),
  purge_keys as (delete from app_private.group_quizzes where circle_post_id in (select id from permitted)),
  notices as (delete from public.in_app_notifications n using permitted p where n.institution_id=p.institution_id and n.dedupe_key in ('circle-info:'||p.id||':'||n.user_id,'circle-tag:'||p.id||':'||n.user_id)),
  audit as (insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,outcome,metadata)
   select ${u.id}::uuid,institution_id,'circle.messages.deleted','circle',${target},'succeeded',jsonb_build_object('messages',jsonb_agg(id))
   from permitted group by institution_id)
 update app_private.circle_messages a set by_admin=a.author<>${u.id}::uuid,body='',kind='message',media_id=null,reply_to=null,answer=null,options='[]',deleted_at=now()
 from permitted p where a.id=p.id returning a.id`,
    ),
  );
  if (!result)
    throw new AppError(
      403,
      "FORBIDDEN",
      "Only the sender or the group owner can delete a message for everyone. Refresh and try again.",
    );
  return c.json({ deleted: ids.length });
});
circleRoutes.route("/", groupStudyRoutes(false));
circleRoutes.route("/", groupEngagementRoutes(false));
circleRoutes.post("/:id/notifications", async (c) => {
  const u = currentUser(c),
    d = await input(c, z.object({ enabled: z.boolean() }).strict());
  const saved = firstRow(
    await database(c.env)
      .execute(sql`update app_private.circle_members m set notifications_enabled=${d.enabled}
 from app_private.circles g where m.circle_id=g.id and g.id=${id(c.req.param("id"))}::uuid and g.institution_id=${u.universityId}::uuid and g.kind='info'
 and m.user_id=${u.id}::uuid and m.state='joined' returning m.notifications_enabled`),
  );
  if (!saved) throw missing();
  return c.json(saved);
});
circleRoutes.get("/:id/members", async (c) => {
  const u = currentUser(c),
    q = (c.req.query("q") || "").trim().slice(0, 80);
  const result = await database(c.env)
    .execute(sql`select m.user_id,p.display_name,p.username,p.profile_image_url avatar_url,
   case when g.owner=m.user_id or m.is_admin then 'ADMIN' else 'MEMBER' end role
 from app_private.circles g join app_private.circle_members me on me.circle_id=g.id and me.state='joined' and me.user_id=${u.id}::uuid
 join app_private.circle_members m on m.circle_id=g.id and m.state='joined'
 join public.profiles p on p.user_id=m.user_id and p.university_id=g.institution_id and p.deleted_at is null
 join public.users a on a.id=m.user_id and a.deleted_at is null and a.status::text='ACTIVE'
 where g.id=${id(c.req.param("id"))}::uuid and g.institution_id=${u.universityId}::uuid
 and not exists(select 1 from public.user_blocks b where (b.blocker_id=m.user_id and b.blocked_id=me.user_id) or (b.blocked_id=m.user_id and b.blocker_id=me.user_id))
 and strpos(lower(coalesce(p.username,'')||' '||p.display_name),lower(${q}::text))>0
 order by (lower(p.username)=lower(${q}::text)) desc nulls last,(g.owner=m.user_id) desc,p.display_name limit 100`);
  return c.json({ members: result.rows });
});
