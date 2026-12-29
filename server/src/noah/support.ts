import { sql } from "drizzle-orm";
import type { AuthenticatedUser, Bindings } from "../types";
import { recordAudit } from "../lib/audit";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { answerByEmail } from "../lib/support-mail";
import type { NoahSettings } from "./settings";
import { postSlack, slack, type Block } from "./slack";
import { adminOrigin } from "./words";

const safe = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const quote = (value: string) => safe(value.trim()).split("\n").map((line) => ">" + line).join("\n");
const when = (at: string) => new Date(at).toLocaleString("en-GB", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });

type Fresh = {
  id: string; subject: string; category: string; opened: string; person: string; username: string | null; school: string | null; joined: string; plan: string; sells: string[] | null;
  earlier: number; channel: string | null; ts: string | null; words: { position: string | number; body: string; at: string }[]; orders: string[] | null; paid: string[] | null; restricted: string | null;
};
/** Requests with something from the student that Slack has not shown yet. */
const waiting = (env: Bindings, limit: number) => database(env).execute<Fresh>(sql`select r.id,r.subject,lower(r.category) category,r.created_at::text opened,coalesce(p.display_name,p.username,'A student') person,p.username,u.name school,a.created_at::date::text joined,
    coalesce((select b.tier from app_private.ai_subscriptions b where b.user_id=a.id and b.status='ACTIVE' and b.current_period_end>now()),'free') plan,
    (select array_agg(distinct lower(g.agent_type)) from public.agent_profiles g where g.user_id=a.id and g.status='ACTIVE') sells,
    (select count(*)::int from public.support_requests o where o.user_id=r.user_id and o.id<>r.id) earlier,t.slack_channel channel,t.slack_ts ts,
    (select jsonb_agg(jsonb_build_object('position',m.position,'body',left(m.body,1800),'at',m.created_at) order by m.position) from public.support_request_messages m where m.request_id=r.id and m.author_role='STUDENT' and m.position>coalesce(t.sent_to,0)) words,
    (select array_agg('₦'||to_char(o.total_kobo/100.0,'FM999,999,990')||', '||lower(replace(o.status::text,'_',' '))||', '||to_char(o.created_at at time zone 'Africa/Lagos','DD Mon') order by o.created_at desc) from (select * from public.orders where buyer_user_id=r.user_id order by created_at desc limit 3) o) orders,
    (select array_agg('₦'||to_char(s.gross_kobo/100.0,'FM999,999,990')||' for '||s.item||', '||to_char(s.paid_at at time zone 'Africa/Lagos','DD Mon') order by s.paid_at desc) from (select * from app_private.paid_sales where buyer_id=r.user_id order by paid_at desc limit 3) s) paid,
    (select x.kind from public.account_restrictions x where x.user_id=r.user_id and x.revoked_at is null and x.starts_at<=now() and (x.ends_at is null or x.ends_at>now()) limit 1) restricted
  from public.support_requests r join public.users a on a.id=r.user_id left join public.profiles p on p.user_id=r.user_id left join public.universities u on u.id=r.institution_id left join app_private.noah_support_threads t on t.request_id=r.id
  where r.status<>'RESOLVED' and r.awaiting='STAFF' and r.last_message_at>greatest(now()-interval '7 days',(select alerts_since from app_private.noah_settings))
    and exists(select 1 from public.support_request_messages m where m.request_id=r.id and m.author_role='STUDENT' and m.position>coalesce(t.sent_to,0)) order by r.last_message_at limit ${limit}`);

export function supportReport(item: Fresh, portal: string): Block[] {
  const facts = [
    item.school ?? "No school chosen yet", "here since " + new Date(item.joined + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }),
    item.plan === "free" ? "no paid plan" : "on Kira " + item.plan, ...(item.sells?.length ? ["sells as " + item.sells.join(" and ")] : []), ...(item.earlier ? [item.earlier + (item.earlier === 1 ? " earlier request" : " earlier requests")] : []), ...(item.restricted ? ["account " + item.restricted.toLowerCase()] : []),
  ];
  const money = [...(item.orders?.length ? ["Last orders: " + item.orders.join("; ")] : []), ...(item.paid?.length ? ["Last payments: " + item.paid.join("; ")] : [])];
  return [
    { type: "header", text: { type: "plain_text", text: (item.person + " needs help").slice(0, 150), emoji: false } },
    { type: "section", text: { type: "mrkdwn", text: "*" + safe(item.subject) + "*  (" + item.category + ")\n" + item.words.map((entry) => quote(entry.body)).join("\n>\n").slice(0, 2600) } },
    { type: "context", elements: [{ type: "mrkdwn", text: safe(facts.join(", ") + ".").slice(0, 900) }, ...(money.length ? [{ type: "mrkdwn", text: safe(money.join("\n")).slice(0, 1200) }] : [])] },
    { type: "section", text: { type: "mrkdwn", text: "Reply in this thread the way you would tell me: _tell him the rider is on the way and we are sorry for the wait_. I word it well and send it. Ask me anything about the account here too." } },
    { type: "actions", block_id: "support:" + item.id, elements: [
      { type: "button", action_id: "noah_open", url: portal + "/admin/support?request=" + item.id, text: { type: "plain_text", text: "Open", emoji: false } },
      { type: "button", action_id: "noah_support_solved", value: item.id, text: { type: "plain_text", text: "Mark as solved", emoji: false } },
    ] },
  ];
}

/** The owner's own account in Slack, once he linked it. */
export async function ownerInSlack(env: Bindings, settings: NoahSettings) {
  if (!settings.token || !settings.team) return null;
  return firstRow(await database(env).execute<{ slack_user_id: string }>(sql`select s.slack_user_id from app_private.noah_slack_people s join public.operator_roles o on o.user_id=s.user_id and o.role='PLATFORM_ADMIN' and (o.expires_at is null or o.expires_at>now()) where s.team_id=${settings.team.id} order by s.linked_at limit 1`))?.slack_user_id ?? null;
}
/** Where the owner's private chat with Noah is. The first connected owner gets the support reports. */
export async function ownerChannel(env: Bindings, settings: NoahSettings) {
  const linked = await ownerInSlack(env, settings);
  if (!linked) return null;
  const opened = await slack(settings.token!, "conversations.open", { users: linked }).catch(() => null);
  return (opened?.channel as { id?: string } | undefined)?.id ?? null;
}

/** Runs every minute. Each request has one Slack thread, and what the student adds lands in the same thread. */
export async function relaySupport(env: Bindings, settings: NoahSettings) {
  if (!settings.enabled || !settings.token || !settings.alerts.includes("SUPPORT")) return 0;
  const found = (await waiting(env, 4)).rows;
  if (!found.length) return 0;
  const home = (await ownerChannel(env, settings)) ?? settings.channel?.id ?? null;
  if (!home) return 0;
  let sent = 0;
  for (const item of found) {
    const last = Math.max(...item.words.map((entry) => Number(entry.position)));
    const posted = item.channel && item.ts
      ? await postSlack(settings.token, { channel: item.channel, thread: item.ts, text: item.person + ": " + item.words.at(-1)!.body.slice(0, 200), blocks: [{ type: "section", text: { type: "mrkdwn", text: "*" + safe(item.person) + "* answered:\n" + item.words.map((entry) => quote(entry.body)).join("\n>\n").slice(0, 2700) } }] })
      : await postSlack(settings.token, { channel: home, text: item.person + " needs help: " + item.subject, blocks: supportReport(item, adminOrigin(env)) });
    // A removed channel or message starts a new thread next time instead of losing the student.
    if (!posted.ok) { if (item.channel && /channel_not_found|thread_not_found|message_not_found|not_in_channel/.test(posted.error ?? "")) await database(env).execute(sql`delete from app_private.noah_support_threads where request_id=${item.id}::uuid`); continue; }
    await database(env).execute(sql`insert into app_private.noah_support_threads(request_id,slack_channel,slack_ts,sent_to) values(${item.id}::uuid,${home},${String(posted.ts)},${last})
      on conflict(request_id) do update set sent_to=greatest(app_private.noah_support_threads.sent_to,excluded.sent_to),updated_at=now()`);
    sent++;
  }
  return sent;
}

export type Talk = { id: string; person: string; person_id: string; subject: string; category: string; status: string; school: string | null; messages: { from: string; text: string; at: string }[] };
/** One conversation with the student, oldest first. */
export async function supportTalk(env: Bindings, requestId: string): Promise<Talk | null> {
  return firstRow(await database(env).execute<Talk>(sql`select r.id,coalesce(p.display_name,p.username,'A student') person,r.user_id person_id,r.subject,lower(r.category) category,r.status,u.name school,
      (select coalesce(jsonb_agg(jsonb_build_object('from',case m.author_role when 'STUDENT' then 'student' when 'STAFF' then 'us' else 'system' end,'text',left(m.body,1500),'at',m.created_at) order by m.position),'[]') from (select * from public.support_request_messages where request_id=r.id order by position desc limit 24) m) messages
    from public.support_requests r left join public.profiles p on p.user_id=r.user_id left join public.universities u on u.id=r.institution_id where r.id=${requestId}::uuid`)) ?? null;
}
export const talkText = (talk: Talk) => talk.messages.map((message) => (message.from === "student" ? talk.person : message.from === "us" ? "KampusOne" : "Note") + " (" + when(message.at) + "): " + message.text).join("\n");

export async function threadRequest(env: Bindings, channel: string, ts: string | null) {
  if (!ts) return null;
  return firstRow(await database(env).execute<{ request_id: string }>(sql`select request_id from app_private.noah_support_threads where slack_channel=${channel} and slack_ts=${ts}`))?.request_id ?? null;
}
export async function findRequest(env: Bindings, about: { id?: string | undefined; person?: string | undefined }) {
  if (about.id) return about.id;
  const like = "%" + (about.person ?? "").replace(/^@/, "").replace(/[\\%_]/g, "\\$&") + "%";
  const rows = (await database(env).execute<{ id: string; person: string; subject: string; open: boolean }>(sql`select r.id,coalesce(p.display_name,p.username,'A student') person,r.subject,r.status<>'RESOLVED' open from public.support_requests r left join public.profiles p on p.user_id=r.user_id
    where concat_ws(' ',p.display_name,p.username) ilike ${like} or r.subject ilike ${like} order by (r.status<>'RESOLVED') desc,r.last_message_at desc nulls last limit 6`)).rows;
  if (!rows.length) throw new AppError(404, "NOT_FOUND", "No support request matches “" + (about.person ?? "") + "”.");
  const open = rows.filter((row) => row.open), choice = open.length === 1 ? open : new Set(rows.map((row) => row.person)).size === 1 ? rows : open.length ? open : rows;
  if (choice.length > 1 && new Set(choice.map((row) => row.person)).size > 1) throw new AppError(400, "BAD_REQUEST", "Several requests match: " + choice.map((row) => row.person + " (" + row.subject + ")").join("; ") + ". Ask which one.");
  return choice[0]!.id;
}

/** Sends the owner's answer to the student. The student sees it in Help and support and gets a notification. */
export async function answerSupport(env: Bindings, staff: AuthenticatedUser, requestId: string, message: string, solved = false) {
  const result = firstRow(await database(env).execute<{ message_id: string; created: boolean; status: string }>(sql`select message_id,created,status from app_private.support_post_message(${requestId}::uuid,${staff.id}::uuid,'STAFF',${message},${crypto.randomUUID()}::uuid,${solved ? "RESOLVED" : null})`));
  if (!result?.created) throw new AppError(409, "CONFLICT", "The reply was not saved. Open the request and try again.");
  await recordAudit(env, { actorUserId: staff.id, action: "support.replied", targetType: "support_request", targetId: requestId, metadata: { messageId: result.message_id, status: result.status, through: "noah" } });
  await answerByEmail(env, requestId, message);
  return result.status;
}
export async function solveSupport(env: Bindings, staff: AuthenticatedUser, requestId: string) {
  const result = firstRow(await database(env).execute<{ changed: boolean }>(sql`select changed from app_private.support_set_status(${requestId}::uuid,'RESOLVED')`));
  if (result?.changed) await recordAudit(env, { actorUserId: staff.id, action: "support.status_changed", targetType: "support_request", targetId: requestId, metadata: { status: "RESOLVED", through: "noah" } });
  return result?.changed ?? false;
}

export type Decision = { what: string; kind: string; id: string; words: string; reason: string; at: string; state: string };
/** What was decided about this person lately, so an appeal is answered with the facts in hand. */
export const decisionsAbout = (env: Bindings, userId: string) => database(env).execute<Decision>(sql`select * from (
    select lower(replace(r.kind,'_',' ')) what,r.kind,r.content_id::text id,left(r.excerpt,300) words,coalesce(r.note,r.reason) reason,r.decided_at::text at,case r.state when 'REMOVED' then 'taken down' else 'put back' end state from app_private.content_reviews r where r.author_id=${userId}::uuid and r.state in ('REMOVED','RESTORED') and r.decided_at>now()-interval '90 days'
    union all select 'group','GROUP',t.group_id::text,t.name,t.reason,t.created_at::text,case when t.restored_at is null then 'taken down' else 'open again' end from app_private.group_takedowns t where t.owner_id=${userId}::uuid and t.created_at>now()-interval '90 days'
    union all select 'account',x.kind,x.user_id::text,'',x.reason,x.starts_at::text,case when x.revoked_at is not null then 'lifted' when x.ends_at<now() then 'ended' else 'in force' end from public.account_restrictions x where x.user_id=${userId}::uuid and x.starts_at>now()-interval '180 days') d order by at desc limit 8`).then((rows) => rows.rows);
