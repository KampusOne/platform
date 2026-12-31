import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { resolveAdminScope } from "../lib/admin-access";
import { recordAudit } from "../lib/audit";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { id, input } from "../lib/input";
import { currentUser } from "../middleware/auth";
import { drawings, searchPhotos, type Picture } from "../noah/news-picture";
import { changeStory, listStories, makePicture, newsroomState, postStories, readersOf, readyStory, saveNewsroom, skipStories, startNews, type NewsSettings, type StoryRow } from "../noah/newsroom";
import { groupOf, kindNames, kinds, states, zones, type Group, type Kind, type Zone } from "../noah/places";
import type { Bindings, Variables } from "../types";

/** Mounted under /v1/admin/newsletter, which checks content.manage. One story can reach every school, so a limit to one school is not enough here. */
export const newsroomRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
newsroomRoutes.use("*", async (c, next) => {
  if ((await resolveAdminScope(c.env, currentUser(c), undefined, "content.manage")) !== null) throw new AppError(403, "FORBIDDEN", "The newsroom is for staff who look after every school.");
  await next();
});
const uuid = z.string().uuid(), ids = z.object({ ids: z.array(uuid).min(1).max(40) }).strict();
const allSchools = async (env: Bindings) => (await database(env).execute<{ id: string; name: string }>(sql`select id,name from public.universities where deleted_at is null order by name`)).rows;
/** "SOUTH_WEST", "Edo" or "FEDERAL": the schools behind one entry of the chooser. */
const groupBy = (schools: { id: string; name: string }[], key: string): Group | null => key in zones ? groupOf(schools, { zones: [key as Zone] }) : states.includes(key) ? groupOf(schools, { states: [key] }) : (kinds as readonly string[]).includes(key) ? groupOf(schools, { kinds: [key as Kind] }) : null;
const shown = (story: StoryRow, names: Map<string, { id: string; name: string }>) => ({ id: story.id, url: story.source_url, source: story.source, sourceTitle: story.source_title, happened: story.happened_at, headline: story.headline, body: story.body, topic: story.topic, reach: story.reach, schools: story.schools, readers: readersOf(story, names), why: story.why, weight: story.weight, picture: story.picture, image: story.image_url, trend: story.trend, state: story.state, posts: story.post_ids.length, firstPost: story.post_ids[0] ?? null, found: story.found_at, decided: story.decided_at });

newsroomRoutes.get("/", async (c) => {
  const wanted = z.enum(["READY", "POSTED", "SKIPPED"]).catch("READY").parse(c.req.query("state"));
  const [room, stories, schools, counts] = await Promise.all([newsroomState(c.env), listStories(c.env, wanted), allSchools(c.env), database(c.env).execute<{ state: string; n: number }>(sql`select state,count(*)::int n from app_private.news_stories group by 1`)]);
  const names = new Map(schools.map((school) => [school.id, school])), { seen: _seen, ...state } = room.state;
  return c.json({ settings: room.settings, state, stories: stories.map((story) => shown(story, names)), counts: Object.fromEntries(counts.rows.map((row) => [row.state, row.n])), topics: drawings, regions: Object.keys(zones), states, kinds: kinds.map((kind) => ({ value: kind, label: kindNames[kind].charAt(0).toUpperCase() + kindNames[kind].slice(1) })) });
});
newsroomRoutes.post("/look", async (c) => { const { query } = await input(c, z.object({ query: z.string().trim().min(3).max(120).nullish() }).strict()); return c.json({ result: await startNews(c.env, { by: currentUser(c).id, query: query ?? null }) }, 202); });
newsroomRoutes.put("/settings", async (c) => {
  const user = currentUser(c), value = await input(c, z.object({ on: z.boolean(), hours: z.array(z.number().int().min(0).max(23)).max(6), auto: z.boolean() }).strict(), { hours: "Times" });
  if (value.auto && !user.operatorRoles.includes("PLATFORM_ADMIN")) throw new AppError(403, "FORBIDDEN", "Only the owner can let Noah post by himself.");
  const next: NewsSettings = { ...value, hours: [...new Set(value.hours)].sort((a, b) => a - b), autoBy: null };
  await saveNewsroom(c.env, user.id, next);
  await recordAudit(c.env, { actorUserId: user.id, action: "news.settings_changed", targetType: "newsroom", targetId: "settings", requestId: c.get("requestId"), metadata: { on: next.on, hours: next.hours, auto: next.auto } });
  return c.json({ saved: true });
});
newsroomRoutes.post("/post", async (c) => { const result = await postStories(c.env, currentUser(c).id, (await input(c, ids)).ids); return c.json(result); });
newsroomRoutes.post("/skip", async (c) => c.json({ skipped: (await skipStories(c.env, currentUser(c).id, (await input(c, ids)).ids)).length }));
/** Every school of a state, a region or a kind at once, for the chooser. */
newsroomRoutes.get("/region", async (c) => c.json({ schools: groupBy(await allSchools(c.env), c.req.query("name") ?? "")?.schools ?? [] }));
newsroomRoutes.patch("/:id", async (c) => {
  const change = await input(c, z.object({ headline: z.string().trim().min(3).max(180).optional(), body: z.string().trim().min(3).max(2600).optional(), reach: z.enum(["SCHOOLS", "EVERYONE"]).optional(), schools: z.array(uuid).max(400).optional(), /** The group that was picked in the chooser. Its name only counts while the schools are exactly its own. */ group: z.string().max(40).optional(), trend: z.boolean().optional() }).strict(), { headline: "Headline", body: "Text", schools: "Schools" });
  const all = await allSchools(c.env), names = new Map(all.map((school) => [school.id, school])), picked = change.group ? groupBy(all, change.group) : null, same = picked && change.schools?.length === picked.schools.length && picked.schools.every((school) => change.schools!.includes(school));
  const story = await changeStory(c.env, id(c.req.param("id")), { ...change, group: same ? picked.name : undefined });
  return c.json({ story: shown(story, names) });
});
newsroomRoutes.post("/:id/picture", async (c) => {
  const value = await input(c, z.object({ kind: z.enum(["DRAWING", "PHOTO", "OWN", "NONE"]), topic: z.enum(drawings).optional(), another: z.boolean().optional(), photo: z.string().url().max(400).optional() }).strict()), story = await readyStory(c.env, id(c.req.param("id")));
  const origin = (c.env.PUBLIC_API_ORIGIN ?? new URL(c.req.url).origin).replace(/\/$/, "");
  if (value.kind === "OWN" && !new RegExp("^" + origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/v1/media/[0-9a-f-]{36}$").test(value.photo ?? "")) throw new AppError(400, "BAD_REQUEST", "Upload the picture first.");
  const picture: Picture = value.kind === "OWN" ? { kind: "OWN", photo: value.photo! } : value.kind === "NONE" ? { kind: "NONE" } : { kind: value.kind, topic: value.topic ?? story.topic, seed: (story.picture.seed ?? 1) + (value.another ? 1 : 0) };
  await makePicture(c.env, story, picture);
  const names = new Map((await allSchools(c.env)).map((school) => [school.id, school]));
  return c.json({ story: shown(await readyStory(c.env, story.id), names) });
});
/** The photo of a school, and others to choose from. All of them are free to use when the photographer is named. */
newsroomRoutes.get("/photos/:school", async (c) => {
  const school = (await allSchools(c.env)).find((entry) => entry.id === id(c.req.param("school")));
  if (!school) throw new AppError(404, "NOT_FOUND", "That school does not exist.");
  const [now, found] = await Promise.all([database(c.env).execute<{ image_url: string | null; credit: string; page_url: string | null }>(sql`select image_url,credit,page_url from app_private.school_photos where school_id=${school.id}::uuid`), searchPhotos(school).catch(() => null)]);
  return c.json({ school: school.name, photo: firstRow(now) ?? null, found: found?.map(({ title, url, page, credit }) => ({ title, url, page, credit })) ?? [], problem: found ? null : "Wikimedia did not answer. Try again in a minute." });
});
newsroomRoutes.put("/photos/:school", async (c) => {
  const school = id(c.req.param("school")), user = currentUser(c), value = await input(c, z.object({ url: z.string().url().max(900).regex(/^https:\/\/(?:upload|thumb)\.wikimedia\.org\//).nullable(), credit: z.string().trim().max(300).default(""), page: z.string().url().max(900).nullable().default(null) }).strict() as z.ZodType<{ url: string | null; credit: string; page: string | null }>);
  if (value.url && !value.credit) throw new AppError(400, "BAD_REQUEST", "The photographer must be named.");
  await database(c.env).execute(sql`insert into app_private.school_photos(school_id,image_url,credit,page_url,chosen_by) values(${school}::uuid,${value.url},${value.credit},${value.page},${user.id}::uuid) on conflict(school_id) do update set image_url=excluded.image_url,credit=excluded.credit,page_url=excluded.page_url,chosen_by=excluded.chosen_by,checked_at=now()`);
  await recordAudit(c.env, { actorUserId: user.id, universityId: school, action: "news.school_photo_changed", targetType: "university", targetId: school, requestId: c.get("requestId") });
  return c.json({ saved: true });
});
