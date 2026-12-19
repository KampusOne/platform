import { sql } from "drizzle-orm";

// Token boundaries intentionally match the composer. Email addresses,
// handles in URLs and names such as @allison must never fan out to a group.
export function groupTags(body: string) {
  const handles = new Set<string>();
  for (const match of body.matchAll(/(?:^|\s)@([a-z0-9_]+(?:\.[a-z0-9_]+)*)(?![\w]|\.\w)/gi)) {
    const name = match[1]!.toLowerCase();
    if (name !== "kira" && name.length <= 40) handles.add(name);
  }
  const all = handles.delete("all");
  return {all, handles:[...handles]};
}

export function mentionedMember(body: string) {
  const {all, handles} = groupTags(body);
  if (all) return sql`true`;
  if (!handles.length) return sql`false`;
  return sql`coalesce(lower(p.username) = any(string_to_array(${handles.join(",")}::text,',')),false)`;
}

// Legacy study posts have no generic alerts. Admin announcements already
// have a database outbox trigger and get their existing notice upgraded.
export function studyNotices(body: string) {
  return sql`notices as (
    insert into public.in_app_notifications(user_id,institution_id,actor_user_id,title,body,path,dedupe_key)
    select m.user_id,g.institution_id,n.author,g.name,coalesce('@'||a.username,a.display_name,'A member')||' mentioned you.',
    '/community?id='||g.id||'&kind='||g.kind||'&post='||n.id,'study-tag:'||n.id||':'||m.user_id
    from posted n join public.student_groups g on g.id=n.group_id and g.kind='STUDY_GROUP' and n.inserted
    join public.student_group_members m on g.id=m.group_id and m.institution_id=g.institution_id and m.user_id<>n.author
    join public.profiles a on a.user_id=n.author and a.university_id=g.institution_id and a.deleted_at is null
    join public.profiles p on p.user_id=m.user_id and p.university_id=g.institution_id and p.deleted_at is null
    join public.users u on u.id=p.user_id and u.status::text='ACTIVE' and u.deleted_at is null
    where ${mentionedMember(body)}
    and not exists(select 1 from public.user_blocks b where (b.blocker_id=m.user_id and b.blocked_id=n.author) or (b.blocker_id=n.author and b.blocked_id=m.user_id))
    and not exists(select 1 from public.account_restrictions r where r.user_id=u.id and r.revoked_at is null and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()))
    on conflict(dedupe_key) do nothing returning user_id,title,body,dedupe_key
  ), sent as (
    insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)
    select user_id,'PUSH',title,body,dedupe_key from notices on conflict(dedupe_key) do nothing
  )`;
}

// Inbox rows expose only the newest unread tag in a group the viewer still
// belongs to. The destination rechecks access and hidden/deleted messages.
export function inboxTag(legacy: boolean) {
  const membership = legacy ? sql`m.joined_at is not null` : sql`m.state='joined'`;
  const match = legacy ? sql`n.path like '/community?id='||g.id||'&kind='||g.kind||'&post=%'` :
    sql`n.path like '/circle?id='||g.id||'&post=%'`;
  return sql`left join lateral (
    select split_part(n.path,'&post=',2) post_id,n.created_at,n.body
    from public.in_app_notifications n join public.profiles prefs on prefs.user_id=n.user_id and prefs.university_id=n.institution_id
    where ${membership} and n.user_id=m.user_id and n.institution_id=g.institution_id and n.read_at is null
    and ${match}
    and ${legacy ? sql`(n.dedupe_key like 'study-tag:%' or n.dedupe_key like 'community-post:%' or n.dedupe_key like 'community-urgent:%')`:sql`n.dedupe_key like 'circle-tag:%'`}
    and coalesce(prefs.settings->'notificationChannels'->'mentions'->>'in_app_enabled',prefs.settings->'notificationPreferences'->>'mentions','true')='true'
    and not exists(select 1 from public.user_blocks b where (b.blocker_id=m.user_id and b.blocked_id=n.actor_user_id)
      or (b.blocked_id=m.user_id and b.blocker_id=n.actor_user_id))
    order by n.created_at desc limit 1
  ) tag on true`;
}

// A queued alert may be hours old. The original post, both memberships,
// active accounts and the recipient's unread receipt must still match.
export function pendingGroupNotice(recipient:string, key:string) {
  const [category,post] = key.split(":");
  const origin = category?.startsWith("circle-") ? sql`
    select n.author,n.body,g.institution_id from app_private.circle_messages n
    join app_private.circles g on g.id=n.circle_id
    join app_private.circle_members sender on sender.circle_id=g.id and sender.user_id=n.author and sender.state='joined'
    join app_private.circle_members m on m.circle_id=g.id and m.state='joined'
    where n.id=${post}::uuid and n.deleted_at is null and not n.is_kira and m.user_id=${recipient}::uuid
      and (g.kind<>'info' or (m.notifications_enabled and (sender.is_admin or g.owner=n.author)))
      and not exists(select 1 from app_private.circle_hidden h where h.message_id=n.id and h.user_id=m.user_id)`
    : sql`select n.author_user_id author,n.body,g.institution_id from public.student_group_posts n
    join public.student_groups g on g.id=n.group_id and n.institution_id=g.institution_id
    join public.student_group_members sender on sender.group_id=g.id and sender.user_id=n.author_user_id and sender.institution_id=g.institution_id
    join public.student_group_members m on m.group_id=g.id and m.institution_id=g.institution_id
    where n.id=${post}::uuid and m.user_id=${recipient}::uuid and not n.is_kira
      and ${category==="study-tag" ? sql`g.kind='STUDY_GROUP'` : sql`g.kind='COMMUNITY' and m.notifications_enabled and sender.role='ADMIN' and n.author_role='ADMIN'`}
      and not exists(select 1 from app_private.student_group_hidden h where h.post_id=n.id and h.user_id=m.user_id)`;
  return sql`select x.body,p.username,n.path from (${origin}) x
    join public.profiles p on p.university_id=x.institution_id and p.deleted_at is null and p.user_id=${recipient}::uuid
    join public.profiles sender on sender.university_id=x.institution_id and sender.deleted_at is null and sender.user_id=x.author
    join public.users a on a.id=x.author and a.deleted_at is null and a.status::text='ACTIVE'
    join public.in_app_notifications n on n.user_id=p.user_id and n.institution_id=x.institution_id
      and n.actor_user_id=x.author and n.dedupe_key=${key} and n.read_at is null
    where not exists(select 1 from public.user_blocks b where (b.blocker_id=p.user_id and b.blocked_id=x.author)
      or (b.blocked_id=p.user_id and b.blocker_id=x.author))
    and not exists(select 1 from public.account_restrictions r where r.user_id in (p.user_id,x.author) and r.revoked_at is null
      and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()))`;
}
