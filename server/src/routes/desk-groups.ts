import { Hono, type Context } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { resolveAdminScope } from "../lib/admin-access";
import { database } from "../lib/database";
import { AppError } from "../lib/errors";
import { id, input } from "../lib/input";
import { openContent, readLink } from "../lib/open-link";
import { decideGroup, groupMembers, groupSorts, groupTotals, publicWords, staffGroups, type GroupSort } from "../lib/staff-groups";
import { currentUser } from "../middleware/auth";
import { decideContent } from "../noah/moderation";
import type { Bindings, Variables } from "../types";

type AppContext = Context<{ Bindings: Bindings; Variables: Variables }>;
/** Groups, and opening any link from the app. Mounted under /v1/admin, which checks the permission of each path. */
export const deskGroupRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const scopeOf = (c: AppContext, permission: string) => resolveAdminScope(c.env, currentUser(c), c.req.query("universityId"), permission);
const kindOf = (value: string) => { const kind = value.toUpperCase(); if (kind !== "GROUP" && kind !== "CIRCLE" && kind !== "CLASS") throw new AppError(404, "NOT_FOUND", "There is no such group."); return kind; };

deskGroupRoutes.get("/desk/groups", async (c) => {
  const scope = await scopeOf(c, "content.view"), sort = (c.req.query("sort") ?? "").toUpperCase(), state = (c.req.query("state") ?? "ALL").toUpperCase(), page = Math.min(500, Math.max(1, Number(c.req.query("page")) || 1));
  const [rows, totals] = await Promise.all([staffGroups(c.env, scope, { q: (c.req.query("q") ?? "").slice(0, 80), sort: sort === "STUDY" || (groupSorts as readonly string[]).includes(sort) ? (sort as GroupSort | "STUDY") : null, state: state === "OPEN" || state === "CLOSED" ? state : "ALL", page }), groupTotals(c.env, scope)]);
  return c.json({ groups: rows, total: rows[0]?.total ?? 0, page, size: 30, totals });
});
deskGroupRoutes.get("/desk/groups/:kind/:id", async (c) => {
  const scope = await scopeOf(c, "content.view"), kind = kindOf(c.req.param("kind")), target = id(c.req.param("id")), group = (await staffGroups(c.env, scope, { id: target, size: 1 }))[0];
  if (!group || group.kind !== kind) throw new AppError(404, "NOT_FOUND", "That group is not in your schools.");
  const [members, words, history, days] = await Promise.all([
    groupMembers(c.env, kind, target), publicWords(c.env, kind, target),
    database(c.env).execute(sql`select t.reason,t.created_at,t.restored_at,t.restore_reason,coalesce(a.display_name,'Staff') staff,coalesce(r.display_name,'Staff') restored_by from app_private.group_takedowns t left join public.profiles a on a.user_id=t.actor left join public.profiles r on r.user_id=t.restored_by where t.group_id=${target}::uuid order by t.created_at desc limit 20`),
    database(c.env).execute(sql`select to_char(d.day,'YYYY-MM-DD') as "day",(select count(*)::int from (select created_at from public.student_group_posts where ${kind}='GROUP' and group_id=${target}::uuid union all select created_at from public.student_group_comments where ${kind}='GROUP' and group_id=${target}::uuid union all select created_at from app_private.circle_messages where ${kind}='CIRCLE' and circle_id=${target}::uuid union all select created_at from public.community_announcements where ${kind}='CLASS' and community_id=${target}::uuid) m where (m.created_at at time zone 'Africa/Lagos')::date=d.day) value from generate_series((now() at time zone 'Africa/Lagos')::date-13,(now() at time zone 'Africa/Lagos')::date,'1 day') d(day) order by 1`),
  ]);
  return c.json({ group, members, words, readable: group.sort === "COMMUNITY" || (group.kind === "CIRCLE" && !group.private), history: history.rows, days: days.rows });
});
const reason = z.object({ reason: z.string().trim().min(5).max(600) }).strict();
deskGroupRoutes.post("/desk/groups/:kind/:id/takedown", async (c) => {
  const user = currentUser(c), scope = await scopeOf(c, "content.manage"), value = await input(c, reason), done = await decideGroup(c.env, user.id, scope, kindOf(c.req.param("kind")), id(c.req.param("id")), "REMOVE", value.reason);
  if (!done) throw new AppError(409, "CONFLICT", "That group is already down, or it is not in your schools.");
  return c.json({ group: done });
});
deskGroupRoutes.post("/desk/groups/:kind/:id/restore", async (c) => {
  const user = currentUser(c), scope = await scopeOf(c, "content.manage"), value = await input(c, reason), done = await decideGroup(c.env, user.id, scope, kindOf(c.req.param("kind")), id(c.req.param("id")), "RESTORE", value.reason);
  if (!done) throw new AppError(409, "CONFLICT", "That group is open already.");
  return c.json({ group: done });
});

/** What is behind a link from the app: a post, a product, a group or a person. */
deskGroupRoutes.get("/desk/open", async (c) => {
  const scope = await scopeOf(c, "content.view"), target = readLink((c.req.query("link") ?? "").slice(0, 400));
  if (!target) throw new AppError(400, "BAD_REQUEST", "That is not a Campus One link. In the app, press Share and copy the link.");
  if (target.type === "message") throw new AppError(403, "FORBIDDEN", "Private messages are not opened here. Ask the person to report the message.");
  if (target.type === "content") {
    const content = await openContent(c.env, scope, target.kind, target.id);
    if (!content) throw new AppError(404, "NOT_FOUND", "Nothing was found behind that link. It may be deleted, or it belongs to another school.");
    return c.json({ type: "content", content });
  }
  if (target.type === "group") {
    // A share link does not always say which kind of group it is, so the ID decides.
    const group = (await staffGroups(c.env, scope, { id: target.id, size: 1 }))[0];
    if (!group) throw new AppError(404, "NOT_FOUND", "That group was not found.");
    return c.json({ type: "group", group });
  }
  return c.json({ type: "person", id: target.id });
});
/** Takes down or puts back what a link points to, and tells the person why. */
deskGroupRoutes.post("/desk/open/decide", async (c) => {
  const user = currentUser(c), scope = await scopeOf(c, "content.manage"), value = await input(c, z.object({ link: z.string().trim().min(10).max(400), action: z.enum(["REMOVE", "RESTORE"]), reason: z.string().trim().min(5).max(600) }).strict()), target = readLink(value.link);
  if (!target || (target.type !== "content" && target.type !== "group")) throw new AppError(400, "BAD_REQUEST", "That link does not point to something that can be taken down.");
  const group = target.type === "group" ? (await staffGroups(c.env, scope, { id: target.id, size: 1 }))[0] : null;
  const done = target.type === "content" ? await decideContent(c.env, user.id, scope, target.kind, target.id, value.action, value.reason, c.executionCtx as Parameters<typeof decideContent>[7]) : group ? await decideGroup(c.env, user.id, scope, group.kind, group.id, value.action, value.reason) : null;
  if (!done) throw new AppError(409, "CONFLICT", value.action === "REMOVE" ? "It is already down." : "It is not down.");
  return c.json({ done });
});
