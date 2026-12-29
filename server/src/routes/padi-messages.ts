import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { database, firstRow } from "../lib/database";
import { id, input } from "../lib/input";
import { AppError } from "../lib/errors";
import { publishUserReads } from "../lib/live-updates";
import { currentUser } from "../middleware/auth";
import { deliverCommunityPush } from "../services/community-push";
import type { AuthenticatedUser, Bindings, Variables } from "../types";

/** Roommate conversations. Mounted under /v1/campus, which authenticates and rate limits. */
export const padiMessageRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const intro = z
  .object({
    name: z.string().trim().min(1).max(100),
    hobbies: z.string().trim().min(1).max(100),
    dislikes: z.string().trim().min(1).max(100),
    age: z.string().regex(/^[1-9]\d{0,2}$/).refine((age) => Number(age) <= 120),
  })
  .strict();
const unavailable = () => new AppError(404, "NOT_FOUND", "This Padi conversation is unavailable.");
const access = (user: AuthenticatedUser) => sql`app_private.padi_access(${user.id}::uuid,${user.universityId}::uuid)`;

padiMessageRoutes.post("/open", async (c) => {
  const user = currentUser(c);
  const request = await input(c, z.union([
    z.object({ roomId: z.string().uuid(), intro: intro.optional() }).strict(),
    z.object({ requestId: z.string().uuid() }).strict(),
  ]));
  const candidate = "roomId" in request
    ? sql`select r.id,r.owner,${user.id}::uuid guest,q.id request_id,
        coalesce(q.intro,${request.intro ? JSON.stringify(request.intro) : null}::jsonb) intro
      from app_private.padi_rooms r
      left join app_private.padi_requests q on q.room_id=r.id and q.user_id=${user.id}::uuid
      where r.id=${request.roomId}::uuid and r.institution_id=${user.universityId}::uuid
        and q.status is distinct from 'declined'`
    : sql`select r.id,r.owner,q.user_id guest,q.id request_id,q.intro
      from app_private.padi_requests q join app_private.padi_rooms r on r.id=q.room_id
      where q.id=${request.requestId}::uuid and q.status<>'declined' and r.owner=${user.id}::uuid
        and r.institution_id=${user.universityId}::uuid`;
  const thread = firstRow(await database(c.env).execute(sql`
    with candidate as (${candidate})
    insert into app_private.padi_threads as t(room_id,guest_id,request_id,guest_intro)
    select d.id,d.guest,d.request_id,d.intro from candidate d
    where d.guest<>d.owner and d.intro is not null
      and (select count(*) from public.profiles p join public.users a on a.id=p.user_id
        where p.user_id in(d.guest,d.owner) and p.university_id=${user.universityId}::uuid
          and p.deleted_at is null and a.deleted_at is null and a.status::text='ACTIVE')=2
      and not exists(select from public.user_blocks k where (k.blocker_id=d.owner and k.blocked_id=d.guest)
        or (k.blocker_id=d.guest and k.blocked_id=d.owner))
    on conflict(room_id,guest_id) do update set request_id=coalesce(excluded.request_id,t.request_id)
    returning id`));
  if (!thread) throw unavailable();
  return c.json({ thread });
});

padiMessageRoutes.get("/", async (c) => {
  const user = currentUser(c), offset = Math.max(0, Math.min(10000, parseInt(c.req.query("offset") || "", 10) || 0));
  const threads = await database(c.env).execute(sql`
    select t.id,t.peer,t.area,t.avatar,t.intro->>'name' as name,m.body,m.created_at,
      (select count(*)::int from app_private.padi_messages z where z.thread_id=t.id
        and z.read_at is null and z.sender_id=t.peer) unread
    from ${access(user)} t
    join lateral (select * from app_private.padi_messages where thread_id=t.id
      order by created_at desc,id desc limit 1) m on true
    order by m.created_at desc,t.id desc limit 40 offset ${offset}`);
  return c.json({ threads: threads.rows });
});

padiMessageRoutes.get("/:id", async (c) => {
  const user = currentUser(c), threadId = id(c.req.param("id")), before = c.req.query("before") ? id(c.req.query("before")!) : null;
  const thread = firstRow(await database(c.env).execute(sql`
    select t.*,coalesce((select json_agg(page order by page.created_at desc,page.id desc) from (
      select m.id,m.sender_id,m.body,m.created_at,m.read_at
      from app_private.padi_messages m where m.thread_id=t.id
        and (${before}::uuid is null or (m.created_at,m.id)<(
          select created_at,id from app_private.padi_messages where id=${before}::uuid and thread_id=t.id))
      order by m.created_at desc,m.id desc limit 50
    ) page),'[]'::json) messages from ${access(user)} t where t.id=${threadId}::uuid`));
  if (!thread) throw unavailable();
  return c.json({ thread });
});

padiMessageRoutes.post("/:id/read", async (c) => {
  const user = currentUser(c), threadId = id(c.req.param("id"));
  const { last } = await input(c, z.object({ last: z.string().uuid() }).strict());
  const seen = firstRow(await database(c.env).execute<{ peer: string }>(sql`
    with seen as (
      update app_private.padi_messages m set read_at=now()
      from ${access(user)} t, app_private.padi_messages boundary
      where t.id=${threadId}::uuid and m.thread_id=t.id and m.sender_id=t.peer
        and m.read_at is null and boundary.id=${last}::uuid and boundary.thread_id=t.id
        and (m.created_at,m.id)<=(boundary.created_at,boundary.id)
      returning m.id,m.sender_id
    ), acknowledged as (
      update public.in_app_notifications n set read_at=now() from seen
      where n.user_id=${user.id}::uuid and n.read_at is null and n.dedupe_key='padi-message:'||seen.id::text
    ) select sender_id peer from seen limit 1`));
  if (seen)
    try {
      c.executionCtx.waitUntil(Promise.allSettled([user.id, seen.peer].map((account) =>
        publishUserReads(c.env, account, user.universityId, {
          id: "padi-read:" + last,
          prefixes: account === user.id ? ["/v1/campus/padi-messages", "/v1/notifications/inbox"] : ["/v1/campus/padi-messages"],
        }))));
    } catch { /* Local tests have no execution context. */ }
  return c.json({ ok: true });
});

padiMessageRoutes.post("/:id/send", async (c) => {
  const user = currentUser(c), threadId = id(c.req.param("id"));
  const message = await input(c, z.object({ requestKey: z.string().uuid(), body: z.string().trim().min(1).max(3000) }).strict());
  const saved = firstRow(await database(c.env).execute<{ id: string; inserted: boolean; peer: string }>(sql`
    with permitted as (select * from ${access(user)} where id=${threadId}::uuid),
    saved as (
      insert into app_private.padi_messages as m(thread_id,sender_id,request_key,body)
      select id,${user.id}::uuid,${message.requestKey}::uuid,${message.body} from permitted
      on conflict(sender_id,request_key) do update set request_key=excluded.request_key
        where m.thread_id=excluded.thread_id and m.body=excluded.body
      returning id,thread_id,(xmax=0) as inserted
    ), notice as (
      insert into public.in_app_notifications(user_id,institution_id,actor_user_id,title,body,path,dedupe_key)
      select t.peer,${user.universityId}::uuid,${user.id}::uuid,'Padi','You have a new roommate message.',
        '/padi-messages?id='||t.id::text,'padi-message:'||m.id::text
      from saved m join permitted t on t.id=m.thread_id where m.inserted
      on conflict do nothing returning user_id,title,body,dedupe_key
    ), queued as (
      insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)
      select user_id,'PUSH',title,body,dedupe_key from notice on conflict do nothing
    )
    select m.id,m.inserted,t.peer from saved m join permitted t on m.thread_id=t.id`));
  if (!saved) throw unavailable();
  if (saved.inserted)
    try {
      c.executionCtx.waitUntil(Promise.allSettled([
        deliverCommunityPush(c.env, "padi-message:" + saved.id),
        ...[user.id, saved.peer].map((account) => publishUserReads(c.env, account, user.universityId, { id: saved.id, prefixes: ["/v1/campus/padi-messages"] })),
      ]));
    } catch { /* The minute schedule still delivers the notice. */ }
  return c.json({ id: saved.id }, saved.inserted ? 201 : 200);
});
