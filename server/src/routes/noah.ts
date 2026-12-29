import { Hono, type Context } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { resolveAdminScope } from "../lib/admin-access";
import { recordAudit } from "../lib/audit";
import { reviewFiles } from "../lib/content-files";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { id, input } from "../lib/input";
import { insightPeriod, insights, waitingWork, type Waiting } from "../lib/insights";
import { saveSetting, settingRecord, settingSchemas, type SettingKey } from "../lib/platform-settings";
import { sha256 } from "../lib/security";
import { currentUser } from "../middleware/auth";
import { cancelAction, confirmAction, prepare, recentActions, sendNotice } from "../noah/actions";
import { askNoah, openThread } from "../noah/agent";
import { contentKinds, decideContent, reviewQueue, scanContent } from "../noah/moderation";
import { alertKinds, noahSettings, publicNoahSettings, removeSlack, saveChannel, saveModel, saveNoah, saveSlack } from "../noah/settings";
import { slack, slackManifest, slackProblem } from "../noah/slack";
import type { AuthenticatedUser, Bindings, Variables } from "../types";

type AppContext = Context<{ Bindings: Bindings; Variables: Variables }>;
/** Mounted under /v1/admin, which signs the person in and checks the permission for each path. */
export const noahRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
/** Noah works for the owner alone. Other staff keep the alerts their own access includes. */
noahRoutes.use("/noah/*", async (c, next) => {
  if (!/\/noah\/alerts(\/read)?$/.test(c.req.path) && !currentUser(c).operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Noah answers only to the owner of Campus One.");
  await next();
});
const owner = (user: AuthenticatedUser) => { if (!user.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Only a platform administrator can change this."); };
const sharedCache = (c: AppContext) => { try { return c.executionCtx as Parameters<typeof confirmAction>[3]; } catch { return undefined; } };
const may = (c: AppContext, permission: string, scope: string | null) => resolveAdminScope(c.env, currentUser(c), scope ?? undefined, permission).then((found) => found === scope).catch(() => false);

noahRoutes.get("/insights", async (c) => {
  const scope = await resolveAdminScope(c.env, currentUser(c), c.req.query("universityId"), "overview.view");
  const [money, activity] = await Promise.all([may(c, "finance.view", scope), may(c, "analytics.view", scope)]);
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
  return c.json({ threadId, answer: await askNoah(c.env, settings, user, threadId, request.message) });
});
noahRoutes.get("/noah/threads", async (c) => {
  const rows = await database(c.env).execute(sql`select id,title,updated_at from app_private.noah_threads where owner=${currentUser(c).id}::uuid and channel='ADMIN' and exists(select 1 from app_private.noah_messages m where m.thread_id=noah_threads.id) order by updated_at desc limit 40`);
  return c.json({ threads: rows.rows });
});
noahRoutes.get("/noah/threads/:id", async (c) => {
  const threadId = await openThread(c.env, currentUser(c), { id: id(c.req.param("id")) });
  const [messages, actions] = await Promise.all([
    database(c.env).execute(sql`select id::text,role,content,data,created_at from (select * from app_private.noah_messages where thread_id=${threadId}::uuid order by id desc limit 100) m order by m.id`),
    recentActions(c.env, currentUser(c), 100),
  ]);
  return c.json({ threadId, messages: messages.rows, actions });
});
noahRoutes.delete("/noah/threads/:id", async (c) => {
  await database(c.env).execute(sql`delete from app_private.noah_threads where id=${id(c.req.param("id"))}::uuid and owner=${currentUser(c).id}::uuid and channel='ADMIN'`);
  return c.json({ deleted: true });
});
noahRoutes.get("/noah/actions", async (c) => c.json({ actions: await recentActions(c.env, currentUser(c)) }));
noahRoutes.post("/noah/actions/:id/confirm", async (c) => c.json({ action: await confirmAction(c.env, currentUser(c), id(c.req.param("id")), sharedCache(c)) }));
noahRoutes.post("/noah/actions/:id/cancel", async (c) => c.json({ action: await cancelAction(c.env, currentUser(c), id(c.req.param("id"))) }));

noahRoutes.get("/noah/alerts", async (c) => {
  const user = currentUser(c), scope = await resolveAdminScope(c.env, user, c.req.query("universityId"), "overview.view"), kind = z.enum(alertKinds).safeParse(c.req.query("kind"));
  const [money, people] = await Promise.all([may(c, "finance.view", scope), may(c, "users.view", scope)]);
  const hidden = [...(money ? [] : ["PAYMENT", "SUBSCRIPTION", "PAYOUT", "DIGEST"]), ...(people ? [] : ["SIGNUP"]), ...(scope === null ? [] : ["SYSTEM", "DIGEST"])];
  const rows = firstRow(await database(c.env).execute<{ alerts: unknown[] | null; unread: number }>(sql`with visible as (select a.* from app_private.noah_alerts a where (${scope}::uuid is null or a.institution_id=${scope}::uuid) and not (a.kind=any(${sql.param(hidden)}::text[]))),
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
  const user = currentUser(c), notice = await input(c, z.object({ requestId: z.string().uuid(), userIds: z.array(z.string().uuid()).max(200).default([]), schoolId: z.string().uuid().nullable().default(null), title: z.string().trim().min(3).max(100), body: z.string().trim().min(3).max(600) }).strict() as z.ZodType<{ requestId: string; userIds: string[]; schoolId: string | null; title: string; body: string }>);
  return c.json({ people: await sendNotice(c.env, user, notice.requestId, { ...notice, path: "/notifications" }) });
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

const apiOrigin = (c: AppContext) => c.env.PUBLIC_API_ORIGIN?.replace(/\/+$/, "") || new URL(c.req.url).origin;
noahRoutes.get("/noah/settings", async (c) => {
  owner(currentUser(c));
  const settings = await noahSettings(c.env);
  const linked = await database(c.env).execute(sql`select s.user_id,s.linked_at,p.display_name name from app_private.noah_slack_people s left join public.profiles p on p.user_id=s.user_id order by s.linked_at`);
  const publishers = await database(c.env).execute(sql`select m.user_id id,coalesce(p.display_name,p.username) name,m.all_universities everywhere from app_private.managed_publishers m join public.profiles p on p.user_id=m.user_id where m.active order by 2 limit 50`);
  const channels = settings.token ? await slack(settings.token, "conversations.list", { types: "public_channel", exclude_archived: true, limit: 200 }).catch(() => null) : null;
  return c.json({
    settings: publicNoahSettings(settings), people: linked.rows, me: linked.rows.some((row) => row.user_id === currentUser(c).id), install: slackManifest(apiOrigin(c)).url, publishers: publishers.rows,
    channels: channels?.ok ? ((channels.channels ?? []) as { id: string; name: string }[]).map(({ id: channel, name }) => ({ id: channel, name })) : [],
  });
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
  owner(currentUser(c));
  const channel = await input(c, z.object({ id: z.string().regex(/^[A-Z0-9]{6,20}$/), name: z.string().trim().min(1).max(80) }).strict().nullable()), settings = await noahSettings(c.env);
  if (channel) {
    if (!settings.token) throw new AppError(409, "CONFLICT", "Connect Slack first.");
    await slack(settings.token, "conversations.join", { channel: channel.id }).catch(() => null);
    const hello = await slack(settings.token, "chat.postMessage", { channel: channel.id, text: "Noah here. I will post KampusOne alerts in this channel. Mention me or send me a direct message when you need something." });
    if (!hello.ok) throw new AppError(400, "BAD_REQUEST", slackProblem(hello.error));
  }
  await saveChannel(c.env, channel);
  return c.json({ channel });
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
