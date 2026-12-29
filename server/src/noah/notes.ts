import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "../lib/database";
import { AppError } from "../lib/errors";

/** Tags on people, and the owner's own list. Small notes that he gives Noah to keep. */
export const tagName = (value: string) => value.normalize("NFKC").replace(/["“”']/g, "").replace(/^[#\s]+|\s+$/g, "").replace(/\s+/g, " ").slice(0, 40);
export type Tagged = { id: string; name: string; username: string | null; school: string | null };

export async function tagPeople(env: Bindings, actor: string, people: string[], tag: string, off = false) {
  const name = tagName(tag);
  if (!name) throw new AppError(400, "BAD_REQUEST", "Say what the tag is called.");
  const changed = await database(env).execute(off
    ? sql`delete from app_private.person_tags where user_id=any(${sql.param(people)}::uuid[]) and lower(tag)=lower(${name}) returning user_id`
    // The first spelling of a tag stays, so "vip" and "VIP" are one tag.
    : sql`insert into app_private.person_tags(user_id,tag,added_by) select u.id,coalesce((select t.tag from app_private.person_tags t where lower(t.tag)=lower(${name}) limit 1),${name}),${actor}::uuid from public.users u where u.id=any(${sql.param(people)}::uuid[]) and u.deleted_at is null on conflict (user_id,lower(tag)) do nothing returning user_id`);
  return changed.rows.length;
}
export const withTag = (env: Bindings, tag: string, limit = 2000) => database(env).execute<Tagged>(sql`select u.id,coalesce(p.display_name,p.username,'Unnamed') name,p.username,s.name school from app_private.person_tags t join public.users u on u.id=t.user_id and u.deleted_at is null left join public.profiles p on p.user_id=u.id left join public.universities s on s.id=p.university_id
  where lower(t.tag)=lower(${tagName(tag)}) order by t.added_at desc limit ${limit}`).then((rows) => rows.rows);
export const allTags = (env: Bindings) => database(env).execute<{ tag: string; people: number }>(sql`select min(t.tag) tag,count(*)::int people from app_private.person_tags t join public.users u on u.id=t.user_id and u.deleted_at is null group by lower(t.tag) order by 2 desc,1 limit 100`).then((rows) => rows.rows);
export const tagsOf = (env: Bindings, person: string) => database(env).execute<{ tag: string }>(sql`select tag from app_private.person_tags where user_id=${person}::uuid order by added_at`).then((rows) => rows.rows.map((row) => row.tag));

export type Item = { id: string; words: string; created_at: string };
export const openList = (env: Bindings, owner: string) => database(env).execute<Item>(sql`select id,words,created_at::text from app_private.noah_list where owner=${owner}::uuid and state='OPEN' order by created_at,id limit 60`).then((rows) => rows.rows);
export async function addToList(env: Bindings, owner: string, words: string) {
  const text = words.replace(/\s+/g, " ").trim().slice(0, 500);
  if (text.length < 2) throw new AppError(400, "BAD_REQUEST", "Say what to put on the list.");
  const open = await openList(env, owner);
  if (open.some((item) => item.words.toLowerCase() === text.toLowerCase())) return { added: false, open: open.length };
  if (open.length >= 60) throw new AppError(409, "CONFLICT", "There are 60 things on the list already. Finish or drop some first.");
  await database(env).execute(sql`insert into app_private.noah_list(owner,words) values(${owner}::uuid,${text})`);
  return { added: true, open: open.length + 1 };
}
/** Finds an item by its place in the list, or by words that only fit one of them. */
export async function finishOnList(env: Bindings, owner: string, which: string, state: "DONE" | "DROPPED") {
  const open = await openList(env, owner), place = /^\s*(?:number\s*)?(\d{1,2})\s*$/i.exec(which)?.[1], wanted = which.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? [];
  const found = place ? [open[Number(place) - 1]].filter((item): item is Item => Boolean(item)) : wanted.length ? open.filter((item) => wanted.every((word) => item.words.toLowerCase().includes(word))) : [];
  if (found.length !== 1) throw new AppError(400, "BAD_REQUEST", found.length ? "More than one thing on the list fits: " + found.map((item) => item.words).join("; ") + ". Say the number." : "Nothing on the list fits “" + which.slice(0, 80) + "”.");
  await database(env).execute(sql`update app_private.noah_list set state=${state},finished_at=now() where id=${found[0]!.id}::uuid and state='OPEN'`);
  return { words: found[0]!.words, open: open.length - 1 };
}
