import { sql } from 'drizzle-orm';
import type { Bindings } from '../types';
import { database } from './database';

// Only used for a verified member's display query. All actions, attachments,
// engagement and push delivery still require a real, live post.
export function legacyHistory(groupId:string, viewer:string) {
  return sql`(
    select p.*, false as removed, false as by_admin from public.student_group_posts p where p.group_id=${groupId}::uuid
    union all
    select p.*, true as removed,d.by_admin from app_private.removed_group_posts d
    cross join lateral jsonb_populate_record(null::public.student_group_posts,
      jsonb_build_object('id',d.id,'group_id',d.group_id,'institution_id',d.institution_id,
      'author_user_id',d.author_user_id,'created_at',d.created_at,'body','This message was deleted')) p
    where d.group_id=${groupId}::uuid and not (${viewer}::uuid=any(d.hidden_by))
  )`;
}

export function redactPost(row:Record<string,unknown>,legacy:boolean) {
  if (!row.removed) return row;
  return {id:row.id,created_at:row.created_at, removed:true, body:row.by_admin?'This message was deleted by an admin':'This message was deleted',
    display_name:'', ...(legacy ? {author_user_id:row.author_user_id} : {author:row.author})};
}

// Bounded by the current page. A join or reaction cannot become a message,
// a pagination cursor, a read receipt, or an actionable selection.
export async function groupEvents(env:Bindings,legacy:boolean,group:string,viewer:string,campus:string,
    messages:Record<string,unknown>[],before:string|null) {
  const members=legacy
    ? sql`select user_id,joined_at from public.student_group_members
        where group_id=${group}::uuid and institution_id=${campus}::uuid`
    : sql`select user_id,joined_at from app_private.circle_members
        where circle_id=${group}::uuid and state='joined'`;
  const ids=messages.filter(m=>!m.removed).map(m=>String(m.id));
  const cutoff=messages.at(-1)?.created_at;
  const boundary=legacy ? sql`select created_at from ${legacyHistory(group,viewer)} b where id=${before}::uuid`
    : sql`select created_at from app_private.circle_messages where circle_id=${group}::uuid and id=${before}::uuid`;
  const rows=await database(env).execute(sql`
    with members as (${members}), events as (
      select 'join:'||user_id as id, user_id,joined_at as created_at, 'joined' as event, null::text emoji
      from members where joined_at is not null
      union all
      select 'reaction:'||i.post_id||':'||i.user_id,i.user_id,i.reaction_at,'reacted',i.emoji
      from app_private.group_interactions i join members m on m.user_id=i.user_id
      where i.legacy=${legacy} and i.post_id=any(${'{'+ids.join(',')+'}'}::uuid[]) and i.emoji is not null and i.reaction_at is not null
    )
    select e.id,e.created_at,e.event,e.emoji,coalesce(nullif(p.display_name,''),'A member') as display_name
    from events e join public.profiles p on p.user_id=e.user_id and p.deleted_at is null and p.university_id=${campus}::uuid
    where exists(select from members where user_id=${viewer}::uuid)
      and e.user_id<>${viewer}::uuid
      and not exists(select from public.user_blocks b where
        (b.blocker_id=${viewer}::uuid and b.blocked_id=e.user_id) or (b.blocked_id=${viewer}::uuid and b.blocker_id=e.user_id))
      ${before ? sql`and e.created_at<(${boundary})`:sql``}
      ${messages.length===60 && cutoff ? sql`and e.created_at>=${String(cutoff)}::timestamptz` : sql``}
    order by e.created_at desc,e.id desc limit 60`);
  return rows.rows;
}
