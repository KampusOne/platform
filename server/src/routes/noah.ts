import { noticeTemplates,opening,screenNames } from "../lib/system-notices";
import { Hono, type Context } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { resolveAdminScope } from "../lib/admin-access";
import { recordAudit } from "../lib/audit";
import { apiOrigin, reviewFiles } from "../lib/content-files";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { id, input } from "../lib/input";
import { insightPeriod, insights, waitingWork, type Waiting } from "../lib/insights";
import { saveSetting, settingRecord, settingSchemas, type SettingKey } from "../lib/platform-settings";
import { sha256 } from "../lib/security";
import { currentUser } from "../middleware/auth";
import { cancelAction, confirmAction, prepare, recentActions, sendNotice, threadActions } from "../noah/actions";
import { askNoah, openThread } from "../noah/agent";
import { REMINDER } from "../noah/reminders";
import { codeStatus, saveCodeAccess } from "../noah/code";
import { handOver, refreshCards } from "../noah/desk";
import { forgetLessonPause, lessonShape, listLessons, removeLesson, saveLesson, trainingFile } from "../noah/lessons";
import { kitList, kitNames, runKit } from "../noah/repairs";
import { storageReport } from "../noah/storage";
import { contentKinds, decideContent, reviewQueue, scanContent } from "../noah/moderation";
import { alertKinds, noahSettings, publicNoahSettings, removeSlack, saveChannel, saveModel, saveNoah, saveSlack } from "../noah/settings";
import { slack, slackManifest, slackProblem } from "../noah/slack";
import { channelId, checkSlack, chooseChannel, lastSlackEvent, postOrExplain, slackScopes } from "../noah/slack-check";
import { answerStray, mailSettings, saveMailSettings, strayMails } from "../lib/support-mail";
import { cancelFollowUp, waitingFollowUps } from "../noah/reminders";
import { addToList, openList } from "../noah/notes";
import { ownerChannel } from "../noah/support";
import type { AuthenticatedUser, Bindings, Variables } from "../types";

type AppContext = Context<{ Bindings: Bindings; Variables: Variables }>;
/** Mounted under /v1/admin, which signs the person in and checks the permission for each path. */
export const noahRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
/** Noah works for the owner alone. Other staff keep the alerts their own access includes. */
noahRoutes.use("/noah/*", async (c, next) => {
  if (!/\/noah\/alerts(\/read)?$/.test(c.req.path) && !currentUser(c).operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Noah answers only to the owner of KampusOne.");
  await next();
});
const owner = (user: AuthenticatedUser) => { if (!user.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Only a platform administrator can change this."); };
const sharedCache = (c: AppContext) => { try { return c.executionCtx as Parameters<typeof confirmAction>[3]; } catch { return undefined; } };
const may = (c: AppContext, permission: string, scope: string | null) => resolveAdminScope(c.env, currentUser(c), scope ?? undefined, permission).then((found) => found === scope).catch(() => false);

noahRoutes.get("/insights", async (c) => {
  const scope = await resolveAdminScope(c.env, currentUser(c), c.req.query("universityId"), "overview.view");
  // What came in, in total, is for the owner's eyes. Finance staff still work with single orders, payouts and refunds.
  const money = currentUser(c).operatorRoles.includes("PLATFORM_ADMIN"), activity = await may(c, "analytics.view", scope);
  return c.json(await insights(c.env, scope, insightPeriod(c.req.query("period")), { money, activity }));
});

/** The numbers beside the dashboard's menu. */
noahRoutes.get("/queues", async (c) => {
  const scope = await resolveAdminScope(c.env, currentUser(c), c.req.query("universityId"), "overview.view");
  return c.json({ queues: firstRow(await database(c.env).execute<Waiting>(waitingWork(scope))) ?? {} });
});

noahRoutes.post("/noah/chat", async (c) => {
  const user = currentUser(c), request = await input(c, z.object({ threadId: z.string().uuid().nullable().default(null), message: z.string().trim().min(1).max(4000) }).strict());
  const settings = await noahSettings(c.env), threadId = await openThread(c.env, user, { id: request.threadId });
  if (!settings.enabled) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Noah is switched off in Settings.");
  const taken = await handOver(c.env, { threadId, staffId: user.id, question: request.message, about: null });
  if (taken === "busy") throw new AppError(409, "CONFLICT", "Noah is still working on your last message in this chat.");
  if (taken) return c.json({ threadId, working: true }, 202);
  return c.json({ threadId, answer: await askNoah(c.env, settings, user, threadId, request.message) });
});
noahRoutes.get("/noah/threads", async (c) => {
  const rows = await database(c.env).execute(sql`select id,title,updated_at from app_private.noah_threads where owner=${currentUser(c).id}::uuid and channel='ADMIN' and exists(select 1 from app_private.noah_messages m where m.thread_id=noah_threads.id) order by updated_at desc limit 200`);
  const person = firstRow(await database(c.env).execute<{ name: string | null }>(sql`select coalesce(nullif(btrim(first_name),''),split_part(btrim(display_name),' ',1)) name from public.profiles where user_id=${currentUser(c).id}::uuid`));
  return c.json({ threads: rows.rows, name: person?.name || null });
});
noahRoutes.get("/noah/threads/:id", async (c) => {
  const threadId = await openThread(c.env, currentUser(c), { id: id(c.req.param("id")) });
  // While Noah works, the page asks every second. That small question does not read the whole chat again.
  const working = firstRow(await database(c.env).execute<{ working: { step: string; at: string } | null }>(sql`select case when (working->>'at')::timestamptz>now()-interval '12 minutes' then working end working from app_private.noah_threads where id=${threadId}::uuid`))?.working ?? null;
  if (working && c.req.query("wait") === "1") return c.json({ threadId, working, messages: null, actions: null });
  // An open chat asks now and then whether Noah said something by himself: a finished email, a reminder.
  const since = /^\d{1,18}$/.test(c.req.query("since") ?? "") ? c.req.query("since")! : null;
  if (since && !working && !firstRow(await database(c.env).execute(sql`select 1 from app_private.noah_messages where thread_id=${threadId}::uuid and id>${since}::bigint limit 1`))) return c.json({ threadId, working: null, messages: null, actions: null });
  const [messages, actions] = await Promise.all([
    database(c.env).execute(sql`select id::text,role,content,data,created_at from (select * from app_private.noah_messages where thread_id=${threadId}::uuid and not (role='user' and content like ${REMINDER + "%"}) order by id desc limit 100) m order by m.id`),
    threadActions(c.env, threadId),
  ]);
  return c.json({ threadId, working, messages: messages.rows, actions });
});
noahRoutes.delete("/noah/threads/:id", async (c) => {
  await database(c.env).execute(sql`delete from app_private.noah_threads where id=${id(c.req.param("id"))}::uuid and owner=${currentUser(c).id}::uuid and channel='ADMIN'`);
  return c.json({ deleted: true });
});
noahRoutes.get("/noah/actions", async (c) => c.json({ actions: await recentActions(c.env, currentUser(c)) }));
/** The same change may also stand in Slack with buttons. It loses them once it is decided here. */
const tidySlack = (c: AppContext, action: string) => { const work = noahSettings(c.env).then((settings) => refreshCards(c.env, settings, [action])).catch(() => undefined); try { c.executionCtx.waitUntil(work); } catch { /* Local tests have no execution context. */ } };
noahRoutes.post("/noah/actions/:id/confirm", async (c) => { const target = id(c.req.param("id")), action = await confirmAction(c.env, currentUser(c), target, sharedCache(c)); tidySlack(c, target); return c.json({ action }); });
noahRoutes.post("/noah/actions/:id/cancel", async (c) => { const target = id(c.req.param("id")), action = await cancelAction(c.env, currentUser(c), target); tidySlack(c, target); return c.json({ action }); });

/* Email to support: the address, its two keys, and mail from people without an account. */
noahRoutes.get("/noah/mail", async (c) => { const { address, secret, key, state } = await mailSettings(c.env); return c.json({ address, connected: Boolean(address && secret), hasKey: Boolean(key), state, webhook: apiOrigin(c) + "/v1/email/webhooks/inbound" }); });
noahRoutes.put("/noah/mail", async (c) => {
  const user = currentUser(c), value = await input(c, z.object({ address: z.string().trim().toLowerCase().email().max(254), secret: z.string().trim().regex(/^whsec_[A-Za-z0-9+/=]{20,200}$/).nullable().default(null), key: z.string().trim().regex(/^re_[A-Za-z0-9_]{10,200}$/).nullable().default(null) }).strict().nullable() as z.ZodType<{ address: string; secret: string | null; key: string | null } | null>, { address: "Receiving address", secret: "Signing secret, which starts with whsec_", key: "Mail key, which starts with re_" });
  owner(user);
  if (value && !value.secret && !(await mailSettings(c.env)).secret) throw new AppError(400, "BAD_REQUEST", "Paste the signing secret of the webhook too.");
  await saveMailSettings(c.env, user.id, value);
  await recordAudit(c.env, { actorUserId: user.id, action: value ? "noah.mail.connected" : "noah.mail.removed", targetType: "noah", targetId: "mail", requestId: c.get("requestId") });
  return c.json({ saved: true });
});
noahRoutes.get("/noah/mails", async (c) => c.json({ mails: await strayMails(c.env, true) }));
noahRoutes.post("/noah/mails/:id/answer", async (c) => { const value = await input(c, z.object({ message: z.string().trim().min(2).max(3900) }).strict()), mail = await answerStray(c.env, id(c.req.param("id")), value.message); await recordAudit(c.env, { actorUserId: currentUser(c).id, action: "support.mail_answered", targetType: "support_email", targetId: mail.id, requestId: c.get("requestId") }); return c.json({ sent: true }); });
noahRoutes.post("/noah/mails/:id/close", async (c) => { await database(c.env).execute(sql`update app_private.support_emails set state='IGNORED' where id=${id(c.req.param("id"))}::uuid and user_id is null`); return c.json({ closed: true }); });

/* His own list, which Noah keeps for him. */
noahRoutes.get("/noah/list", async (c) => c.json({ items: await openList(c.env, currentUser(c).id) }));
noahRoutes.post("/noah/list", async (c) => { const value = await input(c, z.object({ words: z.string().trim().min(2).max(500) }).strict()), made = await addToList(c.env, currentUser(c).id, value.words); return c.json({ ...made, items: await openList(c.env, currentUser(c).id) }, made.added ? 201 : 200); });
noahRoutes.post("/noah/list/:id", async (c) => {
  const value = await input(c, z.object({ state: z.enum(["DONE", "DROPPED"]) }).strict());
  await database(c.env).execute(sql`update app_private.noah_list set state=${value.state},finished_at=now() where id=${id(c.req.param("id"))}::uuid and owner=${currentUser(c).id}::uuid and state='OPEN'`);
  return c.json({ items: await openList(c.env, currentUser(c).id) });
});

/* What he promised to do later. */
noahRoutes.get("/noah/follow-ups", async (c) => c.json({ reminders: await waitingFollowUps(c.env, currentUser(c).id) }));
noahRoutes.delete("/noah/follow-ups/:id", async (c) => c.json({ cancelled: await cancelFollowUp(c.env, currentUser(c).id, id(c.req.param("id"))) }));

/* What Kira and Noah were taught. */
noahRoutes.get("/noah/lessons", async (c) => c.json({ lessons: await listLessons(c.env, (c.req.query("q") ?? "").slice(0, 120), z.enum(["KIRA", "NOAH"]).nullable().catch(null).parse(c.req.query("for") || null)) }));
noahRoutes.post("/noah/lessons", async (c) => { const lesson = await input(c, lessonShape), saved = await saveLesson(c.env, currentUser(c).id, lesson); forgetLessonPause(); await recordAudit(c.env, { actorUserId: currentUser(c).id, action: "ai.lesson.saved", targetType: "ai_lesson", targetId: saved, requestId: c.get("requestId"), metadata: { audience: lesson.audience, kind: lesson.kind } }); return c.json({ id: saved }, 201); });
noahRoutes.put("/noah/lessons/:id", async (c) => { const lesson = await input(c, lessonShape), saved = await saveLesson(c.env, currentUser(c).id, lesson, id(c.req.param("id"))); await recordAudit(c.env, { actorUserId: currentUser(c).id, action: "ai.lesson.saved", targetType: "ai_lesson", targetId: saved, requestId: c.get("requestId"), metadata: { audience: lesson.audience, kind: lesson.kind, active: lesson.active } }); return c.json({ id: saved }); });
noahRoutes.delete("/noah/lessons/:id", async (c) => { const target = id(c.req.param("id")), removed = await removeLesson(c.env, target); if (removed) await recordAudit(c.env, { actorUserId: currentUser(c).id, action: "ai.lesson.removed", targetType: "ai_lesson", targetId: target, requestId: c.get("requestId") }); return c.json({ removed }); });
noahRoutes.get("/noah/lessons-file", async (c) => { c.header("Content-Type", "application/x-ndjson; charset=utf-8"); c.header("Content-Disposition", 'attachment; filename="kampusone-training.jsonl"'); c.header("Cache-Control", "no-store"); return c.body(await trainingFile(c.env)); });
/* Space left, repairs and the way into the code. */
noahRoutes.get("/noah/storage", async (c) => c.json(await storageReport(c.env, c.req.query("fresh") === "1")));
noahRoutes.get("/noah/repairs", async (c) => c.json({ kits: kitList(), code: await codeStatus(c.env) }));
noahRoutes.post("/noah/repairs", async (c) => {
  const request = await input(c, z.object({ kit: z.enum(kitNames), detail: z.string().trim().max(80).nullable().default(null) }).strict() as z.ZodType<{ kit: (typeof kitNames)[number]; detail: string | null }>), result = await runKit(c.env, request.kit, request.detail);
  await recordAudit(c.env, { actorUserId: currentUser(c).id, action: "repair.run", targetType: "repair", targetId: request.kit, requestId: c.get("requestId"), metadata: { result: result.slice(0, 300) } });
  return c.json({ result });
});
noahRoutes.put("/noah/code", async (c) => {
  const change = await input(c, z.object({ repo: z.string().trim().regex(/^[A-Za-z0-9_.-]{1,60}\/[A-Za-z0-9_.-]{1,100}$/), token: z.string().trim().regex(/^(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{20,250}$/) }).strict(), { repo: "Repository, written as owner/name", token: "GitHub key" });
  await saveCodeAccess(c.env, currentUser(c).id, change);
  await recordAudit(c.env, { actorUserId: currentUser(c).id, action: "noah.code.connected", targetType: "noah", targetId: "code", requestId: c.get("requestId"), metadata: { repo: change.repo } });
  return c.json(await codeStatus(c.env));
});
noahRoutes.delete("/noah/code", async (c) => { await saveCodeAccess(c.env, currentUser(c).id, null); await recordAudit(c.env, { actorUserId: currentUser(c).id, action: "noah.code.removed", targetType: "noah", targetId: "code", requestId: c.get("requestId") }); return c.json(await codeStatus(c.env)); });

noahRoutes.get("/noah/alerts", async (c) => {
  const user = currentUser(c), scope = await resolveAdminScope(c.env, user, c.req.query("universityId"), "overview.view"), kind = z.enum(alertKinds).safeParse(c.req.query("kind"));
  const [money, people, moderation, help] = await Promise.all([may(c, "finance.view", scope), may(c, "users.view", scope), may(c, "content.manage", scope), may(c, "support.view", scope)]);
  const hidden = [...(user.operatorRoles.includes("PLATFORM_ADMIN") ? [] : ["STAFF", "SECURITY", "DIGEST"]), ...(money ? [] : ["PAYMENT", "SUBSCRIPTION", "PAYOUT", "DIGEST"]), ...(people ? [] : ["SIGNUP"]), ...(moderation?[]:["REPORT","CONTENT"]), ...(help?[]:["SUPPORT"]), ...(scope === null ? [] : ["SYSTEM", "DIGEST"])];
  const rows = firstRow(await database(c.env).execute<{ alerts: unknown[] | null; unread: number }>(sql`with visible as (select a.* from app_private.noah_alerts a where (${scope}::uuid is null or a.institution_id=${scope}::uuid) and not (a.kind=any(${sql.param(hidden)}::text[])) and (${people}::boolean or a.dedupe_key not like 'report-spike:profile:%')),
    mark as (select coalesce((select read_to from app_private.noah_alert_reads where user_id=${user.id}::uuid),0) read_to)
    select (select jsonb_agg(to_jsonb(x) order by x.id desc) from (select v.id,v.kind,v.title,v.body,v.path,v.created_at,u.name school,v.id>(select read_to from mark) fresh from visible v left join public.universities u on u.id=v.institution_id
      where ${kind.success ? kind.data : null}::text is null or v.kind=${kind.success ? kind.data : null} order by v.id desc limit 80) x) alerts,(select count(*)::int from visible where id>(select read_to from mark)) unread`));
  return c.json({ alerts: rows?.alerts ?? [], unread: rows?.unread ?? 0 });
});
noahRoutes.post("/noah/alerts/read", async (c) => {
  await database(c.env).execute(sql`insert into app_private.noah_alert_reads(user_id,read_to) select ${currentUser(c).id}::uuid,coalesce(max(id),0) from app_private.noah_alerts on conflict(user_id) do update set read_to=greatest(app_private.noah_alert_reads.read_to,excluded.read_to)`);
  return c.json({ read: true });
});

noahRoutes.get("/moderation", async (c) => {
  const scope = await resolveAdminScope(c.env, currentUser(c), c.req.query("universityId"), "content.manage");
  const state = z.enum(["OPEN", "KEPT", "REMOVED", "RESTORED", "ALL"]).catch("OPEN").parse(c.req.query("state")), kind = z.enum(contentKinds).nullable().catch(null).parse(c.req.query("kind") || null);
  const [items, totals, reports] = await Promise.all([
    reviewQueue(c.env, scope, state, kind, 100),
    database(c.env).execute<{ state: string; label: string; items: number }>(sql`select state,label,count(*)::int items from app_private.content_reviews where (${scope}::uuid is null or institution_id=${scope}::uuid) group by 1,2`),
    database(c.env).execute(sql`select r.post_id id,p.title,left(p.body,300) excerpt,count(*)::int reports,array_agg(distinct left(r.reason,200)) reasons,min(r.created_at) first_at,u.name school,coalesce(a.display_name,a.username) author from public.feed_reports r join public.feed_posts p on p.id=r.post_id left join public.universities u on u.id=p.university_id left join public.profiles a on a.user_id=p.author_user_id
      where r.status='OPEN' and p.status in ('PUBLISHED','CORRECTED') and (${scope}::uuid is null or p.university_id=${scope}::uuid) group by r.post_id,p.title,p.body,u.name,a.display_name,a.username order by 4 desc limit 40`),
  ]);
  const files = await reviewFiles(c.env, apiOrigin(c), [...items.map((item) => ({ kind: item.kind as string, id: item.content_id })), ...reports.rows.map((report) => ({ kind: "POST", id: String(report.id) }))]).catch(() => new Map<string, never>());
  return c.json({ items: items.map((item) => ({ ...item, files: files.get(item.content_id) ?? [] })), totals: totals.rows, reports: reports.rows.map((report) => ({ ...report, files: files.get(String(report.id)) ?? [] })) });
});
noahRoutes.post("/moderation/decide", async (c) => {
  const user = currentUser(c), scope = await resolveAdminScope(c.env, user, c.req.query("universityId"), "content.manage");
  const change = await input(c, z.object({ items: z.array(z.object({ kind: z.enum(contentKinds), id: z.string().uuid() }).strict()).min(1).max(30), action: z.enum(["REMOVE", "KEEP", "RESTORE"]), reason: z.string().trim().min(5).max(600) }).strict());
  const done = (await Promise.all(change.items.map((item) => decideContent(c.env, user.id, scope, item.kind, item.id, change.action, change.reason, sharedCache(c))))).filter(Boolean);
  if (!done.length) throw new AppError(409, "CONFLICT", "Someone already dealt with this, or it changed. Reload the list.");
  return c.json({ changed: done.length, skipped: change.items.length - done.length, items: done });
});
noahRoutes.post("/moderation/scan", async (c) => {
  const scope = await resolveAdminScope(c.env, currentUser(c), c.req.query("universityId"), "content.manage");
  const options = await input(c, z.object({ days: z.number().int().min(1).max(365), kinds: z.array(z.enum(contentKinds)).max(10).optional(), before: z.string().datetime({ offset: true, local: true }).or(z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d+)?[+-]\d\d(?::?\d\d)?$/)).optional() }).strict());
  return c.json(await scanContent(c.env, { scope, days: options.days, kinds: options.kinds, before: options.before }));
});

noahRoutes.post("/notices", async (c) => {
  const user=currentUser(c);
  const fields=z.object({
    requestId:z.string().uuid(),userIds:z.array(z.string().uuid()).max(200).optional(),
    schoolId:z.string().uuid().nullable().optional(),title:z.string().trim().min(3).max(100),body:z.string().trim().min(3).max(600),
    template:z.enum(noticeTemplates).optional(),opens:z.enum(screenNames).optional(),button:z.string().trim().min(1).max(32).optional(),
    imageId:z.string().uuid().optional(),push:z.boolean().optional(),
  }).strict().refine(data=>!data.button||!!data.opens,"Choose the screen that the button opens.");
  const notice=await input(c,fields);
  return c.json(await sendNotice(c.env,user,notice.requestId,{
    ...notice,userIds:notice.userIds??[],schoolId:notice.schoolId??null,
    path:notice.opens?opening(notice.opens,notice.button):"/notifications"
  }));
});

const settingKey = z.enum(Object.keys(settingSchemas) as [SettingKey, ...SettingKey[]]);
noahRoutes.get("/settings/:key", async (c) => {
  const key = settingKey.safeParse(c.req.param("key"));
  if (!key.success) throw new AppError(404, "NOT_FOUND", "There is no such setting.");
  const history = await database(c.env).execute(sql`select h.revision,h.value,h.reason,h.changed_at,p.display_name person from app_private.platform_setting_history h left join public.profiles p on p.user_id=h.changed_by where h.key=${key.data} order by h.revision desc limit 20`);
  return c.json({ ...(await settingRecord(c.env, key.data)), history: history.rows });
});
noahRoutes.put("/settings/:key", async (c) => {
  const user = currentUser(c), key = settingKey.safeParse(c.req.param("key"));
  owner(user);
  if (!key.success) throw new AppError(404, "NOT_FOUND", "There is no such setting.");
  const change = await input(c, z.object({ value: z.record(z.string(), z.unknown()), revision: z.number().int().min(0), reason: z.string().trim().min(5).max(600) }).strict());
  return c.json(await saveSetting(c.env, user.id, key.data, change.value, change.revision, change.reason));
});

noahRoutes.get("/noah/settings", async (c) => {
  owner(currentUser(c));
  const settings = await noahSettings(c.env);
  const linked = await database(c.env).execute(sql`select s.user_id,s.linked_at,p.display_name name from app_private.noah_slack_people s left join public.profiles p on p.user_id=s.user_id order by s.linked_at`);
  const publishers = await database(c.env).execute(sql`select m.user_id id,coalesce(p.display_name,p.username) name,m.all_universities everywhere from app_private.managed_publishers m join public.profiles p on p.user_id=m.user_id where m.active order by 2 limit 50`);
  const { manifest, url } = slackManifest(apiOrigin(c));
  return c.json({
    settings: publicNoahSettings(settings), people: linked.rows, me: linked.rows.some((row) => row.user_id === currentUser(c).id), install: url, manifest: JSON.stringify(manifest, null, 2), publishers: publishers.rows,
    lastEvent: settings.token ? await lastSlackEvent(c.env) : null, scopes: slackScopes,
  });
});
/** Asks Slack now. An error comes back as words the page shows, together with every channel that could still be read. */
noahRoutes.get("/noah/slack/channels", async (c) => {
  owner(currentUser(c));
  c.header("Cache-Control", "private, no-store");
  const check = await checkSlack(c.env, await noahSettings(c.env));
  return c.json({ channels: check.channels, problem: check.problem, missing: check.missing, appId: check.appId, checkedAt: new Date().toISOString() });
});
noahRoutes.put("/noah/settings", async (c) => {
  const user = currentUser(c);
  owner(user);
  const value = await input(c, z.object({ enabled: z.boolean(), alerts: z.array(z.enum(alertKinds)).max(alertKinds.length) }).strict());
  await saveNoah(c.env, user.id, value);
  await recordAudit(c.env, { actorUserId: user.id, action: "noah.settings.saved", targetType: "noah", metadata: value });
  return c.json({ saved: true });
});
noahRoutes.post("/noah/slack", async (c) => {
  const user = currentUser(c);
  owner(user);
  const keys = await input(c, z.object({ token: z.string().trim().regex(/^xoxb-[A-Za-z0-9-]{20,200}$/), signing: z.string().trim().regex(/^[0-9a-f]{32}$/i) }).strict(), { token: "Bot token starts with xoxb-", signing: "Signing secret has 32 letters and numbers" });
  const check = await slack(keys.token, "auth.test");
  if (!check.ok) throw new AppError(400, "BAD_REQUEST", slackProblem(check.error));
  await saveSlack(c.env, user.id, { ...keys, team: { id: String(check.team_id), name: String(check.team ?? "Slack") }, botUser: String(check.user_id) });
  await recordAudit(c.env, { actorUserId: user.id, action: "noah.slack.connected", targetType: "noah", metadata: { team: String(check.team ?? "") } });
  // A workspace that was connected before keeps its channel only when the new keys can still post there, which the next message shows.
  return c.json({ connected: true, team: check.team });
});
noahRoutes.delete("/noah/slack", async (c) => {
  const user = currentUser(c);
  owner(user);
  await removeSlack(c.env, user.id);
  await recordAudit(c.env, { actorUserId: user.id, action: "noah.slack.disconnected", targetType: "noah" });
  return c.json({ connected: false });
});
noahRoutes.put("/noah/slack/channel", async (c) => {
  const user = currentUser(c);
  owner(user);
  const wanted = await input(c, z.object({ id: z.string().trim().min(6).max(300), name: z.string().trim().max(80).optional() }).strict().nullable());
  if (!wanted) { await saveChannel(c.env, null); return c.json({ channel: null }); }
  const target = channelId(wanted.id);
  if (!target) throw new AppError(400, "BAD_REQUEST", "That is not a channel ID. It starts with C or G, like C0123ABCD. In Slack, open the channel name and copy the ID at the bottom, or copy the channel link.");
  const channel = await chooseChannel(c.env, await noahSettings(c.env), target, wanted.name);
  await recordAudit(c.env, { actorUserId: user.id, action: "noah.slack.channel", targetType: "noah", metadata: { channel: channel.id } });
  return c.json({ channel });
});
/** A real message to the chosen channel. The answer is what Slack said, never a guess. */
noahRoutes.post("/noah/slack/test", async (c) => {
  owner(currentUser(c));
  const settings = await noahSettings(c.env);
  if (!settings.token) throw new AppError(409, "CONFLICT", "Paste the Slack keys first.");
  // Without a channel the alerts go to the owner's own chat with Noah, so the test goes there too.
  const place = settings.channel?.id ?? (await ownerChannel(c.env, settings));
  if (!place) throw new AppError(409, "CONFLICT", "Link your Slack account first, or choose a channel.");
  const ts = await postOrExplain(c.env, settings.token, place, "Test from the KampusOne dashboard. If you can read this, alerts will arrive here.");
  return c.json({ sent: true, ts, channel: settings.channel, at: new Date().toISOString() });
});
/** The code is typed to Noah in Slack. It proves that this Slack account belongs to this staff member. */
noahRoutes.post("/noah/slack/code", async (c) => {
  const user = currentUser(c), code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, "0");
  await database(c.env).execute(sql`insert into app_private.noah_link_codes(user_id,code_hash,expires_at) values(${user.id}::uuid,${await sha256("noah:" + code)},now()+interval '15 minutes') on conflict(user_id) do update set code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0`);
  return c.json({ code, minutes: 15 });
});
noahRoutes.delete("/noah/slack/people/:id", async (c) => {
  const user = currentUser(c), target = id(c.req.param("id"));
  if (target !== user.id) owner(user);
  await database(c.env).execute(sql`delete from app_private.noah_slack_people where user_id=${target}::uuid`);
  return c.json({ unlinked: true });
});
noahRoutes.put("/noah/model", async (c) => {
  const user = currentUser(c);
  owner(user);
  const model = await input(c, z.object({ url: z.string().trim().url().max(300).refine((value) => value.startsWith("https://")), name: z.string().trim().min(2).max(120), key: z.string().trim().max(400).nullable().default(null) }).strict().nullable() as z.ZodType<{ url: string; name: string; key: string | null } | null>);
  await saveModel(c.env, user.id, model);
  await recordAudit(c.env, { actorUserId: user.id, action: "noah.model.saved", targetType: "noah", metadata: { private: Boolean(model), name: model?.name ?? null } });
  return c.json({ saved: true });
});
export { prepare };
