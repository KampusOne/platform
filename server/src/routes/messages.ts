import { visibleStories } from "./stories";
import {containsContactDetails} from '../lib/chat-contacts';
import { publishUserReads } from "../lib/live-updates";
import { Hono, type Context } from "hono";
import { sql, type SQL } from "drizzle-orm";
import { ballotMessage, directBallot } from "../lib/message-ballots";
import { deliverCommunityPush } from "../services/community-push";
import { z, directMessageInputSchema, directMessageReactionSchema, directMessageReportReasonSchema } from "@kampusone/contracts";
import { database, firstRow } from "../lib/database";
import { input, id } from "../lib/input";
import { AppError } from "../lib/errors";
import { sha256 } from "../lib/security";
import { currentUser, requireAuth } from "../middleware/auth";
import {
  requireProfileSafety,
  requireUnblocked,
  unblockedAuthor,
} from "../lib/profile-safety";
import type { Bindings, Variables } from "../types";

export const messageRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();

const messageInput = z.union([directMessageInputSchema.transform((message) => ({ ...message, ballot: undefined })), ballotMessage]);
/** Sends this message's own push now. The minute schedule still covers a failure. */
function dispatchMessage(c: Context<{ Bindings: Bindings; Variables: Variables }>, messageId: string) {
  try {
    c.executionCtx.waitUntil(deliverCommunityPush(c.env, "message:" + messageId).catch(() =>
      console.warn(JSON.stringify({ level: "warn", event: "message.push_deferred" }))));
  } catch { /* Local tests have no execution context. */ }
}

messageRoutes.use("/*", requireAuth);
messageRoutes.use('/*',async(c,next)=>{
  await next();
  if(c.req.method==='GET'||!c.res.ok||c.env.LIVE_UPDATES_ENABLED!=='true'||!c.env.LIVE_USERS)return;
  const threadId=c.req.path.match(/\/threads\/([0-9a-f-]{36})/i)?.[1];if(!threadId)return;
  const user=currentUser(c);
  const notify=async()=>{
    const targets=await database(c.env).execute<{user_id:string;university_id:string|null}>(sql`select p.user_id,p.university_id from public.direct_threads t join public.profiles p on p.user_id in(t.initiator_id,t.recipient_id) where t.id=${threadId}::uuid and ${user.id}::uuid in(t.initiator_id,t.recipient_id) and p.deleted_at is null`);
    await Promise.all(targets.rows.map(target=>publishUserReads(c.env,target.user_id,target.university_id,{id:c.get('requestId')+':'+target.user_id,prefixes:['/v1/messages/inbox','/v1/messages/threads/'+threadId,'/v1/notifications/inbox']})));
  };
  try{c.executionCtx.waitUntil(notify().catch(()=>undefined));}catch{/* A unavailable event stream never changes a confirmed write. */}
});

messageRoutes.use("/*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  await requireProfileSafety(c.env);
  await next();
});

type Thread = {
  id: string;
  institution_id: string | null;
  initiator_id: string;
  recipient_id: string;
  status: string;
  padi_waiting: boolean;
  request_sent: boolean;
  voice_history: boolean;
  ballots: boolean;
  kind: "GENERAL";
  access_ends_at: null;
};

function messageMediaLabel(contentType: string | null | undefined) {
  const mime = (contentType ?? "").toLowerCase();
  if (mime === "image/gif") return "GIF";
  if (mime.startsWith("image/")) return "Picture";
  if (mime.startsWith("video/")) return "Video";
  if (mime.startsWith("audio/")) return "Voice note";
  if (mime === "application/pdf") return "PDF";
  return "Document";
}

type DirectMessageRow = {
  id: string;
  sender_id: string;
  body: string;
  media_id: string | null;
  unsent_at: string | null;
  missed_call_id: string | null;
  has_ballot: boolean;
};

// Hiding belongs to a single participant. In particular it must not change
// read receipts, the other participant's history or moderation evidence.
function visibleMessage(viewer: string, alias: "m" | "reply" | "latest" = "m"): SQL {
  const row = sql.identifier(alias);
  return sql`
    not exists (select 1 from app_private.direct_message_hides h
      where h.user_id=${viewer}::uuid and h.message_id=${row}.id)
    and not exists (select 1 from app_private.direct_thread_hides h
      where h.user_id=${viewer}::uuid and h.thread_id=${row}.thread_id and ${row}.created_at<=h.cleared_at)
  `;
}

// A missed call is server-authored even though its sender_id is the caller.
// The room lookup also works for the original pilot rows. A normal text message
// with the same wording remains editable, including before voice is installed.
function missedCallId(thread: Thread) {
  return thread.voice_history ? sql`(
    select r.id from app_private.voice_rooms r
    where r.id=m.id and r.thread_id=m.thread_id and r.starter=m.sender_id
      and r.kind='direct' and r.result='missed'
  )` : sql`null::uuid`;
}

async function messageFor(env: Bindings, viewer: string, thread: Thread, messageId: string) {
  const message = firstRow(
    await database(env).execute<DirectMessageRow>(sql`
      select id,sender_id,body,media_id,unsent_at,${missedCallId(thread)} as missed_call_id,
        ${thread.ballots ? sql`exists(select 1 from app_private.direct_ballots b where b.message_id=m.id)` : sql`false`} as has_ballot
      from public.direct_messages m
      where id=${messageId}::uuid and ${visibleMessage(viewer)}
        and thread_id=${thread.id}::uuid
    `),
  );
  if (!message) throw new AppError(404, "NOT_FOUND", "Message not found.");
  return message;
}

async function threadFor(env: Bindings, userId: string, threadId: string) {
  const thread = firstRow(
    await database(env).execute<Thread>(sql`
      select
        id,
        institution_id,
        initiator_id,
        recipient_id,
        status,
        coalesce((to_jsonb(t)->>'padi_intro')::boolean,false) and initiator_id=${userId}::uuid
          and not exists(select 1 from public.direct_messages m where m.thread_id=t.id
            and m.sender_id=t.recipient_id) as padi_waiting,
        status='REQUESTED' and exists(select 1 from public.direct_messages m
          where m.thread_id=t.id) as request_sent,
        to_regclass('app_private.voice_rooms') is not null as voice_history,
        to_regclass('app_private.direct_ballots') is not null as ballots,
        'GENERAL'::text as kind,
        null::timestamptz as access_ends_at
      from public.direct_threads t
      where id=${threadId}::uuid
        and ${userId}::uuid in (initiator_id,recipient_id)
        and ${unblockedAuthor(userId,sql`case when t.initiator_id=${userId}::uuid then t.recipient_id else t.initiator_id end`)}
    `),
  );
  if (!thread) throw new AppError(404, "NOT_FOUND", "Conversation not found.");
  return thread;
}

async function chatPolicy(env:Bindings,thread:Thread) {
 const record=firstRow(await database(env).execute<{restricted:boolean;suspended_until:string|null}>(sql`select t.suspended_until,
 exists(select 1 from public.agent_profiles a where a.user_id in(t.initiator_id,t.recipient_id) and a.agent_type in('VENDOR','RIDER') and a.status='ACTIVE')
 and not exists(select 1 from public.agent_profiles a where a.user_id in(t.initiator_id,t.recipient_id) and a.agent_type='TUTOR' and a.status='ACTIVE') as restricted
 from public.direct_threads t where t.id=${thread.id}::uuid`));
 return record??{restricted:false,suspended_until:null};
}
async function guardContactMessage(env:Bindings,thread:Thread,actorId:string,messageId:string,body:string) {
 const policy=await chatPolicy(env,thread);
 if(!policy.restricted)return;
 if(policy.suspended_until&&Date.parse(policy.suspended_until)>Date.now())throw new AppError(403,'FORBIDDEN','This conversation is suspended until '+new Date(policy.suspended_until).toLocaleDateString('en-NG')+'.',{reason:'CHAT_CONTACT_SUSPENDED',endsAt:policy.suspended_until});
 if(!containsContactDetails(body))return;
 const result=firstRow(await database(env).execute<{suspended_until:string}>(sql`with violation as(insert into app_private.chat_contact_violations(message_id,thread_id,actor_id,content_hash) values(${messageId}::uuid,${thread.id}::uuid,${actorId}::uuid,${await sha256(body)}) on conflict(message_id)do nothing returning message_id), suspended as(update public.direct_threads set suspended_until=now()+interval '3 days' where id=${thread.id}::uuid and exists(select 1 from violation) returning suspended_until)select suspended_until from suspended`));
 throw new AppError(403,'FORBIDDEN','Phone numbers and account details cannot be shared with this agent. The message was removed and this conversation is suspended for 3 days.',{reason:'CHAT_CONTACT_BLOCKED',endsAt:result?.suspended_until??policy.suspended_until});
}

async function unreadMessages(env: Bindings, userId: string) {
  const result = await database(env).execute<{ unread_count: number }>(sql`
    select count(*)::int as unread_count
    from public.direct_messages m
    join public.direct_threads t on t.id=m.thread_id
    join public.profiles p on p.user_id=case
      when t.initiator_id=${userId}::uuid then t.recipient_id else t.initiator_id end
    where ${userId}::uuid in(t.initiator_id,t.recipient_id)
      and t.status<>'DECLINED' and p.deleted_at is null
      and ${unblockedAuthor(userId, sql`p.user_id`)}
      and m.sender_id<>${userId}::uuid and m.read_at is null and m.unsent_at is null
      and ${visibleMessage(userId)}
  `);
  return firstRow(result)?.unread_count ?? 0;
}

const selectionIds = z.array(z.string().uuid()).min(1).max(500);
messageRoutes.post("/hide", async (c) => {
  const user = currentUser(c);
  const data = await input(c, z.union([
    z.object({ threadIds: selectionIds }).strict(),
    z.object({ threadId: z.string().uuid(), messageIds: selectionIds }).strict(),
  ]));
  const db = database(c.env);
  const ids = [...new Set("threadIds" in data ? data.threadIds : data.messageIds)];
  const selected = sql`select value::uuid as id from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)`;
  const member = sql`${user.id}::uuid in (t.initiator_id,t.recipient_id)
    and t.institution_id is not distinct from ${user.universityId}::uuid`;
  // Validate the entire batch before changing anything, in a single statement.
  const changed = "threadIds" in data ? await db.execute(sql`
    with targets as (
      select t.id,t.institution_id from public.direct_threads t where t.id in (${selected}) and ${member}
    )
    insert into app_private.direct_thread_hides as existing(user_id,thread_id,institution_id,cleared_at)
    select ${user.id}::uuid,id,institution_id,now() from targets where (select count(*) from targets)=${ids.length}
    on conflict(user_id,thread_id) do update set
      cleared_at=greatest(existing.cleared_at,excluded.cleared_at),changed_at=now()
    returning thread_id
  `) : await db.execute(sql`
    with targets as (
      select m.id,m.thread_id,t.institution_id from public.direct_messages m
      join public.direct_threads t on t.id=m.thread_id
      where m.id in (${selected}) and m.thread_id=${data.threadId}::uuid and ${member}
    ), saved as (
      insert into app_private.direct_message_hides(user_id,message_id,institution_id)
      select ${user.id}::uuid,id,institution_id from targets where (select count(*) from targets)=${ids.length}
      on conflict do nothing
    )
    insert into app_private.direct_thread_hides(user_id,thread_id,institution_id)
    select distinct ${user.id}::uuid,thread_id,institution_id from targets where (select count(*) from targets)=${ids.length}
    on conflict(user_id,thread_id) do update set changed_at=now()
    returning thread_id
  `);
  if (!changed.rows.length) throw new AppError(404, "NOT_FOUND", "Some selected items are unavailable.");
  return c.json({ hidden: ids.length, unreadCount: await unreadMessages(c.env,user.id) });
});

messageRoutes.get('/shared/:id',async c=>{
 const user=currentUser(c),messageId=id(c.req.param('id'));
 const row=firstRow(await database(c.env).execute<{thread_id:string}>(sql`select m.thread_id from public.direct_messages m join public.direct_threads t on t.id=m.thread_id where m.id=${messageId}::uuid and m.unsent_at is null and ${visibleMessage(user.id)} and ${user.id}::uuid in(t.initiator_id,t.recipient_id)`));
 if(!row)throw new AppError(404,'NOT_FOUND','This message is unavailable for your account.');
 await threadFor(c.env,user.id,row.thread_id);
 return c.json({threadId:row.thread_id});
});
messageRoutes.get("/inbox", async (c) => {
  const user = currentUser(c);
  const filter = z
    .enum(["All", "Unread", "Requests", "Tutor", "Vendor", "Rider"])
    .safeParse(c.req.query("filter") ?? "All");
  if (!filter.success) {
    throw new AppError(400, "BAD_REQUEST", "Choose a conversation filter.");
  }

  let cursor: { at: string; id: string } | undefined;
  const before = c.req.query("before");
  if (before) {
    try {
      cursor = z
        .object({ at: z.string().datetime(), id: z.string().uuid() })
        .strict()
        .parse(JSON.parse(atob(before)));
    } catch {
      throw new AppError(
        400,
        "BAD_REQUEST",
        "Refresh conversations before loading more.",
      );
    }
  }

  const db = database(c.env);
  const visibility = sql`
    ${user.id}::uuid in(t.initiator_id,t.recipient_id)
    and t.status<>'DECLINED'
    and p.deleted_at is null
    and ${unblockedAuthor(user.id, sql`p.user_id`)}
  `;

  const [rows, total] = await Promise.all([
    db.execute(sql`
      select
        t.id,
        'GENERAL'::text as kind,
        t.status,
        t.initiator_id,
        t.recipient_id,
        t.updated_at,
        (select m.id from public.direct_messages m where m.thread_id=t.id and m.unsent_at is null and ${visibleMessage(user.id)} order by m.created_at desc,m.id desc limit 1) as last_message_id,
        (select m.sender_id from public.direct_messages m where m.thread_id=t.id and m.unsent_at is null and ${visibleMessage(user.id)} order by m.created_at desc,m.id desc limit 1) as last_sender_id,
        (select m.read_at from public.direct_messages m where m.thread_id=t.id and m.unsent_at is null and ${visibleMessage(user.id)} order by m.created_at desc,m.id desc limit 1) as last_read_at,
        p.user_id,
        p.display_name,
        p.profile_image_url,
        to_char(t.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_at,
        coalesce((select activity.summary from app_private.direct_thread_activity activity
          where activity.thread_id=t.id and exists (
            select 1 from public.direct_messages m where m.id=activity.message_id and ${visibleMessage(user.id)}
          ) and activity.created_at>(select coalesce(latest.unsent_at,latest.created_at) from public.direct_messages latest where latest.thread_id=t.id and ${visibleMessage(user.id, "latest")} order by latest.created_at desc,latest.id desc limit 1)
          order by activity.created_at desc,activity.id desc limit 1),(
          select case
            when m.unsent_at is not null and m.sender_id=${user.id}::uuid then 'You unsent a message'
            when m.unsent_at is not null then 'Message unsent'
            when to_jsonb(m)->>'story_id' is not null then 'Story · ' || m.body
            when m.media_id is not null and m.body='Attachment' then message_label.label
            else m.body
          end
          from public.direct_messages m
          left join public.media_objects media on media.id=m.media_id
          cross join lateral (
            select case
              when media.content_type='image/gif' then 'GIF'
              when media.content_type like 'image/%' then 'Picture'
              when media.content_type like 'video/%' then 'Video'
              when media.content_type like 'audio/%' then 'Voice note'
              when media.content_type='application/pdf' then 'PDF'
              else 'Document'
            end as label
          ) message_label
          where m.thread_id=t.id and ${visibleMessage(user.id)}
          order by m.created_at desc,m.id desc
          limit 1
        )) as last_message,
        (select count(*)::int from public.direct_messages m where m.thread_id=t.id and ${visibleMessage(user.id)} and m.sender_id<>${user.id}::uuid and m.read_at is null and m.unsent_at is null) as unread_count,
        coalesce((select json_agg(a.agent_type) from public.agent_profiles a where a.user_id=p.user_id and a.status='ACTIVE'),'[]'::json) as roles
      from public.direct_threads t
      join public.profiles p
        on p.user_id=case
          when t.initiator_id=${user.id}::uuid then t.recipient_id
          else t.initiator_id
        end
      where ${visibility}
        and (not exists (select 1 from app_private.direct_thread_hides h
            where h.user_id=${user.id}::uuid and h.thread_id=t.id and h.cleared_at is not null)
          or exists (select 1 from public.direct_messages m where m.thread_id=t.id and ${visibleMessage(user.id)}))
        and (
          ${cursor?.at ?? null}::timestamptz is null
          or (t.updated_at,t.id)<(${cursor?.at ?? null}::timestamptz,${cursor?.id ?? null}::uuid)
        )
        and (
          ${filter.data}='All'
          or (
            ${filter.data}='Unread'
            and exists(
              select 1 from public.direct_messages m
              where m.thread_id=t.id and ${visibleMessage(user.id)}
                and m.sender_id<>${user.id}::uuid
                and m.read_at is null
                and m.unsent_at is null
            )
          )
          or (
            ${filter.data}='Requests'
            and t.status='REQUESTED'
            and t.recipient_id=${user.id}::uuid
          )
          or (
            ${filter.data} in ('Tutor','Vendor','Rider')
            and exists(
              select 1 from public.agent_profiles a
              where a.user_id=p.user_id
                and a.status='ACTIVE'
                and a.agent_type::text=upper(${filter.data})
            )
          )
        )
      order by t.updated_at desc,t.id desc
      limit 51
    `),
    db.execute<{ count: number }>(sql`
      select count(*)::int as count
      from public.direct_messages m
      join public.direct_threads t on t.id=m.thread_id
      join public.profiles p
        on p.user_id=case
          when t.initiator_id=${user.id}::uuid then t.recipient_id
          else t.initiator_id
        end
      where ${visibility} and ${visibleMessage(user.id)}
        and m.sender_id<>${user.id}::uuid
        and m.read_at is null
        and m.unsent_at is null
    `),
  ]);

  const page = rows.rows.slice(0, 50);
  const last = page.at(-1) as { cursor_at?: string; id?: string } | undefined;
  return c.json({
    threads: page.map((row) => {
      const { cursor_at: _cursorAt, ...thread } = row as Record<string, unknown>;
      return thread;
    }),
    nextCursor:
      rows.rows.length > 50 && last?.cursor_at && last.id
        ? btoa(JSON.stringify({ at: last.cursor_at, id: last.id }))
        : null,
    unreadCount: Number(firstRow(total)?.count ?? 0),
  });
});

messageRoutes.post("/threads", async (c) => {
  const user = currentUser(c);
  const data = await input(c, z.object({ userId: z.string().uuid() }).strict());
  if (data.userId === user.id) {
    throw new AppError(400, "BAD_REQUEST", "Choose another student.");
  }
  await requireUnblocked(c.env, user.id, data.userId);
  const db = database(c.env);
  const target = firstRow(
    await db.execute(sql`
      select p.user_id
      from public.profiles p
      join public.users account
        on account.id=p.user_id
       and account.status::text='ACTIVE'
      where p.user_id=${data.userId}::uuid
        and p.deleted_at is null
    `),
  );
  if (!target) {
    throw new AppError(404, "NOT_FOUND", "This profile is unavailable.");
  }

  const thread = firstRow(
    await db.execute(sql`
      insert into public.direct_threads(
        institution_id,initiator_id,recipient_id,status
      )
      values(
        ${user.universityId}::uuid,
        ${user.id}::uuid,
        ${data.userId}::uuid,
        case
          when exists(
            select 1 from public.profile_follows
            where follower_id=${data.userId}::uuid
              and followed_id=${user.id}::uuid
          )
          then 'ACCEPTED'
          else 'REQUESTED'
        end
      )
      on conflict(
        (least(initiator_id,recipient_id)),
        (greatest(initiator_id,recipient_id))
      )
      do update set updated_at=public.direct_threads.updated_at
      returning id,status
    `),
  );
  return c.json({ thread }, 201);
});

// Roommate conversations moved to /v1/campus/padi-messages, away from general chat.
messageRoutes.post("/threads/padi", (c) =>
  c.json({ error: { code: "UPDATE_REQUIRED", message: "Update KampusOne to use Padi messages." } }, 409));

messageRoutes.get("/threads/:id", async (c) => {
  const user = currentUser(c);
  const thread = await threadFor(c.env, user.id, id(c.req.param("id")));
  const peer =
    thread.initiator_id === user.id
      ? thread.recipient_id
      : thread.initiator_id;
  const before = c.req.query("before") ? id(c.req.query("before")!) : null;

  const [messages, profile, pinnedMessage, contactPolicy] = await Promise.all([
    database(c.env).execute(sql`
      select
        m.id,m.sender_id,m.body,m.created_at,to_jsonb(m)->>'edited_at' as edited_at,m.read_at,to_jsonb(m)->>'delivered_at' as delivered_at,m.media_id,to_jsonb(m)->>'story_id' as story_id,
        ${missedCallId(thread)} as missed_call_id,
        ${thread.ballots && user.universityId && thread.institution_id === user.universityId ? directBallot(user.id) : sql`null::jsonb`} as ballot,
        reply.id as reply_to_message_id,m.forwarded_from_message_id,m.unsent_at,m.unsent_by,
        case when media.deleted_at is null then media.content_type end as media_type,
        case when media.deleted_at is null then media.original_name end as media_name,
        case when media.deleted_at is null then media.size_bytes end as size_bytes,
        reply.sender_id as reply_sender_id,
        reply.body as reply_body,
        reply.media_id as reply_media_id,
        reply.unsent_at as reply_unsent_at,
        case when reply_media.deleted_at is null then reply_media.content_type end as reply_media_type,
        case when reply_media.deleted_at is null then reply_media.original_name end as reply_media_name,
        exists(
          select 1
          from public.direct_message_pins pin
          where pin.thread_id=m.thread_id and pin.message_id=m.id
        ) as pinned,
        coalesce((
          select jsonb_agg(
            jsonb_build_object('reaction', grouped.reaction, 'count', grouped.count)
            order by grouped.reaction
          )
          from (
            select reaction,count(*)::int as count
            from public.direct_message_reactions reaction_row
            where reaction_row.message_id=m.id
            group by reaction
          ) grouped
        ),'[]'::jsonb) as reactions,
        (
          select reaction
          from public.direct_message_reactions mine
          where mine.message_id=m.id and mine.user_id=${user.id}::uuid
          limit 1
        ) as my_reaction
      from public.direct_messages m
      left join public.media_objects media on media.id=m.media_id
      left join public.direct_messages reply
        on reply.id=m.reply_to_message_id
       and reply.thread_id=m.thread_id and ${visibleMessage(user.id, "reply")}
      left join public.media_objects reply_media on reply_media.id=reply.media_id
      where m.thread_id=${thread.id}::uuid and ${visibleMessage(user.id)}
        and (
          ${before}::uuid is null
          or (m.created_at,m.id)<(
            select created_at,id
            from public.direct_messages
            where id=${before}::uuid and thread_id=${thread.id}::uuid
          )
        )
      order by m.created_at desc,m.id desc
      limit 51
    `),
    database(c.env).execute(sql`
      select user_id,display_name,profile_image_url,
        (select changed_at::text from app_private.direct_thread_hides
          where user_id=${user.id}::uuid and thread_id=${thread.id}::uuid) as history_version
      from public.profiles
      where user_id=${peer}::uuid and deleted_at is null
    `),
    database(c.env).execute(sql`
      select
        m.id,m.sender_id,m.body,m.media_id,m.unsent_at,
        case when media.deleted_at is null then media.content_type end as media_type,
        case when media.deleted_at is null then media.original_name end as media_name
      from public.direct_message_pins pin
      join public.direct_messages m on m.id=pin.message_id and m.thread_id=pin.thread_id
      left join public.media_objects media on media.id=m.media_id
      where pin.thread_id=${thread.id}::uuid and ${visibleMessage(user.id)}
        and m.unsent_at is null
      order by pin.created_at desc
      limit 1
    `),
    chatPolicy(c.env,thread),
  ]);

  const page = messages.rows.slice(0, 50).reverse();
  const { voice_history: _voiceHistory, ballots: _ballots, ...details } = thread;
  return c.json({
    thread: {...details,contactPolicy,ballots: thread.ballots && thread.institution_id === user.universityId && !!user.universityId},
    messages: page,
    pinnedMessage: firstRow(pinnedMessage) ?? null,
    nextCursor: messages.rows.length > 50 ? (page[0] as { id?: string })?.id ?? null : null,
    profile: firstRow(profile),
  });
});

messageRoutes.put("/threads/:id/accept", async (c) => {
  const user = currentUser(c);
  const thread = await threadFor(c.env, user.id, id(c.req.param("id")));
  const data = await input(c, z.object({ accept: z.boolean() }).strict());
  if (thread.recipient_id !== user.id) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Only the recipient can answer this request.",
    );
  }
  await database(c.env).execute(sql`
    update public.direct_threads
    set status=${data.accept ? "ACCEPTED" : "DECLINED"},updated_at=now()
    where id=${thread.id}::uuid and status='REQUESTED'
  `);
  return c.json({ status: data.accept ? "ACCEPTED" : "DECLINED" });
});

messageRoutes.put("/threads/:id/read", async (c) => {
  const user = currentUser(c);
  const thread = await threadFor(c.env, user.id, id(c.req.param("id")));
  const body = await c.req.text();
  const parsed = z.object({lastReadMessageId:z.string().uuid().optional()}).strict().safeParse(body ? (()=>{try{return JSON.parse(body);}catch{return null;}})() : {});
  if(!parsed.success)throw new AppError(400,'BAD_REQUEST','Choose a message you have viewed.');
  const lastSeen = parsed.data.lastReadMessageId;
  if(lastSeen)await messageFor(c.env,user.id,thread,lastSeen);
  await database(c.env).execute(sql`
    update public.direct_messages m
    set read_at=coalesce(read_at,now())
    where thread_id=${thread.id}::uuid
      and sender_id<>${user.id}::uuid and ${visibleMessage(user.id)}
      and read_at is null
      and unsent_at is null
      and (${lastSeen??null}::uuid is null or (created_at,id)<=(
        select created_at,id from public.direct_messages where id=${lastSeen??null}::uuid and thread_id=${thread.id}::uuid
      ))
  `);
  return c.json({ read: true, unreadCount:await unreadMessages(c.env,user.id) });
});

// The app acknowledges delivery separately from reading. It never marks a message read.
messageRoutes.put("/deliveries", async (c) => {
  const user = currentUser(c);
  const { messageIds } = await input(c, z.object({ messageIds: z.array(z.string().uuid()).min(1).max(50) }).strict());
  const delivered = await database(c.env).execute<{ sender_id: string; thread_id: string; university_id: string | null }>(sql`
    update public.direct_messages m set delivered_at=now()
    from public.direct_threads t, public.profiles sender
    where m.id in (${sql.join(Array.from(new Set(messageIds), (messageId) => sql`${messageId}::uuid`), sql`, `)})
      and m.thread_id=t.id and t.status<>'DECLINED'
      and ${user.id}::uuid in(t.initiator_id,t.recipient_id)
      and m.sender_id in(t.initiator_id,t.recipient_id) and m.sender_id<>${user.id}::uuid
      and sender.user_id=m.sender_id and sender.deleted_at is null
      and m.read_at is null and m.unsent_at is null and m.delivered_at is null
      and ${visibleMessage(user.id)} and ${unblockedAuthor(user.id, sql`m.sender_id`)}
    returning m.sender_id,m.thread_id,sender.university_id
  `);
  if (delivered.rows.length && c.env.LIVE_UPDATES_ENABLED === "true" && c.env.LIVE_USERS)
    try {
      c.executionCtx.waitUntil(Promise.allSettled(delivered.rows.map((row) =>
        publishUserReads(c.env, row.sender_id, row.university_id, { id: c.get("requestId") + ":" + row.thread_id, prefixes: ["/v1/messages/threads/" + row.thread_id] }))));
    } catch { /* The next refresh still shows the delivery state. */ }
  return c.json({ acknowledged: true });
});

messageRoutes.post("/threads/:id/messages", async (c) => {
  const user = currentUser(c);
  const thread = await threadFor(c.env, user.id, id(c.req.param("id")));
  const data = await input(c, messageInput);
  if (data.ballot && (!thread.ballots || !user.universityId || user.universityId !== thread.institution_id || thread.status !== "ACCEPTED"))
    throw new AppError(403, "FORBIDDEN", "Polls need an active campus conversation.");
  // A replayed identifier must describe the same poll, or the same plain message.
  const sameBallot = !thread.ballots ? sql`true` : data.ballot
    ? sql`exists(select 1 from app_private.direct_ballots where message_id=direct_messages.id
        and options=${JSON.stringify(data.ballot.options)}::jsonb and correct is not distinct from ${data.ballot.correct ?? null}::smallint)`
    : sql`not exists(select 1 from app_private.direct_ballots where message_id=direct_messages.id)`;
  if (thread.padi_waiting) throw new AppError(403, "FORBIDDEN", "Wait for a reply to your Padi introduction before messaging again.");
  const db = database(c.env);

  if (
    thread.status === "DECLINED" ||
    (thread.status === "REQUESTED" && thread.recipient_id === user.id)
  ) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Accept the request before replying.",
    );
  }

  if (data.mediaId && thread.status !== "ACCEPTED") {
    throw new AppError(403, "FORBIDDEN", "Pictures, videos, voice notes and documents are available after the request is accepted.");
  }

  // These checks are independent once membership and blocking are established.
  // Never wait for three serial network round trips to send one picture reply.
  const [mediaRow, replyRow, previous, rateKey] = await Promise.all([
    data.mediaId ? db.execute<{ id: string; content_type: string }>(sql`
      select id,content_type from public.media_objects
      where id=${data.mediaId}::uuid and owner_user_id=${user.id}::uuid
        and kind='message' and deleted_at is null
    `) : null,
    data.replyToMessageId ? db.execute(sql`
      select id from public.direct_messages m where id=${data.replyToMessageId}::uuid
        and ${visibleMessage(user.id)} and thread_id=${thread.id}::uuid and unsent_at is null
    `) : null,
    db.execute<{
      id: string;
      body: string;
      media_id: string | null;
      story_id: string | null;
      reply_to_message_id: string | null;
      same_ballot: boolean;
    }>(sql`
      select id,body,media_id,to_jsonb(direct_messages)->>'story_id' as story_id,reply_to_message_id, ${sameBallot} same_ballot
      from public.direct_messages
      where id=${data.id}::uuid
        and thread_id=${thread.id}::uuid
        and sender_id=${user.id}::uuid
    `),
    sha256(user.id),
    guardContactMessage(c.env,thread,user.id,data.id,[data.body,...(data.ballot?.options??[])].join("\n")),
  ]);
  const media = mediaRow && firstRow(mediaRow);
  if (data.mediaId && !media) throw new AppError(404, "NOT_FOUND", "Choose a file uploaded by this account.");
  if (replyRow && !firstRow(replyRow)) {
    throw new AppError(404, "NOT_FOUND", "The message you are replying to is no longer available.");
  }

  const body = data.body || messageMediaLabel(media?.content_type);
  const existing = firstRow(previous);
  if (existing) {
    if (
      !existing.same_ballot ||
      existing.body !== body ||
      (existing.story_id ?? null) !== (data.storyId ?? null) ||
      (existing.media_id ?? null) !== (data.mediaId ?? null) ||
      (existing.reply_to_message_id ?? null) !== (data.replyToMessageId ?? null)
    ) {
      throw new AppError(
        409,
        "CONFLICT",
        "This message identifier was already used.",
      );
    }
    const { same_ballot: _sameBallot, ...message } = existing;
    return c.json({ message });
  }

  if (thread.request_sent) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Wait for your message request to be accepted.",
    );
  }

  const recipient = thread.initiator_id === user.id ? thread.recipient_id : thread.initiator_id;
  if (data.storyId && (!user.universityId || thread.status !== "ACCEPTED" || thread.institution_id !== user.universityId)) {
    throw new AppError(403, "FORBIDDEN", "You can only reply to a story in an accepted chat at your university.");
  }
  // Recheck the addressed author, block status, and expiry in the actual insert.
  const storyGuard = data.storyId ? sql`and exists(
    select 1 ${visibleStories(user.id, user.universityId!)}
      and s.id=${data.storyId}::uuid and s.author_id=${recipient}::uuid
      and exists(select 1 from public.direct_threads chat where chat.id=${thread.id}::uuid
        and chat.status='ACCEPTED' and chat.institution_id=s.institution_id)
  )` : sql``;
  const notificationBody = data.body ? body.slice(0, 180) : media
    ? `Sent a ${messageMediaLabel(media.content_type).toLowerCase()}.` : 'Sent a message.';
  const result = firstRow(
    await db.execute<{
      allowed: boolean;
      id: string | null;
      sender_id: string;
      body: string;
      created_at: string;
    }>(sql`
      with budget as (
        select app_private.consume_request_rate_limit('DIRECT_MESSAGE',${rateKey},60,60,60) as allowed
      ), inserted as (
        insert into public.direct_messages(
          id,thread_id,sender_id,body,media_id,request_preview,reply_to_message_id${data.storyId ? sql`,story_id` : sql``}
        )
        select
          ${data.id}::uuid,
          ${thread.id}::uuid,
          ${user.id}::uuid,
          ${body},
          ${data.mediaId ?? null}::uuid,
          ${thread.status === "REQUESTED"},
          ${data.replyToMessageId ?? null}::uuid${data.storyId ? sql`,${data.storyId}::uuid` : sql``}
        from budget where allowed ${storyGuard}
        ${data.ballot ? sql`and exists(select 1 from public.direct_threads t where t.id=${thread.id}::uuid and
          t.institution_id=${user.universityId}::uuid and t.status='ACCEPTED' and ${user.id}::uuid in(t.initiator_id,t.recipient_id)
          and (t.suspended_until is null or t.suspended_until<=now()) and ${unblockedAuthor(user.id, sql`case when t.initiator_id=${user.id}::uuid then t.recipient_id else t.initiator_id end`)})` : sql``}
        on conflict do nothing
        returning *
      ),
      ${data.ballot ? sql`choices as (insert into app_private.direct_ballots(message_id,options,correct)
        select id,${JSON.stringify(data.ballot.options)}::jsonb,${data.ballot.correct ?? null}::smallint from inserted),` : sql``}
      touched as (
        update public.direct_threads
        set updated_at=now()
        where id=${thread.id}::uuid
          and exists(select 1 from inserted)
      ),
      notices as (
        insert into public.in_app_notifications(user_id,institution_id,actor_user_id,title,body,path,dedupe_key)
        select ${recipient}::uuid,recipient_profile.university_id,${user.id}::uuid,
          coalesce(sender_profile.display_name,sender_profile.username,'Someone')
            || ${thread.status === 'REQUESTED' ? ' sent you a message request' : ' sent you a message'},
          ${notificationBody},${'/conversation?id='+thread.id},'message:'||message.id::text
        from inserted message
        join public.profiles recipient_profile on recipient_profile.user_id=${recipient}::uuid and recipient_profile.deleted_at is null
        join public.profiles sender_profile on sender_profile.user_id=${user.id}::uuid and sender_profile.deleted_at is null
        on conflict do nothing returning user_id,title,body,dedupe_key
      ),
      queued as (
        insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)
        select user_id,'PUSH',title,body,dedupe_key from notices on conflict do nothing
      )
      select allowed,id,sender_id,body,created_at,to_jsonb(inserted)->>'story_id' as story_id from budget left join inserted on true
    `),
  );
  if (result?.allowed===false) {
    throw new AppError(429,"RATE_LIMITED","Please slow down before sending another message.");
  }
  if (!result?.id) {
    // A competing retry can commit this exact intent after the first lookup.
    // Confirm it rather than treating a successful send as a permanent conflict.
    const confirmed=firstRow(await db.execute(sql`
      select id,sender_id,body,created_at,to_jsonb(direct_messages)->>'story_id' as story_id from public.direct_messages
      where id=${data.id}::uuid and thread_id=${thread.id}::uuid and sender_id=${user.id}::uuid
        and ${sameBallot} and body=${body} and media_id is not distinct from ${data.mediaId??null}::uuid
        and reply_to_message_id is not distinct from ${data.replyToMessageId??null}::uuid
        and to_jsonb(direct_messages)->>'story_id' is not distinct from ${data.storyId??null}::text
    `));
    if(confirmed)return c.json({message:confirmed});
    if (data.storyId) throw new AppError(409, "CONFLICT", "This story is no longer available for replies.");
    throw new AppError(
      409,
      "CONFLICT",
      "This message was already sent, or your request is awaiting acceptance.",
    );
  }

  const {allowed: _allowed, ...message} = result;
  dispatchMessage(c, result.id);
  return c.json({ message }, 201);
});

messageRoutes.post("/threads/:id/messages/:messageId/vote", async (c) => {
  const user = currentUser(c);
  const thread = await threadFor(c.env, user.id, id(c.req.param("id"))), messageId = id(c.req.param("messageId"));
  const { choice } = await input(c, z.object({ choice: z.number().int().min(0).max(5) }).strict());
  if (!thread.ballots || thread.status !== "ACCEPTED" || !user.universityId || thread.institution_id !== user.universityId)
    throw new AppError(403, "FORBIDDEN", "Join an active campus conversation to vote.");
  const vote = firstRow(await database(c.env).execute<{ choice: number; correct: number | null }>(sql`
    insert into app_private.direct_votes(message_id,user_id,choice)
    select m.id,${user.id}::uuid,${choice} from public.direct_messages m
    join app_private.direct_ballots b on b.message_id=m.id
    join public.direct_threads t on m.thread_id=t.id
    where m.id=${messageId}::uuid and t.id=${thread.id}::uuid and m.unsent_at is null
      and t.status='ACCEPTED' and t.institution_id=${user.universityId}::uuid
      and ${user.id}::uuid in(t.initiator_id,t.recipient_id) and (t.suspended_until is null or t.suspended_until<=now())
      and ${visibleMessage(user.id)} and jsonb_array_length(b.options)>${choice}
      and ${unblockedAuthor(user.id, sql`case when t.initiator_id=${user.id}::uuid then t.recipient_id else t.initiator_id end`)}
    on conflict(message_id,user_id) do update set choice=excluded.choice
    where direct_votes.choice=excluded.choice or exists(
      select 1 from app_private.direct_ballots q where q.message_id=direct_votes.message_id and q.correct is null)
    returning choice,(select correct from app_private.direct_ballots where message_id=${messageId}::uuid) correct`));
  if (!vote) throw new AppError(409, "CONFLICT", "This choice is unavailable or your answer is already saved.");
  return c.json(vote);
});

// Editing must not bypass a block, a Padi introduction or the contact-sharing policy.
// created_at is immutable. The server's clock decides the deadline even on retries.
messageRoutes.patch("/threads/:id/messages/:messageId", async (c) => {
  const user = currentUser(c);
  const thread = await threadFor(c.env, user.id, id(c.req.param("id")));
  const messageId = id(c.req.param("messageId"));
  const data = await input(c, z.object({ body: z.string().trim().min(1).max(5000) }).strict());
  if (thread.status !== "ACCEPTED" || thread.padi_waiting || thread.institution_id !== user.universityId)
    throw new AppError(403, "FORBIDDEN", "You can't edit messages in this chat.");
  const existing = await messageFor(c.env, user.id, thread, messageId);
  if (existing.has_ballot) throw new AppError(403, "FORBIDDEN", "Polls and quizzes cannot be edited.");
  if (existing.media_id) throw new AppError(403, "FORBIDDEN", "Attachments cannot be edited.");
  if (existing.missed_call_id) throw new AppError(403, "FORBIDDEN", "Missed calls cannot be edited.");
  if (existing.sender_id !== user.id || existing.unsent_at)
    throw new AppError(403, "FORBIDDEN", "Only your own sent messages can be edited.");
  await guardContactMessage(c.env, thread, user.id, messageId, data.body);
  const result = firstRow(await database(c.env).execute(sql`
    update public.direct_messages m
    set body=${data.body}, edited_at=case when m.body=${data.body} then m.edited_at else now() end
    from public.direct_threads t
    where m.id=${messageId}::uuid and m.thread_id=t.id and t.id=${thread.id}::uuid
      and m.sender_id=${user.id}::uuid and t.institution_id=${user.universityId}::uuid
      and t.status='ACCEPTED' and (t.suspended_until is null or t.suspended_until<=now())
      and ${unblockedAuthor(user.id,sql`case when t.initiator_id=${user.id}::uuid then t.recipient_id else t.initiator_id end`)}
      and m.unsent_at is null and m.media_id is null and m.forwarded_from_message_id is null and ${visibleMessage(user.id)}
      ${thread.ballots ? sql`and not exists(select 1 from app_private.direct_ballots where message_id=m.id)` : sql``}
      and m.created_at>clock_timestamp() - interval '5 minutes'
    returning m.id,m.body,m.edited_at
  `));
  if (!result) throw new AppError(409, "CONFLICT", "Only messages sent in the last 5 minutes can be edited.");
  return c.json(result);
});

messageRoutes.get("/threads/:id/messages/:messageId/reactions", async (c) => {
  const user = currentUser(c);
  const thread = await threadFor(c.env, user.id, id(c.req.param("id")));
  const message = await messageFor(c.env, user.id, thread, id(c.req.param("messageId")));
  if (message.unsent_at || thread.institution_id !== user.universityId) throw new AppError(404, "NOT_FOUND", "Message unavailable.");
  const people = await database(c.env).execute(sql`
    select i.user_id,i.reaction emoji,p.display_name,p.profile_image_url avatar_url
    from public.direct_message_reactions i join public.profiles p on p.user_id=i.user_id
     and p.university_id=i.institution_id and p.deleted_at is null
    join public.direct_messages m on m.id=i.message_id and m.unsent_at is null
    join public.direct_threads t on t.id=m.thread_id and t.institution_id=i.institution_id
    where t.id=${thread.id}::uuid and m.id=${message.id}::uuid and i.institution_id=${user.universityId}::uuid
    and i.user_id in(t.initiator_id,t.recipient_id) and ${visibleMessage(user.id)}
    and ${unblockedAuthor(user.id,sql`i.user_id`)} order by i.user_id limit 2`);
  return c.json({ people: people.rows });
});

messageRoutes.put("/threads/:id/messages/:messageId/reaction", async (c) => {
  const user = currentUser(c);
  const thread = await threadFor(c.env, user.id, id(c.req.param("id")));
  const message = await messageFor(c.env, user.id, thread, id(c.req.param("messageId")));
  if (message.unsent_at) throw new AppError(409, "CONFLICT", "This message was unsent.");
  const data = await input(
    c,
    z.object({ reaction: directMessageReactionSchema.nullable() }).strict(),
  );
  const db = database(c.env);
  if (data.reaction === null) {
    await db.execute(sql`
      delete from public.direct_message_reactions
      where message_id=${message.id}::uuid and user_id=${user.id}::uuid
    `);
  } else {
    await db.execute(sql`
      insert into public.direct_message_reactions(
        message_id,user_id,institution_id,reaction
      )
      values(
        ${message.id}::uuid,
        ${user.id}::uuid,
        ${thread.institution_id ?? user.universityId}::uuid,
        ${data.reaction}
      )
      on conflict(message_id,user_id)
      do update set reaction=excluded.reaction,updated_at=now()
    `);
  }
  return c.json({ reaction: data.reaction });
});

messageRoutes.put("/threads/:id/messages/:messageId/pin", async (c) => {
  const user = currentUser(c);
  const thread = await threadFor(c.env, user.id, id(c.req.param("id")));
  const message = await messageFor(c.env, user.id, thread, id(c.req.param("messageId")));
  if (message.unsent_at) throw new AppError(409, "CONFLICT", "This message was unsent.");
  const data = await input(c, z.object({ pinned: z.boolean() }).strict());
  const db = database(c.env);
  if (data.pinned) {
    await db.execute(sql`
      insert into public.direct_message_pins(
        thread_id,message_id,pinned_by,institution_id
      )
      values(
        ${thread.id}::uuid,
        ${message.id}::uuid,
        ${user.id}::uuid,
        ${thread.institution_id ?? user.universityId}::uuid
      )
      on conflict(thread_id,message_id) do nothing
    `);
  } else {
    await db.execute(sql`
      delete from public.direct_message_pins
      where thread_id=${thread.id}::uuid and message_id=${message.id}::uuid
    `);
  }
  return c.json({ pinned: data.pinned });
});

messageRoutes.delete("/threads/:id/messages/:messageId", async (c) => {
  const user = currentUser(c);
  const thread = await threadFor(c.env, user.id, id(c.req.param("id")));
  const message = await messageFor(c.env, user.id, thread, id(c.req.param("messageId")));
  if (message.missed_call_id) throw new AppError(403, "FORBIDDEN", "Missed calls cannot be unsent.");
  if (message.sender_id !== user.id) {
    throw new AppError(403, "FORBIDDEN", "Only the sender can unsend this message.");
  }
  if (message.unsent_at) return c.json({ unsent: true });

  const result = firstRow(
    await database(c.env).execute(sql`
      with target as (
        update public.direct_messages
        set body='Message',media_id=null,unsent_at=now(),unsent_by=${user.id}::uuid
        where id=${message.id}::uuid
          and thread_id=${thread.id}::uuid
          and sender_id=${user.id}::uuid
          and unsent_at is null
        returning id
      ),
      ${thread.ballots ? sql`removed_ballot as (
        delete from app_private.direct_ballots b using target where b.message_id=target.id
      ),` : sql``}
      removed_reactions as (
        delete from public.direct_message_reactions reaction
        using target
        where reaction.message_id=target.id
        returning reaction.message_id
      ),
      removed_pins as (
        delete from public.direct_message_pins pin
        using target
        where pin.message_id=target.id and pin.thread_id=${thread.id}::uuid
        returning pin.message_id
      ),
      touched as (
        update public.direct_threads
        set updated_at=now()
        where id=${thread.id}::uuid and exists(select 1 from target)
        returning id
      )
      select id from target
    `),
  );
  if (!result) throw new AppError(409, "CONFLICT", "This message could not be unsent.");
  return c.json({ unsent: true });
});

messageRoutes.post("/threads/:id/messages/:messageId/report", async (c) => {
  const user = currentUser(c);
  const thread = await threadFor(c.env, user.id, id(c.req.param("id")));
  const message = await messageFor(c.env, user.id, thread, id(c.req.param("messageId")));
  if (message.sender_id === user.id) {
    throw new AppError(400, "BAD_REQUEST", "Choose a message from the other person to report.");
  }
  if (message.unsent_at) {
    throw new AppError(409, "CONFLICT", "This message was unsent.");
  }
  const data = await input(
    c,
    z.object({ reason: directMessageReportReasonSchema }).strict(),
  );
  await database(c.env).execute(sql`
    insert into public.direct_message_reports(
      message_id,reporter_id,institution_id,reason
    )
    values(
      ${message.id}::uuid,
      ${user.id}::uuid,
      ${thread.institution_id ?? user.universityId}::uuid,
      ${data.reason}
    )
    on conflict(message_id,reporter_id)
    do update set reason=excluded.reason,created_at=now()
  `);
  return c.json({ reported: true });
});

messageRoutes.post("/threads/:id/messages/:messageId/forward", async (c) => {
  const user = currentUser(c);
  const sourceThread = await threadFor(c.env, user.id, id(c.req.param("id")));
  const source = await messageFor(c.env, user.id, sourceThread, id(c.req.param("messageId")));
  if (source.unsent_at) throw new AppError(409, "CONFLICT", "This message was unsent.");
  if (source.has_ballot) throw new AppError(409, "CONFLICT", "Polls and quizzes stay in their original chat.");
  const data = await input(c, z.object({ targetThreadId: z.string().uuid() }).strict());
  const targetThread = await threadFor(c.env, user.id, data.targetThreadId);
  if (targetThread.padi_waiting) throw new AppError(403, "FORBIDDEN", "Wait for a reply to your Padi introduction before messaging again.");
  await guardContactMessage(c.env,targetThread,user.id,crypto.randomUUID(),source.body);
  if (targetThread.status !== "ACCEPTED") {
    throw new AppError(403, "FORBIDDEN", "Accept that conversation before forwarding a message.");
  }

  const db = database(c.env);
  const allowed = firstRow(
    await db.execute<{ allowed: boolean }>(sql`
      select app_private.consume_request_rate_limit(
        'DIRECT_MESSAGE',
        ${await sha256(user.id)},
        60,
        60,
        60
      ) as allowed
    `),
  );
  if (!allowed?.allowed) {
    throw new AppError(429, "RATE_LIMITED", "Please slow down before forwarding another message.");
  }

  const forwarded = firstRow(
    await db.execute<{ id: string }>(sql`
      with inserted as (
        insert into public.direct_messages(
          id,thread_id,sender_id,body,media_id,request_preview,forwarded_from_message_id
        )
        values(
          gen_random_uuid(),
          ${targetThread.id}::uuid,
          ${user.id}::uuid,
          ${source.body},
          ${source.media_id}::uuid,
          false,
          ${source.id}::uuid
        )
        returning id
      ),
      touched as (
        update public.direct_threads
        set updated_at=now()
        where id=${targetThread.id}::uuid and exists(select 1 from inserted)
        returning id
      )
      select id from inserted
    `),
  );
  if (!forwarded) throw new AppError(409, "CONFLICT", "The message could not be forwarded.");

  const recipient =
    targetThread.initiator_id === user.id
      ? targetThread.recipient_id
      : targetThread.initiator_id;
  await db.execute(sql`
    with notices as (insert into public.in_app_notifications(
      user_id,institution_id,actor_user_id,title,body,path,dedupe_key
    )
    select
      ${recipient}::uuid,
      recipient_profile.university_id,
      ${user.id}::uuid,
      coalesce(sender_profile.display_name,sender_profile.username,'Someone') || ' forwarded you a message',
      'Forwarded a message.',
      ${"/conversation?id=" + targetThread.id},
      ${"message:" + forwarded.id}
    from public.profiles recipient_profile
    join public.profiles sender_profile on sender_profile.user_id=${user.id}::uuid
    where recipient_profile.user_id=${recipient}::uuid
      and recipient_profile.deleted_at is null
      and sender_profile.deleted_at is null
    on conflict do nothing returning user_id,title,body,dedupe_key)
    insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)
    select user_id,'PUSH',title,body,dedupe_key from notices on conflict do nothing
  `);
  dispatchMessage(c, forwarded.id);

  return c.json({ messageId: forwarded.id }, 201);
});
