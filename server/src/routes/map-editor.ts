import { Hono, type Context } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { resolveAdminScope } from "../lib/admin-access";
import { recordAudit } from "../lib/audit";
import { syncCampus, syncInput, type SyncCampus } from "../lib/campus-sync";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { id, input } from "../lib/input";
import { randomToken, sha256 } from "../lib/security";
import { currentUser } from "../middleware/auth";
import { staffMember } from "../noah/agent";
import type { Bindings, Variables } from "../types";

type App = { Bindings: Bindings; Variables: Variables };
export const MAPKAP = "https://kampusone-maps.vercel.app";
/** Every listed university and its campuses. Public facts only. Mounted at /v1/map-registry. */
export const mapRegistryRoutes = new Hono<App>();
/** Mapkap calls these with a key from the dashboard. Mounted at /v1/map-editor. */
export const mapEditorRoutes = new Hono<App>();
/** Staff make and end those keys. Mounted at /v1/admin/map-editors. */
export const mapEditorAdminRoutes = new Hono<App>();

mapRegistryRoutes.get("/", async (c) => {
  const rows = await database(c.env).execute(sql`select u.id,u.name,u.slug,u.state,coalesce(jsonb_agg(jsonb_build_object('id',k.id,'name',k.name,'slug',k.slug,'lat',k.latitude,'lng',k.longitude,'places',k.places,'paths',k.paths) order by k.places desc,k.name) filter(where k.id is not null),'[]') campuses
    from public.universities u left join lateral (select i.id,i.name,i.slug,i.latitude::float8 latitude,i.longitude::float8 longitude,(select count(*)::int from public.campus_places p where p.campus_id=i.id and p.status='PUBLISHED') places,(select count(*)::int from public.campus_paths w where w.campus_id=i.id and not w.closed) paths
      from public.institution_campuses i where i.institution_id=u.id and i.status='PUBLISHED') k on true where u.deleted_at is null group by u.id order by u.name`);
  c.header("Cache-Control", "public, max-age=120");
  return c.json({ universities: rows.rows });
});

type Editor = { id: string; label: string; user_id: string; institution_ids: string[]; can_deploy: boolean; expires_at: string };
async function editor(c: Context<App>) {
  const key = /^Bearer (mk_[A-Za-z0-9_-]{30,80})$/.exec(c.req.header("Authorization") ?? "")?.[1];
  const found = key ? firstRow(await database(c.env).execute<Editor>(sql`update app_private.map_editors set last_used_at=now() where key_hash=${await sha256(key)} and revoked_at is null and expires_at>now() returning id,label,user_id,institution_ids,can_deploy,expires_at::text`)) : undefined;
  if (!found) throw new AppError(401, "UNAUTHENTICATED", "This Mapkap link has ended. Open Mapkap again from the dashboard.");
  // A key never outlives the access of the staff member who made it.
  const staff = await staffMember(c.env, found.user_id);
  if (!staff) throw new AppError(403, "FORBIDDEN", "The person who made this link no longer has staff access.");
  const may = async (school: string) => {
    if (found.institution_ids.length && !found.institution_ids.includes(school)) throw new AppError(403, "FORBIDDEN", "This link does not cover that school.");
    await resolveAdminScope(c.env, staff, school, "universities.manage");
  };
  return { ...found, may };
}
async function campusFor(c: Context<App>, may: (school: string) => Promise<void>) {
  const campus = firstRow(await database(c.env).execute<SyncCampus & { school: string }>(sql`select k.id,k.institution_id,k.name,k.status,k.map_revision,u.name school from public.institution_campuses k join public.universities u on u.id=k.institution_id where k.id=${id(c.req.param("id")!)}::uuid`));
  if (!campus) throw new AppError(404, "NOT_FOUND", "That campus is not in the app yet.");
  await may(campus.institution_id);
  return campus;
}
mapEditorRoutes.use("*", async (c, next) => { c.header("Cache-Control", "private, no-store"); await next(); });
mapEditorRoutes.get("/me", async (c) => { const me = await editor(c); return c.json({ label: me.label, canDeploy: me.can_deploy, schools: me.institution_ids, expiresAt: me.expires_at }); });
mapEditorRoutes.get("/campuses/:id", async (c) => {
  const me = await editor(c), campus = await campusFor(c, me.may);
  const last = firstRow(await database(c.env).execute(sql`select i.completed_at "at",i.request_key,i.diagnostics,p.display_name "by" from app_private.map_imports i left join public.profiles p on p.user_id=i.actor_user_id where i.campus_id=${campus.id}::uuid and i.source_provider='MAPKAP' and i.status='COMPLETE' order by i.completed_at desc limit 1`));
  return c.json({ campus: { id: campus.id, name: campus.name, school: campus.school, revision: campus.map_revision }, lastDeploy: last ?? null });
});
/** What the app shows now, so the team can bring it into Mapkap and carry on from there. */
mapEditorRoutes.get("/campuses/:id/places", async (c) => {
  const me = await editor(c), campus = await campusFor(c, me.may);
  const places = await database(c.env).execute(sql`select id,name,category,description,search_aliases aliases,latitude::float8 lat,longitude::float8 lng,case when source_provider='OSM' then source_feature_id end "osmRef",verified_at is not null checked
    from public.campus_places where campus_id=${campus.id}::uuid and university_id=${campus.institution_id}::uuid and status='PUBLISHED' and latitude is not null and longitude is not null order by name limit 3000`);
  return c.json({ places: places.rows });
});
mapEditorRoutes.post("/campuses/:id/deploy", async (c) => {
  const me = await editor(c), campus = await campusFor(c, me.may), request = await input(c, syncInput);
  if (request.publish && !me.can_deploy) throw new AppError(403, "FORBIDDEN", "Your link can save changes. Ask the person who sent it to deploy them.");
  const rate = firstRow(await database(c.env).execute<{ allowed: boolean }>(sql`select app_private.consume_request_rate_limit('MAP_DEPLOY',${me.id},120,3600,3600) allowed`));
  if (!rate?.allowed) throw new AppError(429, "RATE_LIMITED", "Wait a little before you deploy again.");
  return c.json(await syncCampus(c.env, campus, me.user_id, request, me.label));
});
mapEditorRoutes.post("/campuses", async (c) => {
  const me = await editor(c);
  if (!me.can_deploy) throw new AppError(403, "FORBIDDEN", "Your link can save changes. Ask the person who sent it to add a campus.");
  const campus = await input(c, z.object({ universityId: z.string().uuid(), name: z.string().trim().min(2).max(120), latitude: z.number().min(3.8).max(14.2), longitude: z.number().min(2.4).max(14.9) }).strict());
  await me.may(campus.universityId);
  const slug = campus.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "campus";
  const saved = firstRow(await database(c.env).execute<{ id: string; slug: string }>(sql`insert into public.institution_campuses(institution_id,name,slug,latitude,longitude,status) values(${campus.universityId}::uuid,${campus.name},${slug},${campus.latitude},${campus.longitude},'PUBLISHED') on conflict(institution_id,slug) do nothing returning id,slug`));
  if (!saved) throw new AppError(409, "CONFLICT", "This school already has a campus with that name.");
  await recordAudit(c.env, { actorUserId: me.user_id, universityId: campus.universityId, action: "campus.created", targetType: "campus", targetId: saved.id, metadata: { name: campus.name, through: "Mapkap" } });
  return c.json(saved, 201);
});

mapEditorAdminRoutes.get("/", async (c) => {
  const scope = await resolveAdminScope(c.env, currentUser(c), c.req.query("universityId"), "universities.view");
  const [editors, deploys] = await Promise.all([
    database(c.env).execute(sql`select e.id,e.label,e.can_deploy "canDeploy",e.created_at "createdAt",e.expires_at "expiresAt",e.last_used_at "lastUsedAt",p.display_name "madeBy",(select coalesce(jsonb_agg(u.name order by u.name),'[]') from public.universities u where u.id=any(e.institution_ids)) schools
      from app_private.map_editors e left join public.profiles p on p.user_id=e.user_id where e.revoked_at is null and e.expires_at>now() and (${scope}::uuid is null or ${scope}::uuid=any(e.institution_ids)) order by e.created_at desc limit 100`),
    database(c.env).execute(sql`select i.id,i.completed_at "at",i.diagnostics,k.name campus,u.name school,p.display_name "by" from app_private.map_imports i join public.institution_campuses k on k.id=i.campus_id join public.universities u on u.id=i.institution_id left join public.profiles p on p.user_id=i.actor_user_id
      where i.source_provider='MAPKAP' and i.status='COMPLETE' and (${scope}::uuid is null or i.institution_id=${scope}::uuid) order by i.completed_at desc limit 40`),
  ]);
  return c.json({ editors: editors.rows, deploys: deploys.rows, mapkap: MAPKAP });
});
mapEditorAdminRoutes.post("/", async (c) => {
  const user = currentUser(c), link = await input(c, z.object({ label: z.string().trim().min(2).max(80), canDeploy: z.boolean(), schoolIds: z.array(z.string().uuid()).max(100), days: z.number().int().min(1).max(365) }).strict());
  const scope = await resolveAdminScope(c.env, user, undefined, "universities.manage");
  if (!link.schoolIds.length && scope !== null) throw new AppError(403, "FORBIDDEN", "Choose the school this link is for.");
  for (const school of new Set(link.schoolIds)) await resolveAdminScope(c.env, user, school, "universities.manage");
  const key = "mk_" + randomToken(32);
  const saved = firstRow(await database(c.env).execute<{ id: string }>(sql`insert into app_private.map_editors(label,key_hash,user_id,institution_ids,can_deploy,expires_at) values(${link.label},${await sha256(key)},${user.id}::uuid,${sql.param([...new Set(link.schoolIds)])}::uuid[],${link.canDeploy},now()+make_interval(days=>${link.days})) returning id`));
  await recordAudit(c.env, { actorUserId: user.id, action: "map.editor.invited", targetType: "map_editor", targetId: saved!.id, metadata: { label: link.label, canDeploy: link.canDeploy, schools: link.schoolIds.length, days: link.days } });
  // The key is after the # sign, so it is never sent to a server or kept in a log.
  return c.json({ id: saved!.id, link: MAPKAP + "/connect#key=" + key }, 201);
});
mapEditorAdminRoutes.delete("/:id", async (c) => {
  const user = currentUser(c), target = id(c.req.param("id"));
  await resolveAdminScope(c.env, user, undefined, "universities.manage");
  const ended = firstRow(await database(c.env).execute(sql`update app_private.map_editors set revoked_at=now() where id=${target}::uuid and revoked_at is null and (user_id=${user.id}::uuid or ${user.operatorRoles.includes("PLATFORM_ADMIN")}) returning id`));
  if (!ended) throw new AppError(404, "NOT_FOUND", "That link has already ended.");
  await recordAudit(c.env, { actorUserId: user.id, action: "map.editor.ended", targetType: "map_editor", targetId: target });
  return c.json({ ended: true });
});
