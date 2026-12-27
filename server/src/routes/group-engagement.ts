import { Hono, type Context } from "hono";
import { sql, type SQL } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { database, firstRow } from "../lib/database";
import { id, input } from "../lib/input";
import { AppError } from "../lib/errors";
import { currentUser } from "../middleware/auth";
import type { Bindings, Variables } from "../types";

type Env = { Bindings: Bindings; Variables: Variables };
const groupEmoji = z.enum(["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥"]).nullable();
const comments = (legacy: boolean) =>
  legacy ? sql`public.student_group_comments` : sql`app_private.circle_comments`;
const allowed = (me: string, author: SQL) => sql`not exists(select 1 from public.user_blocks b
 where (b.blocker_id=${me}::uuid and b.blocked_id=${author}) or (b.blocked_id=${me}::uuid and b.blocker_id=${author}))`;
export function validQuote(legacy: boolean, id: string | undefined, post: string | undefined, me: string) {
  if (!id) return sql`true`;
  return sql`g.kind=${legacy ? "COMMUNITY" : "info"} and exists(select 1 from ${comments(legacy)} q
  join public.profiles f on f.user_id=q.author_user_id and f.university_id=q.institution_id and f.deleted_at is null
  where q.id=${id}::uuid and q.group_id=g.id and q.institution_id=g.institution_id and q.post_id=${post ?? null}::uuid and ${allowed(me, sql`q.author_user_id`)})`;
}
export function engagementFields(legacy: boolean, me: string) {
  const key = legacy ? sql`p.id` : sql`a.id`,
    author = legacy ? sql`p.author_user_id` : sql`a.author`;
  const match = sql`i.legacy=${legacy} and i.post_id=${key}`;
  const alias = legacy ? sql`p` : sql`a`;
  return sql`(select jsonb_build_object('body',left(q.body,240),'author',f.display_name) from ${comments(legacy)} q
 join public.profiles f on f.user_id=q.author_user_id and f.university_id=q.institution_id and f.deleted_at is null
 where q.id=${alias}.quote_comment_id and q.post_id=r.id and ${allowed(me, sql`q.author_user_id`)}) comment_quote,
 (select count(*)::int from ${comments(legacy)} d join public.profiles x on x.user_id=d.author_user_id and x.university_id=d.institution_id and x.deleted_at is null where d.post_id=${key} and ${allowed(me, sql`d.author_user_id`)}) comments,
 (select jsonb_object_agg(emoji,n) from (select emoji,count(*)::int n from app_private.group_interactions i
 where ${match} and emoji is not null and ${allowed(me, sql`i.user_id`)} group by emoji) counts) reactions,
 (select emoji from app_private.group_interactions i where ${match} and user_id=${me}::uuid) my_reaction,
 case when ${author}=${me}::uuid then (select count(*)::int from app_private.group_interactions i where ${match} and seen) end views,`;
}
export function groupEngagementRoutes(legacy: boolean) {
  const routes = new Hono<Env>();
  const table = comments(legacy);
  const unavailable = () => new AppError(404, "NOT_FOUND", "This post is unavailable.");
  // The same visibility checks govern reads, comments, reactions and view counts.
  function scope(c: Context<Env>) {
    const u = currentUser(c),
      db = database(c.env),
      group = id(c.req.param("id") || "");
    const posts = legacy
      ? sql`select a.id,a.author_user_id author,g.kind='COMMUNITY' info,m.role='ADMIN' admin
    from public.student_group_posts a join public.student_groups g on g.id=a.group_id and a.institution_id=g.institution_id
    join public.student_group_members m on m.group_id=g.id and m.user_id=${u.id}::uuid
    join public.profiles f on f.user_id=a.author_user_id and f.university_id=g.institution_id and f.deleted_at is null
    where g.institution_id=${u.universityId}::uuid and g.id=${group}::uuid and ${allowed(u.id, sql`a.author_user_id`)}
    and not exists(select 1 from app_private.student_group_hidden h where h.post_id=a.id and h.user_id=m.user_id)`
      : sql`select a.id,a.author,g.kind='info' info,(m.is_admin or g.owner=m.user_id) admin
    from app_private.circle_messages a join app_private.circles g on g.id=a.circle_id
    join app_private.circle_members m on m.circle_id=g.id and m.user_id=${u.id}::uuid and m.state='joined'
    join public.profiles f on f.user_id=a.author and f.university_id=g.institution_id and f.deleted_at is null
    where g.institution_id=${u.universityId}::uuid and g.id=${group}::uuid and ${allowed(u.id, sql`a.author`)}
    and a.deleted_at is null and not exists(select 1 from app_private.circle_hidden h where h.message_id=a.id and h.user_id=m.user_id)`;
    return { u, db, group, posts };
  }
  async function reactors(c: Context<Env>, discussion: boolean) {
    const { db, u, posts, group } = scope(c);
    const post = id(c.req.param("post") || "");
    const after = c.req.query("after") ? id(c.req.query("after")!) : null;
    const reactions = discussion ? sql`
      join ${table} d on d.post_id=p.id and p.info and d.group_id=${group}::uuid
        and d.institution_id=${u.universityId}::uuid and d.id=${id(c.req.param("comment") || "")}::uuid
        and ${allowed(u.id,sql`d.author_user_id`)}
      join app_private.discussion_reactions i on i.comment_id=d.id and i.institution_id=d.institution_id`
      : sql`join app_private.group_interactions i on i.post_id=p.id`;
    const rows = await db.execute(sql`
      select i.user_id,i.emoji,f.display_name,f.profile_image_url avatar_url
      from (${posts}) p ${reactions}
      join public.profiles f on f.user_id=i.user_id and f.university_id=${u.universityId}::uuid and f.deleted_at is null
      where p.id=${post}::uuid and i.legacy=${legacy} and i.emoji is not null
      and (${after}::uuid is null or i.user_id>${after}::uuid) and ${allowed(u.id,sql`i.user_id`)}
      order by i.user_id limit 60`);
    return c.json({ people:rows.rows });
  }
  routes.get("/:id/posts/:post/reactions", c=>reactors(c,false));
  routes.get("/:id/posts/:post/discussion/:comment/reactions", c=>reactors(c,true));
  routes.post("/:id/ownership", async c => {
    const { db, u, group } = scope(c);
    const d = await input(c, z.discriminatedUnion("action", [
      z.object({action:z.literal("delete"), name:z.string().min(3).max(100)}).strict(),
      z.object({action:z.literal("transfer"),member:z.string().uuid()}).strict(),
    ]));
    const groups = legacy ? sql`public.student_groups` : sql`app_private.circles`;
    const members = legacy ? sql`public.student_group_members` : sql`app_private.circle_members`;
    const owner = legacy ? sql`owner_user_id` : sql`owner`;
    const fk = legacy ? sql`group_id` : sql`circle_id`;
    const owned = sql`g.id=${group}::uuid and g.institution_id=${u.universityId}::uuid and g.${owner}=${u.id}::uuid
      and exists(select 1 from ${members} own where own.${fk}=g.id and own.user_id=g.${owner} and
        ${legacy?sql`own.institution_id=g.institution_id and own.role='ADMIN'`:sql`own.state='joined'`})`;
    const mutation = d.action==="delete" ?
      sql`changed as (delete from ${groups} g where ${owned} and g.name=${d.name} returning id)` :
      sql`eligible as (
        select g.id,m.user_id from ${groups} g join ${members} m on m.${fk}=g.id
        join public.profiles p on p.user_id=m.user_id and p.university_id=g.institution_id and p.deleted_at is null
        join public.users x on x.id=p.user_id and x.deleted_at is null and x.status::text='ACTIVE'
        where ${owned} and m.user_id=${d.member}::uuid and m.user_id<>g.${owner}
        and ${legacy ? sql`m.institution_id=g.institution_id` : sql`m.state='joined'`}
        and not exists(select 1 from public.account_restrictions r where r.user_id=x.id and r.revoked_at is null
          and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()))
        and ${legacy ? sql`(select count(*) from public.student_groups h where h.owner_user_id=x.id)<20` : sql`true`}
        and ${allowed(u.id,sql`m.user_id`)} for update of g,m
      ), changed as (
        update ${groups} g set ${owner}=e.user_id,request_id=gen_random_uuid()
          ${legacy ? sql`` : sql`,invite=gen_random_uuid()`}
        from eligible e where e.id=g.id and ${owned} returning g.id
      ), roles as (
        update ${members} m set ${legacy ? sql`role=case when m.user_id=${d.member}::uuid then 'ADMIN' else 'MEMBER' end` : sql`is_admin=false`}
        from changed q where m.${fk}=q.id and m.user_id in(${d.member}::uuid,${u.id}::uuid)
      )`;
    const cleanup = d.action === "delete" ? sql`notices as (
      delete from public.in_app_notifications n using changed c
      where n.institution_id=${u.universityId}::uuid and
      ${legacy ? sql`n.path like '/community?id='||c.id||'&kind=%'` :
        sql`(n.path='/circle?id='||c.id or n.path like '/circle?id='||c.id||'&post=%')`}
    ),` : sql``;
    const result = await db.execute(sql`with ${mutation}, ${cleanup} audit as (
      insert into app_private.audit_events(actor_user_id,university_id,action,target_type,target_id,outcome,metadata)
      select ${u.id}::uuid,${u.universityId}::uuid,${"group."+d.action},${legacy?"student_group":"circle"},id::text,'succeeded',
      ${JSON.stringify(d.action==="transfer"?{newOwner:d.member}:{})}::jsonb from changed)
      select id from changed`);
    if(!firstRow(result)) throw new AppError(403,"FORBIDDEN","Check ownership, group name or membership and try again.");
    return c.json({ok:true});
  });
  routes.post("/:id/admin", async (c) => {
    const { db, u, group } = scope(c),
      d = await input(c, z.object({ member: z.string().uuid(), enabled: z.boolean() }).strict());
    const condition = sql`g.id=${group}::uuid and g.institution_id=${u.universityId}::uuid and m.user_id=${d.member}::uuid and m.user_id<>${u.id}::uuid
  and (not ${d.enabled}::boolean or (
    exists(select 1 from public.profiles p join public.users x on x.id=p.user_id and x.deleted_at is null and x.status::text='ACTIVE'
    where p.user_id=m.user_id and p.deleted_at is null and p.university_id=g.institution_id)
    and not exists(select 1 from public.account_restrictions r where r.user_id=m.user_id and r.revoked_at is null
      and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()))
    and ${allowed(u.id,sql`m.user_id`)}))`;
    const result = await db.execute(
      legacy
        ? sql`with managed as (
     select id,institution_id,owner_user_id,kind from public.student_groups where id=${group}::uuid
     and institution_id=${u.universityId}::uuid and owner_user_id=${u.id}::uuid for update
   ) update public.student_group_members m set role=${d.enabled ? "ADMIN" : "MEMBER"} from managed g
   where m.group_id=g.id and g.owner_user_id=${u.id}::uuid and m.institution_id=g.institution_id and ${condition} returning m.role`
        : sql`with managed as (
     select id,institution_id,owner,kind from app_private.circles where id=${group}::uuid
     and institution_id=${u.universityId}::uuid and owner=${u.id}::uuid for update
   ) update app_private.circle_members m set is_admin=${d.enabled} from managed g
   where m.circle_id=g.id and m.state='joined' and g.owner=${u.id}::uuid and ${condition} returning m.is_admin`,
    ).catch((error: unknown) => {
      const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
      if (cause instanceof Error && cause.message.includes("chat_admin_limit"))
        throw new AppError(409, "CONFLICT", "You can have five admins, including the owner. Remove an admin before adding another.");
      throw error;
    });
    if (!firstRow(result))
      throw new AppError(403, "FORBIDDEN", "Only the owner can change another member’s role.");
    return c.json({ enabled: d.enabled });
  });
  routes.post("/:id/seen", async (c) => {
    const { db, u, posts } = scope(c),
      d = await input(c, z.object({ ids: z.array(z.string().uuid()).min(1).max(60) }).strict());
    await db.execute(sql`with viewed as (
      select p.id,p.info from (${posts}) p where p.author<>${u.id}::uuid and p.id in (${sql.join(
     d.ids.map((value) => sql`${value}::uuid`),
     sql`,`,
   )})
   ), notices as (
      update public.in_app_notifications n set read_at=now() from viewed v
      where n.user_id=${u.id}::uuid and n.institution_id=${u.universityId}::uuid and n.read_at is null
      and ${legacy ? sql`n.dedupe_key in ('study-tag:'||v.id||':'||n.user_id,'community-post:'||v.id||':'||n.user_id,'community-urgent:'||v.id||':'||n.user_id)`
        : sql`n.dedupe_key in ('circle-tag:'||v.id||':'||n.user_id,'circle-info:'||v.id||':'||n.user_id)`}
   )
   ${legacy?sql``:sql`, progress as (
     update app_private.circle_members m set last_seen=latest.stamp from (
       select a.circle_id,max(a.created_at) stamp from app_private.circle_messages a join viewed v on v.id=a.id group by a.circle_id
     ) latest where m.user_id=${u.id}::uuid and m.circle_id=latest.circle_id and m.state='joined' and m.last_seen<latest.stamp
   )`}
   insert into app_private.group_interactions(legacy,post_id,user_id,seen)
   select ${legacy},v.id,${u.id}::uuid,true from viewed v where v.info
   on conflict(legacy,post_id,user_id) do update set seen=true where not group_interactions.seen`);
    return c.json({ ok: true });
  });
  routes.post("/:id/posts/:post/reaction", async (c) => {
    const { db, u, posts } = scope(c),
      d = await input(
        c,
        z.object({ emoji: groupEmoji }).strict(),
      );
    const r = await db.execute(sql`insert into app_private.group_interactions(legacy,post_id,user_id,emoji,reaction_at)
   select ${legacy},p.id,${u.id}::uuid,${d.emoji},clock_timestamp() from (${posts}) p where p.id=${id(c.req.param("post"))}::uuid
   on conflict(legacy,post_id,user_id) do update set emoji=excluded.emoji,
     reaction_at=case when group_interactions.emoji is distinct from excluded.emoji then excluded.reaction_at else group_interactions.reaction_at end returning emoji`);
    if (!firstRow(r)) throw unavailable();
    return c.json({ ok: true });
  });
  const noEdit = () => new AppError(409, "CONFLICT", "You can only edit your own messages for 5 minutes.");
  routes.patch("/:id/posts/:post", async (c) => {
    const { db, u, posts } = scope(c);
    const postId = id(c.req.param("post"));
    const { body } = await input(c, z.object({ body: z.string().trim().min(1).max(legacy ? 5000 : 3000) }).strict());
    const access = sql`from (${posts}) p where p.id=${postId}::uuid and p.id=a.id
      and p.author=${u.id}::uuid and (not p.info or p.admin)
      and a.media_id is null and not a.is_kira and a.created_at>clock_timestamp() - interval '5 minutes'`;
    const edit = sql`set body=${body},edited_at=case when a.body=${body} then a.edited_at else now() end`;
    const result = firstRow(await db.execute(legacy
      ? sql`update public.student_group_posts a ${edit},
          title=case when a.title=left(split_part(a.body,E'\\n',1),140) or a.title='Photo'
            then left(split_part(${body}::text,E'\\n',1),140) else a.title end
          ${access} and jsonb_array_length(a.poll_options)=0 returning a.id,a.body,a.edited_at`
      : sql`update app_private.circle_messages a ${edit}
          ${access} and a.kind<>'poll' and a.deleted_at is null returning a.id,a.body,a.edited_at`));
    if (!result) throw noEdit();
    return c.json(result);
  });
  routes.patch("/:id/posts/:post/discussion/:comment", async (c) => {
    const { db, u, posts, group } = scope(c);
    const { body } = await input(c, z.object({ body: z.string().trim().min(1).max(2000) }).strict());
    const result = firstRow(await db.execute(sql`
      update ${table} d set body=${body},edited_at=case when d.body=${body} then d.edited_at else now() end
      from (${posts}) p where p.info and p.id=${id(c.req.param("post"))}::uuid and d.post_id=p.id
        and d.id=${id(c.req.param("comment"))}::uuid and d.author_user_id=${u.id}::uuid
        and d.institution_id=${u.universityId}::uuid and d.group_id=${group}::uuid
        and d.media_id is null and d.created_at>clock_timestamp() - interval '5 minutes'
      returning d.id,d.body,d.edited_at`));
    if (!result) throw noEdit();
    return c.json(result);
  });
  routes.put("/:id/posts/:post/discussion/:comment/reaction", async (c) => {
    const { db, u, posts, group } = scope(c);
    const { emoji } = await input(c, z.object({ emoji: groupEmoji }).strict());
    const visible = sql`select d.id from ${table} d join (${posts}) p on p.info and p.id=d.post_id
      join public.profiles f on f.user_id=d.author_user_id and f.university_id=d.institution_id and f.deleted_at is null
      where p.id=${id(c.req.param("post"))}::uuid and d.id=${id(c.req.param("comment"))}::uuid
        and d.institution_id=${u.universityId}::uuid and d.group_id=${group}::uuid
        and ${allowed(u.id, sql`d.author_user_id`)}`;
    if (!emoji) {
      await db.execute(sql`delete from app_private.discussion_reactions where legacy=${legacy}
        and user_id=${u.id}::uuid and institution_id=${u.universityId}::uuid and comment_id in (${visible})`);
    } else {
      const saved = firstRow(await db.execute(sql`
        insert into app_private.discussion_reactions(institution_id,legacy,comment_id,user_id,emoji)
        select ${u.universityId}::uuid,${legacy},v.id,${u.id}::uuid,${emoji} from (${visible}) v
        on conflict(legacy,comment_id,user_id) do update set emoji=excluded.emoji returning emoji`));
      if (!saved) throw unavailable();
    }
    return c.json({ emoji });
  });
  routes.get("/:id/posts/:post/discussion", async (c) => {
    const { db, u, posts, group } = scope(c),
      before = c.req.query("before") ? id(c.req.query("before")!) : null;
    const r =
      await db.execute(sql`select d.id,d.parent_id,d.body,d.author_user_id,d.media_id,d.created_at,f.display_name,f.profile_image_url avatar_url,
    d.edited_at,parent.body parent_body,pf.display_name parent_name,
    (select jsonb_object_agg(emoji,n) from (select emoji,count(*)::int n from app_private.discussion_reactions i
     where i.legacy=${legacy} and i.comment_id=d.id and i.institution_id=d.institution_id
     and ${allowed(u.id,sql`i.user_id`)} group by emoji) counts) reactions,
    (select emoji from app_private.discussion_reactions i where i.legacy=${legacy} and i.comment_id=d.id
     and i.institution_id=d.institution_id and i.user_id=${u.id}::uuid) my_reaction
    from ${table} d join (${posts}) p on p.info and p.id=d.post_id
    join public.profiles f on f.user_id=d.author_user_id and f.university_id=d.institution_id and f.deleted_at is null
    left join ${table} parent on parent.id=d.parent_id and parent.post_id=d.post_id and ${allowed(u.id, sql`parent.author_user_id`)}
    left join public.profiles pf on pf.user_id=parent.author_user_id and pf.university_id=d.institution_id and pf.deleted_at is null
    where d.group_id=${group}::uuid and d.institution_id=${u.universityId}::uuid and d.post_id=${id(c.req.param("post"))}::uuid and ${allowed(u.id, sql`d.author_user_id`)}
    and (${before}::uuid is null or (d.created_at,d.id)<(select x.created_at,x.id from ${table} x where x.post_id=d.post_id and x.id=${before}::uuid))
    order by d.created_at desc,d.id desc limit 60`);
    return c.json({ comments: r.rows.reverse() });
  });
  routes.post("/:id/posts/:post/discussion", async (c) => {
    const { db, u, group, posts } = scope(c);
    const d = await input(
      c,
      z
        .object({
          requestId: z.string().uuid(),
          body: z.string().trim().max(2000),
          parentId: z.string().uuid().optional(),
          mediaId: z.string().uuid().optional(),
        })
        .strict(),
    );
    if (!d.body && (!legacy || !d.mediaId)) throw new AppError(400, "BAD_REQUEST", "Write a comment first.");
    const r =
      await db.execute(sql`insert into ${table} as original(post_id,group_id,institution_id,author_user_id,body,parent_id,request_id,media_id)
    select p.id,${group}::uuid,${u.universityId}::uuid,${u.id}::uuid,${d.body},${d.parentId ?? null}::uuid,${d.requestId}::uuid,${d.mediaId ?? null}::uuid
    from (${posts}) p where p.info and p.id=${id(c.req.param("post"))}::uuid
    and (${d.mediaId ?? null}::uuid is null or (${legacy} and exists(select 1 from public.media_objects f where f.id=${d.mediaId ?? null}::uuid and f.institution_id=${u.universityId}::uuid and f.owner_user_id=${u.id}::uuid and f.kind='post' and f.content_type like 'image/%' and f.deleted_at is null)))
    and (${d.parentId ?? null}::uuid is null or exists(select 1 from ${table} x where x.id=${d.parentId ?? null}::uuid and x.post_id=p.id and ${allowed(u.id, sql`x.author_user_id`)}))
    on conflict(author_user_id,request_id) do update set request_id=excluded.request_id where original.post_id=excluded.post_id and original.parent_id is not distinct from excluded.parent_id and original.body=excluded.body and original.media_id is not distinct from excluded.media_id returning id`);
    if (!firstRow(r)) throw unavailable();
    return c.json(firstRow(r), 201);
  });
  routes.delete("/:id/posts/:post/discussion/:comment", async (c) => {
    const { db, u, posts } = scope(c);
    const r = await db.execute(
      sql`delete from ${table} d using (${posts}) p where p.info and p.id=d.post_id and p.id=${id(c.req.param("post"))}::uuid and d.id=${id(c.req.param("comment"))}::uuid and (p.admin or d.author_user_id=${u.id}::uuid) returning d.id`,
    );
    if (!firstRow(r)) throw unavailable();
    return c.json({ deleted: true });
  });
  return routes;
}
