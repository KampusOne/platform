import {noticeDestination} from '../lib/system-notices';
import { sql, type SQL } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "../lib/database";
import { batch } from "../lib/database-batch";
import { groupTags, pendingGroupNotice } from "../lib/group-mentions";
import { fetchPushReceipts, needsOwnRequest, sendDevicePushes } from "../lib/push";
import { pushRetryDelaySeconds, retryablePushError } from "../lib/push-retry";
import { publishNotificationRead } from "./live-read-publishers";
import { notificationChannels, type NotificationCategory } from "./notification-preferences";
import { runtimeFor, runtimeRows, type RuntimeRow } from "./notification-runtime";

type Notice={
 id:string;
 path:string|null;
 institution_id:string|null;
 actor_user_id:string|null;
 actor_profile_image_url:string|null;
 actor_name:string|null;
 actor_username:string|null;
};

export function preferenceCategoryFor(dedupeKey:string,_notice?:Notice|null):NotificationCategory{
 if(dedupeKey.startsWith('commerce:'))return 'orders';
 if(dedupeKey.startsWith('managed-profile-post:'))return 'newsletter';
 if(dedupeKey.startsWith('voice-group:'))return 'messages';
 if(dedupeKey.startsWith('padi-message:'))return 'messages';
 if(dedupeKey.startsWith('message:'))return 'messages';
 if(dedupeKey.startsWith('feed-favourite:'))return 'likes';
 if(dedupeKey.startsWith('feed-like:'))return 'likes';
 if(dedupeKey.startsWith('feed-comment-like:'))return 'commentLikes';
 if(dedupeKey.startsWith('feed-comment:'))return 'comments';
 if(dedupeKey.startsWith('feed-reply:'))return 'replies';
 if(dedupeKey.startsWith('feed-repost:'))return 'reposts';
 if(dedupeKey.startsWith('feed-quote:'))return 'quotes';
 if(dedupeKey.startsWith('follow:'))return 'follows';
 if(dedupeKey.startsWith('profile-post:'))return 'profilePosts';
 if(dedupeKey.startsWith('community-')&&_notice?.path?.includes('&post='))return 'mentions';
 if(dedupeKey.startsWith('circle-tag:')||dedupeKey.startsWith('study-tag:'))return 'mentions';
 if(dedupeKey.startsWith('post-mention:'))return 'mentions';
 if(dedupeKey.startsWith('announcement-push:'))return 'announcements';
 if(dedupeKey.startsWith('community-urgent:'))return 'announcements';
 if(dedupeKey.startsWith('circle-info:'))return 'announcements';
 if(dedupeKey.startsWith('community-post:'))return 'announcements';
 if(dedupeKey.startsWith('class-reminder:'))return 'classReminders';
 return 'campusUpdates';
}


type Row = { id: string; user_id: string; subject: string; body: string; dedupe_key: string; created_at: string };
type Device = { build_version:string|null; row: string; id: string; token: string; native_token: string | null; platform: string; university_id: string; channels: unknown; preferences: unknown };
type Change = { id: string; state: "PENDING" | "FAILED"; code: string; wait: number };

const ageOf = (row: Row) => Date.now() - Date.parse(row.created_at);
const maxAge = (key: string) => (key.startsWith("class-reminder:") ? 30 : /^(?:community-urgent|announcement-push):/.test(key) ? 60 : 24 * 60) * 60_000;
const reference = (row: Row) => /^[^:]+:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?::|$)/i.exec(row.dedupe_key)?.[1] ?? null;
/** The claimed rows as a table, so one statement answers for all of them. */
const given = (rows: Row[]) => sql`jsonb_to_recordset(${JSON.stringify(rows.map((row) => ({ id: row.id, person: row.user_id, inbox: row.dedupe_key.replace("announcement-push:", "announcement:"), ref: reference(row) })))}::jsonb) g(id uuid,person uuid,inbox text,ref uuid)`;
const unrestricted = (person: SQL) => sql`not exists(select 1 from public.account_restrictions r where r.user_id in (${person}) and r.revoked_at is null and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()))`;
const unblocked = (one: SQL, two: SQL) => sql`not exists(select 1 from public.user_blocks b where (b.blocker_id=${one} and b.blocked_id=${two}) or (b.blocker_id=${two} and b.blocked_id=${one}))`;

/** What must still be true when a push leaves. A row that is not returned is dropped with its reason. */
const checks: { kind: string; code: string; still(rows: SQL): SQL }[] = [
  { kind: "padi-message:", code: "PADI_UNAVAILABLE", still: (rows) => sql`select g.id,null::text body from ${rows} join public.profiles p on p.user_id=g.person
      cross join lateral app_private.padi_access(p.user_id,p.university_id) t join app_private.padi_messages m on m.thread_id=t.id and m.sender_id=t.peer where m.id=g.ref and m.read_at is null` },
  // An unsent, read, hidden or blocked message is never pushed. An edited one goes out with its new words.
  { kind: "message:", code: "MESSAGE_NO_LONGER_PENDING", still: (rows) => sql`select g.id,case when to_jsonb(m)->>'edited_at' is not null then m.body end body
      from ${rows} join public.direct_messages m on m.id=g.ref join public.direct_threads t on t.id=m.thread_id join public.profiles sender on sender.user_id=m.sender_id and sender.deleted_at is null
      where g.person in (t.initiator_id,t.recipient_id) and t.status<>'DECLINED' and m.sender_id<>g.person and m.unsent_at is null and m.read_at is null
        and not exists(select from app_private.direct_message_hides h where h.user_id=g.person and h.message_id=m.id)
        and not exists(select from app_private.direct_thread_hides h where h.user_id=g.person and h.thread_id=m.thread_id and m.created_at<=h.cleared_at) and ${unblocked(sql`m.sender_id`, sql`g.person`)}` },
  { kind: "voice-group:", code: "CALL_EXPIRED", still: (rows) => sql`select g.id,null::text body from ${rows} join app_private.voice_rooms r on r.id=g.ref and r.ended_at is null and r.empty_until is null and r.kind='group'
      where exists(select from app_private.voice_source(g.person,r.institution_id,r.kind,r.thread_id))` },
  { kind: "post-mention:", code: "POST_OR_AUDIENCE_CHANGED", still: (rows) => sql`select g.id,null::text body from ${rows} join public.feed_posts post on post.id=g.ref
      join public.users author on author.id=post.author_user_id and author.status::text='ACTIVE' and author.deleted_at is null join public.profiles actor on actor.user_id=author.id and actor.deleted_at is null
      join public.profiles recipient on recipient.user_id=g.person and recipient.deleted_at is null
      where post.status in ('PUBLISHED','CORRECTED') and post.published_at<=now() and (post.audience->>'visibility'='PUBLIC' or recipient.university_id=post.university_id)
        and exists(select 1 from regexp_matches(post.body,'(^|[^[:alnum:]_@])@([a-zA-Z0-9_]{1,30})','g') as mention(parts) where lower((mention.parts)[2])=lower(recipient.username))
        and ${unrestricted(sql`author.id`)} and ${unblocked(sql`recipient.user_id`, sql`author.id`)}` },
  { kind: "managed-profile-post:", code: "PUBLISHER_OR_AUDIENCE_CHANGED", still: (rows) => sql`select g.id,null::text body from ${rows} join app_private.managed_publisher_posts pp on pp.post_id=g.ref
      join app_private.managed_publishers m on m.user_id=pp.user_id and m.active join public.feed_posts p on p.id=pp.post_id and p.author_user_id=m.user_id and p.status in ('PUBLISHED','CORRECTED') and p.published_at<=now() and p.published_at>=m.updated_at
      join public.users author on author.id=m.user_id and author.status::text='ACTIVE' and author.deleted_at is null join public.profiles recipient on recipient.user_id=g.person
      where ${unrestricted(sql`m.user_id,recipient.user_id`)} and (p.audience->>'visibility'='PUBLIC' or recipient.university_id=p.university_id)
        and (m.all_universities or recipient.university_id=m.institution_id or exists(select 1 from public.profile_post_notification_subscriptions s where s.subscriber_id=recipient.user_id and s.target_user_id=m.user_id))
        and ${unblocked(sql`recipient.user_id`, sql`m.user_id`)}` },
];
const groupKinds = /^(?:community-post|community-urgent|circle-info|circle-tag|study-tag):/;

const noticesOf = (rows: SQL) => sql`select g.id as row,n.* from ${rows} join lateral (select n.id,n.path,n.institution_id,n.actor_user_id,actor.profile_image_url as actor_profile_image_url,
    coalesce(actor.display_name,actor.username) as actor_name,actor.username as actor_username from public.in_app_notifications n left join public.profiles actor on actor.user_id=n.actor_user_id and actor.deleted_at is null
    where n.user_id=g.person and n.dedupe_key=g.inbox limit 1) n on true`;
const devicesOf = (rows: SQL) => sql`select g.id as row,d.id,d.token,d.native_token,d.platform,d.build_version,p.university_id,p.settings->'notificationChannels' as channels,p.settings->'notificationPreferences' as preferences
    from ${rows} left join lateral (select n.institution_id from public.in_app_notifications n where n.user_id=g.person and n.dedupe_key=g.inbox limit 1) n on true
    join public.profiles p on p.user_id=g.person and p.deleted_at is null and (n.institution_id is null or p.university_id=n.institution_id) and coalesce(p.settings->>'notifications','true')='true'
    join public.users u on u.id=g.person and u.status::text='ACTIVE' and u.deleted_at is null and ${unrestricted(sql`u.id`)}
    join lateral (select d.* from app_private.push_devices d where d.user_id=g.person and d.active and exists(select 1 from public.refresh_tokens r where r.user_id=d.user_id and r.family_id=d.session_family_id and r.revoked_at is null and r.expires_at>now())
      order by d.updated_at desc limit 5) d on true`;
/** Someone without a phone here is looked for less and less often, not every minute of the day. */
const waitForPhone = (row: Row) => ageOf(row) < 600_000 ? 120 : ageOf(row) < 7_200_000 ? 900 : 3600;

/**
 * Sends what is waiting. Every database step answers for all rows at once, so a
 * notice to a whole school costs the same few trips as one message.
 * Pass one dedupe key to send a new message now instead of waiting for the minute schedule.
 */
export async function deliverCommunityPush(env: Bindings, only?: string) {
  if (env.UNIFIED_SCHEMA_READY !== "true") return { sent: 0 };
  // The free Workers plan allows 50 outside calls in one run, and an Android phone needs a call of its own.
  const paid = env.WORKERS_PAID === "true", phones = paid ? 600 : 30;
  const claimed = (await database(env).execute<Row>(sql`with ready as (select id from app_private.notification_outbox where channel='PUSH' ${only ? sql`and dedupe_key=${only}` : sql``} and state in ('PENDING','PROCESSING') and next_attempt_at<=now() and attempts<8
      order by case when dedupe_key like 'community-urgent:%' or dedupe_key like 'announcement-push:%' then 0 when dedupe_key like 'message:%' then 1 else 2 end,next_attempt_at limit ${paid ? 400 : 60} for update skip locked)
    update app_private.notification_outbox o set state='PROCESSING',attempts=attempts+1,next_attempt_at=now()+interval '5 minutes' from ready where ready.id=o.id returning o.id,o.user_id,o.subject,o.body,o.dedupe_key,o.created_at::text`)).rows;
  // An answer that never came is never guessed at, and never sent twice.
  const forgotten = sql`update app_private.community_push_deliveries set status='UNKNOWN',error_code='SEND_ACKNOWLEDGEMENT_MISSING' where status='SENDING' and updated_at<now()-interval '10 minutes'`;
  if (!claimed.length) { if (!only) await database(env).execute(forgotten); return { sent: 0 }; }

  const changes: Change[] = [], drop = (row: Row, code: string) => { changes.push({ id: row.id, state: "FAILED", code, wait: 0 }); };
  const fresh = claimed.filter((row) => ageOf(row) <= maxAge(row.dedupe_key) || drop(row, "PUSH_EXPIRED"));
  const allowed = new Map<string, { row: Row; notice: Notice | null }>();
  let devices: Device[] = [], runtime: RuntimeRow[] = [];
  if (fresh.length) {
    const checked = checks.map((check) => ({ ...check, rows: fresh.filter((row) => row.dedupe_key.startsWith(check.kind)) })).filter((check) => check.rows.length);
    const groups = fresh.filter((row) => groupKinds.test(row.dedupe_key)), all = given(fresh);
    const [notices, phonesFound, rules, ...answers] = await batch<Record<string, unknown>[][]>(env, [noticesOf(all), devicesOf(all), runtimeRows,
      ...checked.map((check) => check.still(given(check.rows))), ...groups.map((row) => pendingGroupNotice(row.user_id, row.dedupe_key))]);
    devices = phonesFound as Device[]; runtime = rules as RuntimeRow[];
    const byRow = new Map((notices as (Notice & { row: string })[]).map(({ row, ...notice }) => [row, notice])), refused = new Set<string>();
    checked.forEach((check, index) => {
      const still = new Map((answers[index] as { id: string; body: string | null }[]).map((row) => [row.id, row.body]));
      for (const row of check.rows) if (!still.has(row.id)) { refused.add(row.id); drop(row, check.code); } else row.body = still.get(row.id)?.slice(0, 180) ?? row.body;
    });
    groups.forEach((row, index) => {
      const source = (answers[checked.length + index] as { body: string; username: string | null; path: string }[])[0];
      const tagged = source && (/^(?:study|circle)-tag:/.test(row.dedupe_key) || (row.dedupe_key.startsWith("community-") && source.path.includes("&post="))), tags = tagged ? groupTags(source.body) : null;
      if (!source || (tags && !tags.all && !tags.handles.includes(source.username?.toLowerCase() || ""))) { refused.add(row.id); drop(row, "GROUP_MEMBERSHIP_CHANGED"); }
    });
    for (const row of fresh) if (!refused.has(row.id)) allowed.set(row.id, { row, notice: byRow.get(row.id) ?? null });
  }

  const sends: { row: Row; notice: Notice | null; category: NotificationCategory; device: Device }[] = [];
  let room = phones;
  for (const { row, notice } of allowed.values()) {
    const category = preferenceCategoryFor(row.dedupe_key, notice), rules = runtimeFor(runtime, notice?.institution_id ?? null);
    const paused = !rules.push_enabled || (category === "newsletter" && !rules.newsletter_enabled) || (category === "announcements" && !rules.announcements_enabled) || (category === "campusUpdates" && !rules.campus_updates_enabled);
    const mine = devices.filter((device) => device.row === row.id), wanted = mine.filter((device) => notificationChannels(device.channels, device.preferences)[category].push_enabled);
    const own = wanted.filter((device) => needsOwnRequest(env, { expoToken: device.token, nativeToken: device.native_token, platform: device.platform })).length;
    if (paused) changes.push({ id: row.id, state: "PENDING", code: "RUNTIME_PAUSED", wait: 300 });
    else if (!wanted.length) changes.push(mine.length ? { id: row.id, state: "FAILED", code: "PREFERENCE_DISABLED", wait: 0 } : { id: row.id, state: "PENDING", code: "NO_ELIGIBLE_DEVICE", wait: waitForPhone(row) });
    else if (own > room && room < phones) changes.push({ id: row.id, state: "PENDING", code: "NEXT_RUN", wait: 0 });
    else { room -= own; sends.push(...wanted.map((device) => ({ row, notice, category, device }))); }
  }
  const settle = changes.length ? [sql`update app_private.notification_outbox o set state=x.state,last_error_code=x.code,attempts=case when x.state='PENDING' or x.code='PREFERENCE_DISABLED' then greatest(o.attempts-1,0) else o.attempts end,
      next_attempt_at=case when x.state='PENDING' then now()+make_interval(secs=>x.wait) else o.next_attempt_at end,completed_at=case when x.state='FAILED' then now() end
    from jsonb_to_recordset(${JSON.stringify(changes)}::jsonb) x(id uuid,state text,code text,wait integer) where o.id=x.id`] : [];
  if (!sends.length) { const last = [...settle, ...(only ? [] : [forgotten])]; if (last.length) await batch(env, last); return { sent: 0 }; }

  // Never blindly replay an external send with an uncertain acknowledgement: only a confirmed refusal is claimed again.
  const [begun] = await batch<[{ id: string; outbox_id: string; device_id: string; attempts: number }[], ...unknown[][]]>(env, [sql`insert into app_private.community_push_deliveries(outbox_id,device_id,user_id,institution_id,status)
      select x.outbox,x.device,x.person,x.school,'SENDING' from jsonb_to_recordset(${JSON.stringify(sends.map(({ row, device }) => ({ outbox: row.id, device: device.id, person: row.user_id, school: device.university_id })))}::jsonb) x(outbox uuid,device uuid,person uuid,school uuid)
      on conflict(outbox_id,device_id) do update set status='SENDING',attempts=community_push_deliveries.attempts+1,updated_at=now(),error_code=null
        where community_push_deliveries.status='FAILED' and community_push_deliveries.error_code in ('MessageRateExceeded','PUSH_HTTP_429') and community_push_deliveries.attempts<6 and community_push_deliveries.next_attempt_at<=now()
      returning id,outbox_id,device_id,attempts`, ...settle]);
  const started = new Map(begun.map((attempt) => [attempt.outbox_id + attempt.device_id, attempt]));
  const leaving = sends.flatMap((send) => { const attempt = started.get(send.row.id + send.device.id); return attempt ? [{ ...send, attempt }] : []; });
  const results = await sendDevicePushes(env, leaving.map(({ row, notice, category, device, attempt }) => ({
    device: { expoToken: device.token, nativeToken: device.native_token, platform: device.platform },
    message: {
      title: row.subject, createdAt: new Date(row.created_at).toISOString(), body: row.body, path: (notice?.id && row.dedupe_key.startsWith("notice:") ? noticeDestination(notice.id,notice.path,device.build_version) : notice?.path) ?? "/notifications", id: attempt.id, preferenceCategory: category,
      ...(notice?.id ? { notificationId: notice.id } : {}), ...(row.dedupe_key.startsWith("message:") ? { messageId: row.dedupe_key.split(":")[1]! } : {}),
      ...(notice?.actor_user_id && !row.dedupe_key.startsWith("padi-message:") ? { actorUserId: notice.actor_user_id, actorName: notice.actor_name ?? "KampusOne user", actorImageUrl: notice.actor_profile_image_url ?? "" } : {}),
    },
  })));
  const outcome = leaving.map(({ attempt, device }, index) => ({ id: attempt.id, device: device.id, status: results[index]!.status, ticket: results[index]!.ticketId ?? null, code: results[index]!.errorCode ?? null, wait: pushRetryDelaySeconds(attempt.attempts) }));
  const gone = outcome.filter((item) => item.code === "DeviceNotRegistered").map((item) => item.device);
  await batch(env, [
    ...(outcome.length ? [sql`update app_private.community_push_deliveries d set status=x.status,ticket_id=x.ticket,error_code=x.code,updated_at=now(),next_attempt_at=now()+make_interval(secs=>x.wait)
      from jsonb_to_recordset(${JSON.stringify(outcome)}::jsonb) x(id uuid,status text,ticket text,code text,wait integer) where d.id=x.id`] : []),
    ...(gone.length ? [sql`update app_private.push_devices set active=false where id=any(${sql.param(gone)}::uuid[])`] : []),
    sql`with result as (select outbox_id,bool_or(status in ('ACCEPTED','RECEIPT_OK')) accepted,bool_or(status='FAILED' and error_code in ('MessageRateExceeded','PUSH_HTTP_429') and attempts<6) retry,bool_or(status in ('UNKNOWN','SENDING')) uncertain,min(next_attempt_at) next_retry
        from app_private.community_push_deliveries where outbox_id=any(${sql.param([...new Set(sends.map(({ row }) => row.id))])}::uuid[]) group by outbox_id)
      update app_private.notification_outbox o set state=case when result.retry then 'PENDING' when result.accepted then 'SENT' else 'FAILED' end,
        last_error_code=case when result.retry then 'RETRYABLE_PROVIDER_REJECTION' when result.accepted then null when result.uncertain then 'DELIVERY_UNCONFIRMED' else 'PUSH_DELIVERY_FAILED' end,
        next_attempt_at=coalesce(result.next_retry,now()+interval '1 minute'),completed_at=case when result.retry then null else now() end from result where o.id=result.outbox_id`,
    ...(only ? [] : [forgotten]),
  ]);
  // Open screens hear about it at once. The rest see it on their next refresh.
  await Promise.all([...allowed.values()].slice(0, 6).map(({ row, notice }) => notice ? publishNotificationRead(env, row.user_id, "notice:" + notice.id, notice.institution_id)
    .catch(() => console.warn(JSON.stringify({ level: "warn", event: "live.notification_enqueue_publish_failed" }))) : undefined));
  return { sent: results.filter((result) => result.status === "ACCEPTED").length };
}

/** Asks Expo once for every receipt that is due. Android phones answer when the push is sent and have none. */
export async function checkCommunityPushReceipts(env: Bindings) {
  if (env.UNIFIED_SCHEMA_READY !== "true") return;
  const due = (await database(env).execute<{ id: string; ticket_id: string; device_id: string }>(sql`select id,ticket_id,device_id from app_private.community_push_deliveries where status='ACCEPTED' and ticket_id is not null
    and updated_at<now()-interval '15 minutes' and created_at>now()-interval '1 day' order by checked_at nulls first,created_at limit 300`)).rows;
  if (!due.length) return;
  const receipts = await fetchPushReceipts(env, due.map((row) => row.ticket_id));
  const found = due.map((row) => { const receipt = receipts.get(row.ticket_id) ?? { status: "PENDING" as const }; return { id: row.id, device: row.device_id, status: receipt.status === "PENDING" ? "ACCEPTED" : receipt.status, code: receipt.errorCode ?? null, failed: receipt.status === "FAILED", retry: retryablePushError(receipt.errorCode) }; });
  const gone = found.filter((item) => item.code === "DeviceNotRegistered").map((item) => item.device), failed = found.filter((item) => item.failed);
  await batch(env, [
    sql`update app_private.community_push_deliveries d set status=x.status,error_code=x.code,checked_at=now(),updated_at=now() from jsonb_to_recordset(${JSON.stringify(found)}::jsonb) x(id uuid,status text,code text) where d.id=x.id`,
    ...(gone.length ? [sql`update app_private.push_devices set active=false where id=any(${sql.param(gone)}::uuid[])`] : []),
    ...(failed.length ? [sql`update app_private.notification_outbox o set state=case when x.retry then 'PENDING' else 'FAILED' end,last_error_code=coalesce(x.code,'PUSH_RECEIPT_FAILED'),next_attempt_at=now(),completed_at=null
      from app_private.community_push_deliveries d join jsonb_to_recordset(${JSON.stringify(failed)}::jsonb) x(id uuid,code text,retry boolean) on d.id=x.id
      where o.id=d.outbox_id and not exists(select 1 from app_private.community_push_deliveries other where other.outbox_id=o.id and other.id<>d.id and other.status in ('ACCEPTED','RECEIPT_OK'))`] : []),
  ]);
}
