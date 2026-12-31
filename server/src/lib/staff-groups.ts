import { sql } from "drizzle-orm";
import { forgetClosedGroups } from "./closed-groups";
import { database, firstRow } from "./database";
import type { GroupKind } from "./open-link";
import { tellByEmail } from "./support-mail";
import type { Bindings } from "../types";

export const groupSorts = ["COMMUNITY", "STUDY_GROUP", "STUDY_CIRCLE", "GROUP_CHAT", "INFO_GROUP", "CLASS"] as const;
export type GroupSort = (typeof groupSorts)[number];
export type StaffGroup = { kind: GroupKind; sort: GroupSort; id: string; name: string; about: string; private: boolean; school: string | null; school_id: string | null; owner_id: string | null; owner: string | null; owner_username: string | null; created_at: string; members: number; messages: number; messages_week: number; last_at: string | null; closed_at: string | null; closed_reason: string | null; closed_by: string | null; archived_at: string | null; total: number };
/** Every community, study group, group chat and class. Numbers only: what people write in a private group is never read here. */
export async function staffGroups(env: Bindings, scope: string | null, options: { q?: string; sort?: GroupSort | "STUDY" | null; state?: "ALL" | "OPEN" | "CLOSED"; id?: string | null; page?: number; size?: number; owner?: string | null }) {
  const like = `%${(options.q ?? "").trim().replace(/[\\%_]/g, "\\$&")}%`, size = options.size ?? 30, page = Math.max(1, options.page ?? 1), state = options.state ?? "ALL";
  return (await database(env).execute<StaffGroup>(sql`with found as (
      select g.*,t.created_at closed_at,t.reason closed_reason,t.actor closed_actor from app_private.campus_groups g left join app_private.group_takedowns t on t.group_id=g.id and t.restored_at is null left join public.profiles o on o.user_id=g.owner_id
      where (${scope}::uuid is null or g.institution_id=${scope}::uuid) and (${options.id ?? null}::uuid is null or g.id=${options.id ?? null}::uuid) and (${options.owner ?? null}::uuid is null or g.owner_id=${options.owner ?? null}::uuid) and (${options.sort ?? null}::text is null or g.sort=${options.sort ?? null} or (${options.sort ?? null}='STUDY' and g.sort in ('STUDY_GROUP','STUDY_CIRCLE')) or (${options.sort ?? null}='COMMUNITY' and g.sort='INFO_GROUP'))
        and (${state}='ALL' or (t.id is not null)=(${state}='CLOSED')) and (${like}='%%' or g.name ilike ${like} or g.description ilike ${like} or o.display_name ilike ${like} or o.username ilike ${like})
    ) select g.kind,g.sort,g.id,g.name,left(coalesce(g.description,''),600) about,g.private,u.name school,g.institution_id school_id,g.owner_id,coalesce(o.display_name,o.username) owner,o.username owner_username,g.created_at,(select count(*)::int from app_private.group_member_ids(g.kind,g.id)) members,
      m.messages,m.week messages_week,m.last_at,g.closed_at,g.closed_reason,coalesce(s.display_name,s.username) closed_by,g.archived_at,count(*) over()::int total
    from found g left join public.universities u on u.id=g.institution_id left join public.profiles o on o.user_id=g.owner_id left join public.profiles s on s.user_id=g.closed_actor
      left join lateral (select count(*)::int messages,count(*) filter (where x.at>now()-interval '7 days')::int week,max(x.at) last_at from (
        select created_at at from public.student_group_posts where g.kind='GROUP' and group_id=g.id union all select created_at from public.student_group_comments where g.kind='GROUP' and group_id=g.id
        union all select created_at from app_private.circle_messages where g.kind='CIRCLE' and circle_id=g.id and deleted_at is null union all select created_at from public.community_announcements where g.kind='CLASS' and community_id=g.id) x) m on true
    order by (g.closed_at is not null) desc,m.last_at desc nulls last,g.created_at desc limit ${size} offset ${(page - 1) * size}`)).rows;
}
export const groupTotals = (env: Bindings, scope: string | null) => database(env).execute<{ groups: number; members: number; week: number; closed: number }>(sql`with mine as (select g.kind,g.id from app_private.campus_groups g where (${scope}::uuid is null or g.institution_id=${scope}::uuid))
  select (select count(*)::int from mine) groups,
    (select count(*)::int from public.student_group_members m join mine on mine.kind='GROUP' and mine.id=m.group_id)+(select count(*)::int from app_private.circle_members m join mine on mine.kind='CIRCLE' and mine.id=m.circle_id where m.state='joined')+(select count(*)::int from public.community_members m join mine on mine.kind='CLASS' and mine.id=m.community_id) members,
    (select count(*)::int from public.student_group_posts p join mine on mine.kind='GROUP' and mine.id=p.group_id where p.created_at>now()-interval '7 days')+(select count(*)::int from public.student_group_comments p join mine on mine.kind='GROUP' and mine.id=p.group_id where p.created_at>now()-interval '7 days')+(select count(*)::int from app_private.circle_messages p join mine on mine.kind='CIRCLE' and mine.id=p.circle_id where p.deleted_at is null and p.created_at>now()-interval '7 days') week,
    (select count(*)::int from app_private.group_takedowns t join mine on mine.id=t.group_id where t.restored_at is null) closed`).then((rows) => rows.rows[0] ?? { groups: 0, members: 0, week: 0, closed: 0 });
export type GroupMember = { id: string; name: string; username: string | null; image: string | null; role: string; joined_at: string | null };
export const groupMembers = (env: Bindings, kind: GroupKind, id: string, limit = 100) => database(env).execute<GroupMember>(sql`
  select p.user_id id,coalesce(p.display_name,p.username,'Student') name,p.username,p.profile_image_url image,m.role,m.joined_at from (
    select user_id,case when role='ADMIN' then 'ADMIN' else 'MEMBER' end role,joined_at from public.student_group_members where ${kind}='GROUP' and group_id=${id}::uuid
    union all select user_id,case when is_admin then 'ADMIN' else 'MEMBER' end,null from app_private.circle_members where ${kind}='CIRCLE' and circle_id=${id}::uuid and state='joined'
    union all select user_id,'MEMBER',joined_at from public.community_members where ${kind}='CLASS' and community_id=${id}::uuid) m
  join public.profiles p on p.user_id=m.user_id order by (m.role='ADMIN') desc,m.joined_at nulls last,p.display_name limit ${limit}`).then((rows) => rows.rows);
/** Only groups that anyone on the campus can read. A private chat stays private, also for staff. */
export const publicWords = (env: Bindings, kind: GroupKind, id: string, limit = 20) => database(env).execute<{ id: string; author_id: string; author: string | null; text: string; at: string }>(sql`
  select x.id,x.author author_id,coalesce(p.display_name,p.username) author,left(x.body,400) text,x.at from (
    select a.id,a.author_user_id author,concat_ws(' ',nullif(a.title,''),a.body) body,a.created_at at from public.student_group_posts a join public.student_groups g on g.id=a.group_id where ${kind}='GROUP' and g.id=${id}::uuid and g.kind='COMMUNITY'
    union all select a.id,a.author,a.body,a.created_at from app_private.circle_messages a join app_private.circles g on g.id=a.circle_id where ${kind}='CIRCLE' and g.id=${id}::uuid and not g.private and a.deleted_at is null) x
  left join public.profiles p on p.user_id=x.author order by x.at desc limit ${limit}`).then((rows) => rows.rows);

export type GroupDecision = { id: string; kind: GroupKind; sort: GroupSort; name: string; ownerId: string | null; institutionId: string | null; membersTold: number; state: string };
export async function decideGroup(env: Bindings, actor: string, scope: string | null, kind: GroupKind, id: string, action: "REMOVE" | "RESTORE", reason: string) {
  const decided = firstRow(await database(env).execute<{ decided: GroupDecision | null }>(sql`select app_private.decide_group(${actor}::uuid,${scope}::uuid,${kind},${id}::uuid,${action},${reason}) decided`))?.decided ?? null;
  // The function in the database still writes the old name into the note for the members.
  if (decided && action === "REMOVE") await database(env).execute(sql`update public.in_app_notifications set body=replace(body,'Campus One','KampusOne') where dedupe_key like ${"group-closed:" + id + ":%"} and body like 'Campus One%'`).catch(() => undefined);
  if (decided) { forgetClosedGroups(); if (action === "REMOVE") await tellByEmail(env, { userId: decided.ownerId, what: sortName[decided.sort], kind: "GROUP", id: decided.id, title: decided.name, reason }); }
  return decided;
}
export const sortName: Record<GroupSort, string> = { COMMUNITY: "community", STUDY_GROUP: "study group", STUDY_CIRCLE: "study group", GROUP_CHAT: "group chat", INFO_GROUP: "group", CLASS: "class group" };
