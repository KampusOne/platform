import { noticeAddress,noticeTemplates,type NoticeLook } from "../lib/system-notices";
import { sql, type SQL } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import type { AuthenticatedUser, Bindings } from "../types";
import { resolveAdminScope } from "../lib/admin-access";
import { recordAudit } from "../lib/audit";
import { database, firstRow } from "../lib/database";
import { sendMail } from "../lib/email";
import { AppError } from "../lib/errors";
import { ourName } from "../lib/our-name";
import { inGroup, peopleGroup, type PeopleGroup } from "../lib/people-group";
import { saveSetting, settingRecord, type SettingKey } from "../lib/platform-settings";
import { newsletterSchools, publishNewsletter } from "../routes/newsletter";
import { contentKinds, decideContent, type ContentKind } from "./moderation";
import type { ActionCard } from "./slack";
import { dropFix, openFix, releaseFix } from "./code";
import { staffCall } from "./staff-call";
import { decideGroup } from "../lib/staff-groups";
import { adminOrigin, count } from "./words";

export type Preview = { lines: { label: string; value: string }[]; body?: string; warning?: string; people?: { id: string; name: string }[]; /** The saved email, so its card can show how it looks. */ campaign?: string };
export type Prepared = { [K in keyof typeof payloads]: { kind: K; title: string; preview: Preview; payload: z.infer<(typeof payloads)[K]> } }[keyof typeof payloads];

const uuid = z.string().uuid(), reason = z.string().trim().min(5).max(600), school = uuid.nullable();
/** What each prepared change may contain. It is checked when prepared and again when confirmed. */
export const payloads = {
  news_post: z.object({ items: z.array(z.object({ title: z.string().min(1).max(180), body: z.string().min(1).max(3000), campuses: z.array(uuid).max(400), /** One post that every school sees. */ everyone: z.literal(true).optional() }).strict().refine((item) => Boolean(item.everyone) !== item.campuses.length > 0, "Say who sees it.")).min(1).max(10) }).strict(),
  email: z.object({ campaignId: uuid, revision: z.number().int().positive(), schoolId: school }).strict(),
  notice: z.object({ template:z.enum(noticeTemplates).optional(), imageId:uuid.optional(), userIds: z.array(uuid).max(200), schoolId: school, /** They get it besides the chosen people. */ group: peopleGroup.optional(), title: z.string().trim().min(3).max(100), body: z.string().trim().min(3).max(600), path: z.string().regex(/^\/(?!\/)[a-z0-9\-/?=&_%.]*$/i).max(450) }).strict(),
  takedown: z.object({ items: z.array(z.object({ kind: z.enum(contentKinds), id: uuid }).strict()).min(1).max(25), reason, schoolId: school }).strict(),
  restore: z.object({ items: z.array(z.object({ kind: z.enum(contentKinds), id: uuid }).strict()).min(1).max(25), reason, schoolId: school }).strict(),
  staff_access: z.object({ userId: uuid, permissions: z.array(z.string().max(60)).max(50), universityIds: z.array(uuid).max(500), allUniversities: z.boolean(), status: z.enum(["ACTIVE", "SUSPENDED"]), reason: z.string().trim().min(10).max(1000) }).strict(),
  staff_account: z.object({ email: z.string().trim().toLowerCase().email().max(254), name: z.string().trim().min(2).max(120), permissions: z.array(z.string().max(60)).min(1).max(50), universityIds: z.array(uuid).max(500), allUniversities: z.boolean(), reason: z.string().trim().min(10).max(1000) }).strict(),
  code_fix: z.object({ title: z.string().trim().min(6).max(100), why: z.string().trim().min(10).max(3000), edits: z.array(z.object({ path: z.string().min(1).max(240), find: z.string().min(1).max(12_000), replace: z.string().max(16_000) }).strict()).min(1).max(12) }).strict(),
  group: z.object({ kind: z.enum(["GROUP", "CIRCLE", "CLASS"]), id: uuid, action: z.enum(["REMOVE", "RESTORE"]), reason, schoolId: school }).strict(),
  code_release: z.object({ number: z.number().int().positive(), drop: z.boolean() }).strict(),
  restrict: z.object({ userId: uuid, kind: z.enum(["SUSPENDED", "BANNED"]), endsAt: z.string().datetime().nullable(), reason: z.string().trim().min(3).max(1000), schoolId: school }).strict(),
  setting: z.object({ key: z.enum(["app_controls", "delivery_fee", "moderation", "kira"]), value: z.record(z.string(), z.unknown()), revision: z.number().int().min(0), reason }).strict(),
} as const;
const permissions: Record<keyof typeof payloads, string> = {
  news_post: "content.manage", email: "broadcasts.send", notice: "notifications.manage", takedown: "content.manage", restore: "content.manage", group: "content.manage", staff_access: "staff.manage", staff_account: "staff.manage", code_fix: "system.view", code_release: "system.view", restrict: "users.manage", setting: "system.view",
};

type Row = { id: string; kind: keyof typeof payloads; title: string; preview: Preview; payload: unknown; status: string; result: { message?: string } | null; error: string | null; created_at: string; decided_at: string | null; requested_by: string; expired: boolean; person?: string | null; decided_name?: string | null };
export const card = (row: Row): ActionCard & { createdAt: string; decidedAt: string | null; person: string | null; decidedBy: string | null } => ({
  id: row.id, kind: row.kind, title: row.title, preview: row.preview, status: row.status === "PENDING" && row.expired ? "EXPIRED" : row.status,
  result: row.status === "DONE" ? row.result?.message ?? "Done." : row.status === "FAILED" ? row.error ?? "This did not work." : row.status === "CANCELLED" ? row.result?.message ?? "Cancelled. Nothing was changed." : row.status === "RUNNING" ? "Working on it." : row.expired ? "This expired. Ask Noah to prepare it again." : null,
  createdAt: row.created_at, decidedAt: row.decided_at, person: row.person ?? null, decidedBy: row.decided_name ?? null,
});
const columns = sql`a.id,a.kind,a.title,a.preview,a.payload,a.status,a.result,a.error,a.created_at::text,a.decided_at::text,a.requested_by,a.expires_at<now() expired`;

export async function prepare(env: Bindings, staff: AuthenticatedUser, threadId: string | null, action: Prepared) {
  await resolveAdminScope(env, staff, "schoolId" in action.payload ? action.payload.schoolId ?? undefined : undefined, permissions[action.kind]);
  const payload = payloads[action.kind].parse(action.payload);
  const row = firstRow(await database(env).execute<Row>(sql`insert into app_private.noah_actions as a(thread_id,requested_by,kind,title,preview,payload) values(${threadId}::uuid,${staff.id}::uuid,${action.kind},${action.title.slice(0, 200)},${JSON.stringify(action.preview)}::jsonb,${JSON.stringify(payload)}::jsonb) returning ${columns}`));
  return card(row!);
}
/** The present state of some prepared changes, in the order they were asked for. */
export async function actionCards(env: Bindings, ids: string[]) {
  const rows = new Map((await database(env).execute<Row>(sql`select ${columns} from app_private.noah_actions a where a.id=any(${sql.param(ids)}::uuid[])`)).rows.map((row) => [row.id, card(row)]));
  return ids.flatMap((id) => rows.get(id) ?? []);
}
/** The changes that belong to one chat, however old it is. */
export const threadActions = async (env: Bindings, threadId: string) => (await database(env).execute<Row>(sql`select ${columns},p.display_name person,d.display_name decided_name from app_private.noah_actions a left join public.profiles p on p.user_id=a.requested_by left join public.profiles d on d.user_id=a.decided_by
  where a.thread_id=${threadId}::uuid order by a.created_at desc limit 200`)).rows.map(card);
export async function recentActions(env: Bindings, staff: AuthenticatedUser, limit = 40) {
  const all = await resolveAdminScope(env, staff, undefined, "audit.view").then((scope) => scope === null).catch(() => false);
  return (await database(env).execute<Row>(sql`select ${columns},p.display_name person,d.display_name decided_name from app_private.noah_actions a left join public.profiles p on p.user_id=a.requested_by left join public.profiles d on d.user_id=a.decided_by
    where ${all} or a.requested_by=${staff.id}::uuid order by a.created_at desc limit ${limit}`)).rows.map(card);
}

type NoticeReaders = { userIds: string[]; schoolId: string | null; group?: PeopleGroup | undefined };
/** The chosen people and the group together. With neither, everybody of the school or of the app. */
const readersOf = ({ userIds, group }: NoticeReaders, scope: string | null): SQL => sql`public.users u join public.profiles p on p.user_id=u.id and p.deleted_at is null
      where u.deleted_at is null and u.status::text='ACTIVE' and u.email_verified_at is not null and (${scope}::uuid is null or p.university_id=${scope}::uuid)
        and (${!userIds.length && !group}::boolean or u.id=any(${sql.param(userIds)}::uuid[])${group ? sql` or ${inGroup(group)}` : sql``})`;
/** A phone counts while somebody is signed in on it and has not turned notifications off. */
const onPhone = sql`exists(select 1 from app_private.push_devices d where d.user_id=u.id and d.active and exists(select 1 from public.refresh_tokens r where r.user_id=d.user_id and r.family_id=d.session_family_id and r.revoked_at is null and r.expires_at>now())) and coalesce(p.settings->>'notifications','true')='true'`;
/** "4 of them also get it on their phone." On 31 December he sent a notice to an account without a phone and wondered where it was. */
export const phoneWords = (total: number, phones: number) => phones === total ? (total === 1 ? "It also goes to the phone." : "It also goes to their phones.") : phones ? `${phones} of them also ${phones === 1 ? "gets" : "get"} it on the phone, the others see it in the app.` : total === 1 ? "No phone is signed in there, so it only shows inside the app." : "None of them has a phone signed in, so they see it inside the app.";
/** Who would get a notice now: how many, on how many phones, and the newest dozen by name. */
export async function noticeReaders(env: Bindings, staff: AuthenticatedUser, notice: NoticeReaders) {
  const scope = await resolveAdminScope(env, staff, notice.schoolId ?? undefined, "notifications.manage");
  return firstRow(await database(env).execute<{ total: number; phones: number; people: { id: string; name: string; username: string | null }[] }>(sql`with audience as (select u.id,coalesce(nullif(p.display_name,''),p.username) name,p.username,u.created_at joined,${onPhone} phone from ${readersOf(notice, scope)})
    select (select count(*)::int from audience) total,(select count(*)::int from audience where phone) phones,(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'username',x.username) order by x.joined desc,x.id),'[]') from (select * from audience order by joined desc,id limit 12) x) people`))!;
}
/** One inbox record per recipient, and an optional push pointing to that same record. */
export async function sendNotice(env: Bindings, staff: AuthenticatedUser, requestId: string, value: NoticeReaders & NoticeLook & { title: string; body: string; path: string; push?: boolean | undefined }) {
  // Also for a notice that was prepared before the name was put right.
  const notice = { ...value, title: ourName(value.title), body: ourName(value.body) };
  const scope = await resolveAdminScope(env, staff, notice.schoolId ?? undefined, "notifications.manage");
  if (notice.imageId) {
    const image = firstRow(await database(env).execute(sql`select id from public.media_objects m
      where id=${notice.imageId}::uuid and owner_user_id=${staff.id}::uuid
        and kind='post' and content_type in ('image/jpeg','image/png','image/webp')
        and deleted_at is null and to_jsonb(m)->>'hidden_at' is null`));
    if (!image) throw new AppError(400,"BAD_REQUEST","Select a public banner uploaded by your account.");
  }
  const sent = firstRow(await database(env).execute<{ people: number; phones: number }>(sql`
    with audience as (
      select u.id user_id,p.university_id,${onPhone} phone from ${readersOf(notice, scope)}
    ), notices as (
      insert into public.in_app_notifications(user_id,institution_id,title,body,path,dedupe_key) select user_id,university_id,${notice.title},${notice.body},${noticeAddress(notice.path,notice)}::text,'notice:'||${requestId}::text||':'||user_id from audience
      on conflict(dedupe_key) do nothing returning user_id,dedupe_key
    ), queued as (
      insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key) select user_id,'PUSH',${notice.title},left(${notice.body},240),dedupe_key from notices where ${notice.push!==false}::boolean on conflict(dedupe_key) do nothing returning 1
    ) select (select count(*)::int from notices) people,(select count(*)::int from notices n join audience a on a.user_id=n.user_id where a.phone) phones,(select count(*) from queued) queued`)) ?? { people: 0, phones: 0 };
  await recordAudit(env, { actorUserId: staff.id, universityId: scope, action: "notice.sent", targetType: "notice", targetId: requestId, metadata: { title: notice.title, people: sent.people, chosen: notice.userIds.length, ...(notice.group ? { group: notice.group.name } : {}) } });
  return notice.push===false?{...sent,phones:0}:sent;
}

const kindName = (kind: ContentKind, many: boolean) => ({ POST: ["post", "posts"], COMMENT: ["comment", "comments"], PRODUCT: ["product", "products"], STORE: ["store", "stores"], MATERIAL: ["study material", "study materials"], TUTORIAL: ["tutorial", "tutorials"], STORY: ["story", "stories"], EVENT: ["event", "events"], PRODUCT_REVIEW: ["review", "reviews"], PROFILE: ["profile text", "profile texts"] }[kind][many ? 1 : 0]!);
export { kindName };

async function run(env: Bindings, staff: AuthenticatedUser, id: string, kind: keyof typeof payloads, raw: unknown, shared?: Parameters<typeof decideContent>[7]): Promise<string> {
  if (kind === "news_post") {
    const { items } = payloads.news_post.parse(raw), scope = await resolveAdminScope(env, staff, undefined, "content.manage"), { publisher, schools } = await newsletterSchools(env, scope);
    const allowed = new Set(schools.map((entry) => entry.id));
    if (items.some((item) => item.campuses.some((campus) => !allowed.has(campus)))) throw new AppError(403, "FORBIDDEN", "The newsletter account cannot post to one of those schools.");
    const posted = await publishNewsletter(env, staff.id, publisher, scope, id, items.map((item) => ({ ...item, title: ourName(item.title), body: ourName(item.body) })));
    return "Posted. " + count(posted.length, "post") + " went out through the newsletter account.";
  }
  if (kind === "email") {
    const email = payloads.email.parse(raw);
    const result = await staffCall(env, staff, "POST", "/v1/admin/broadcasts/" + email.campaignId + "/send-now" + (email.schoolId ? "?universityId=" + email.schoolId : ""), { revision: email.revision, confirm: "SEND_CAMPAIGN" });
    return "Sending now to " + count(Number(result.recipientCount ?? 0), "person", "people") + ". Delivery shows in Email.";
  }
  if (kind === "notice") { const { people, phones } = await sendNotice(env, staff, id, payloads.notice.parse(raw)); return "Sent to " + count(people, "person", "people") + "." + (people ? " " + phoneWords(people, phones) : ""); }
  if (kind === "takedown" || kind === "restore") {
    const change = payloads[kind].parse(raw), scope = await resolveAdminScope(env, staff, change.schoolId ?? undefined, "content.manage");
    let done = 0;
    for (const item of change.items) if (await decideContent(env, staff.id, scope, item.kind, item.id, kind === "takedown" ? "REMOVE" : "RESTORE", change.reason, shared)) done++;
    if (!done) throw new AppError(409, "CONFLICT", "Nothing changed. The content was already dealt with or edited.");
    const noun = kindName(change.items[0]!.kind, done !== 1), mixed = new Set(change.items.map((item) => item.kind)).size > 1;
    return done + " " + (mixed ? (done === 1 ? "item" : "items") : noun) + (kind === "takedown" ? " taken down. " + (done === 1 ? "The person who posted it was" : "The people who posted them were") + " told why." : " put back.") + (done < change.items.length ? " " + (change.items.length - done) + " had already changed." : "");
  }
  if (kind === "group") {
    const change = payloads.group.parse(raw), scope = await resolveAdminScope(env, staff, change.schoolId ?? undefined, "content.manage"), done = await decideGroup(env, staff.id, scope, change.kind, change.id, change.action, change.reason);
    if (!done) throw new AppError(409, "CONFLICT", "Nothing changed. The group was already dealt with.");
    return change.action === "REMOVE" ? "“" + done.name + "” is down. The person who runs it was told why, and " + count(done.membersTold, "member") + " that it closed." : "“" + done.name + "” is open again.";
  }
  if (kind === "staff_access") {
    const { userId, ...access } = payloads.staff_access.parse(raw);
    await staffCall(env, staff, "PUT", "/v1/admin/staff/" + userId, access);
    return access.status === "ACTIVE" ? "Staff access is on." : "Staff access is off.";
  }
  if (kind === "staff_account") {
    const account = payloads.staff_account.parse(raw);
    // Nobody ever sees this password. The person sets their own through the reset code sent to their address.
    const password = [...crypto.getRandomValues(new Uint8Array(24))].map((byte) => byte.toString(36).padStart(2, "0")).join("") + "aA7!";
    await staffCall(env, staff, "POST", "/v1/admin/staff", { requestId: id, email: account.email, password, displayName: account.name, permissions: account.permissions, universityIds: account.universityIds, allUniversities: account.allUniversities, reason: account.reason });
    const told = await sendMail(env, { to: account.email, firstName: account.name.split(" ")[0]!, kind: "staff-access", link: adminOrigin(env) + "/admin", idempotencyKey: "staff-access-" + id }).then(() => true, () => false);
    return "The dashboard login for " + account.email + " is ready. " + (told ? "An email tells them how to set their own password." : "The email did not go out, so tell them to open " + adminOrigin(env) + "/admin and choose “Forgot your password?” with that address.");
  }
  if (kind === "code_fix") {
    if (!staff.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Only the owner can change the code.");
    const pull = await openFix(env, payloads.code_fix.parse(raw));
    return "Repair " + pull.number + " is open (" + pull.url + "). The project's checks are running on it now, which takes about ten minutes. Ask me to release repair " + pull.number + " when you are ready.";
  }
  if (kind === "code_release") {
    if (!staff.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Only the owner can release code.");
    const change = payloads.code_release.parse(raw);
    return change.drop ? dropFix(env, change.number) : releaseFix(env, change.number);
  }
  if (kind === "restrict") {
    const { userId, schoolId: _school, ...restriction } = payloads.restrict.parse(raw);
    await staffCall(env, staff, "POST", "/v1/manage/users/" + userId + "/restrictions", restriction);
    return restriction.kind === "BANNED" ? "The account is banned and the person was told why." : "The account is suspended and the person was told why.";
  }
  const change = payloads.setting.parse(raw);
  if (!staff.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Only a platform administrator can change this setting.");
  const current = await settingRecord(env, change.key as SettingKey);
  await saveSetting(env, staff.id, change.key as SettingKey, { ...(current.value as object), ...change.value }, change.revision, change.reason);
  return "Saved. It reaches every phone within a minute.";
}

/** One confirmation runs once, even when two people press the button together. */
export async function confirmAction(env: Bindings, staff: AuthenticatedUser, id: string, shared?: Parameters<typeof decideContent>[7]) {
  const db = database(env);
  const claimed = firstRow(await db.execute<Row>(sql`update app_private.noah_actions a set status='RUNNING',decided_by=${staff.id}::uuid,decided_at=now() where a.id=${id}::uuid and a.status='PENDING' and a.expires_at>now() returning ${columns}`));
  if (!claimed) {
    const existing = firstRow(await db.execute<Row>(sql`select ${columns} from app_private.noah_actions a where a.id=${id}::uuid`));
    if (!existing) throw new AppError(404, "NOT_FOUND", "Noah has no such change waiting.");
    return card(existing);
  }
  try {
    const message = await run(env, staff, id, claimed.kind, claimed.payload, shared);
    await recordAudit(env, { actorUserId: staff.id, action: "noah.action.confirmed", targetType: "noah_action", targetId: id, metadata: { kind: claimed.kind, title: claimed.title } });
    return card(firstRow(await db.execute<Row>(sql`update app_private.noah_actions a set status='DONE',result=${JSON.stringify({ message })}::jsonb where a.id=${id}::uuid returning ${columns}`))!);
  } catch (error) {
    const message = error instanceof AppError ? error.message : "This did not finish. Check the page it belongs to before you try again.";
    if (!(error instanceof AppError)) console.error(JSON.stringify({ level: "error", event: "noah.action_failed", kind: claimed.kind, name: error instanceof Error ? error.name : "unknown" }));
    // A permission problem leaves the change waiting for someone who may confirm it.
    const waiting = error instanceof AppError && error.status === 403;
    const row = firstRow(await db.execute<Row>(sql`update app_private.noah_actions a set status=${waiting ? "PENDING" : "FAILED"},error=${message.slice(0, 600)},decided_by=case when ${waiting} then null else a.decided_by end,decided_at=case when ${waiting} then null else a.decided_at end where a.id=${id}::uuid returning ${columns}`))!;
    if (waiting) throw error;
    return card(row);
  }
}
/** One of his notices, with its words and its readers. */
export async function noticeOf(env: Bindings, staff: AuthenticatedUser, id: string) {
  const row = firstRow(await database(env).execute<Row>(sql`select ${columns} from app_private.noah_actions a where a.id=${id}::uuid and a.kind='notice' and a.requested_by=${staff.id}::uuid`));
  return row ? { title: row.title, preview: row.preview, payload: payloads.notice.parse(row.payload) } : null;
}
/** How a notice ended: who has it, on how many phones it rang, and who has opened it. */
export const noticeState = async (env: Bindings, id: string) => firstRow(await database(env).execute<{ title: string; total: number; read: number; pushed: number; names: string[] }>(sql`with sent as (select n.title,n.read_at,coalesce(p.display_name,p.username,'someone')||coalesce(' (@'||p.username||')','') name,o.state from public.in_app_notifications n left join public.profiles p on p.user_id=n.user_id left join app_private.notification_outbox o on o.dedupe_key=n.dedupe_key and o.channel='PUSH' where n.dedupe_key like ${"notice:" + id + ":%"})
  select coalesce(max(title),'') title,count(*)::int total,count(read_at)::int read,(count(*) filter (where state='SENT'))::int pushed,coalesce((array_agg(name order by name))[1:4],'{}') names from sent`))!;
/** The same notice once more: the same words for the same people, on his order. */
export async function repeatNotice(env: Bindings, staff: AuthenticatedUser, threadId: string | null, id: string) {
  const old = await noticeOf(env, staff, id);
  return old ? confirmAction(env, staff, (await prepare(env, staff, threadId, { kind: "notice", ...old })).id) : null;
}
export async function cancelAction(env: Bindings, staff: AuthenticatedUser, id: string, note: string | null = null) {
  const row = firstRow(await database(env).execute<Row>(sql`with changed as (update app_private.noah_actions set status='CANCELLED',decided_by=${staff.id}::uuid,decided_at=now(),result=case when ${note}::text is null then result else jsonb_build_object('message',${note}::text) end where id=${id}::uuid and status='PENDING' returning *) select ${columns} from changed a
    union all select ${columns} from app_private.noah_actions a where a.id=${id}::uuid and not exists(select 1 from changed)`));
  if (!row) throw new AppError(404, "NOT_FOUND", "Noah has no such change waiting.");
  return card(row);
}
