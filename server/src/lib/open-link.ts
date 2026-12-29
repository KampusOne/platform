import { sql } from "drizzle-orm";
import { database, firstRow } from "./database";
import type { Bindings } from "../types";
import type { ContentKind } from "../noah/moderation";

/** What a link copied from the app points to. */
export type GroupKind = "GROUP" | "CIRCLE" | "CLASS";
export type LinkTarget = { type: "content"; kind: ContentKind; id: string } | { type: "group"; kind: GroupKind; id: string } | { type: "person"; id: string } | { type: "message"; id: string };
const uuid = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const kinds: Record<string, (id: string) => LinkTarget> = {
  post: (id) => ({ type: "content", kind: "POST", id }), video: (id) => ({ type: "content", kind: "POST", id }), product: (id) => ({ type: "content", kind: "PRODUCT", id }), business: (id) => ({ type: "content", kind: "STORE", id }), store: (id) => ({ type: "content", kind: "STORE", id }),
  tutorial: (id) => ({ type: "content", kind: "TUTORIAL", id }), "tutorial-watch": (id) => ({ type: "content", kind: "TUTORIAL", id }), material: (id) => ({ type: "content", kind: "MATERIAL", id }), "learning-preview": (id) => ({ type: "content", kind: "MATERIAL", id }), event: (id) => ({ type: "content", kind: "EVENT", id }), events: (id) => ({ type: "content", kind: "EVENT", id }), story: (id) => ({ type: "content", kind: "STORY", id }),
  community: (id) => ({ type: "group", kind: "GROUP", id }), "study-group": (id) => ({ type: "group", kind: "GROUP", id }), circle: (id) => ({ type: "group", kind: "CIRCLE", id }), "class-community": (id) => ({ type: "group", kind: "CLASS", id }),
  profile: (id) => ({ type: "person", id }), "student-profile": (id) => ({ type: "person", id }), people: (id) => ({ type: "person", id }), message: (id) => ({ type: "message", id }),
};
/** Reads a share link, an address of the web app or the dashboard, or an app link. Only our own hosts count. */
export function readLink(value: string): LinkTarget | null {
  const text = value.trim().replace(/^<|[>.,)]+$/g, "").replace(/\|.*$/, "");
  const local = /^kampusone:\/\//i.test(text), address = local ? "https://kampusone.app/" + text.slice(12).replace(/^\/+/, "") : text;
  let url: URL;
  try { url = new URL(address); } catch { return null; }
  if (url.protocol !== "https:" || !/^(?:(?:www|links|mobile|admin|portal|app)\.)?kampusone\.app$/i.test(url.hostname)) return null;
  const share = new RegExp("^/s/([a-z-]+)/(" + uuid + ")/?$", "i").exec(url.pathname);
  if (share) return kinds[share[1]!.toLowerCase()]?.(share[2]!.toLowerCase()) ?? null;
  // The web app and the dashboard name things as /post?id=… or /admin/people?person=….
  const page = url.pathname.split("/").filter(Boolean).at(-1)?.toLowerCase() ?? "", id = ["id", "postId", "post", "person", "productId", "listingId"].map((key) => url.searchParams.get(key)).find((entry) => entry && new RegExp("^" + uuid + "$", "i").test(entry));
  return id ? kinds[page]?.(id.toLowerCase()) ?? null : null;
}
/** Every Campus One link in a message, in the order it was written. */
export const linksIn = (text: string) => [...text.matchAll(/(?:https:\/\/|kampusone:\/\/)[^\s<>"'|]+/gi)].flatMap((found) => { const target = readLink(found[0]); return target ? [target] : []; });

export type OpenedContent = { kind: ContentKind; id: string; title: string; text: string; visible: boolean; status: string; author_id: string | null; author: string | null; username: string | null; school: string | null; school_id: string | null; at: string; decision: string | null; decided_reason: string | null; earlier: number; image: string | null; views: number | null; likes: number | null; reports: string[] | null };
export async function openContent(env: Bindings, scope: string | null, kind: ContentKind, id: string) {
  return firstRow(await database(env).execute<OpenedContent>(sql`select c.kind,c.id,left(coalesce(c.title,''),200) title,left(c.content,1800) text,c.visible,c.status,c.author_id,coalesce(p.display_name,p.username) author,p.username,u.name school,c.institution_id school_id,c.changed_at::text at,
      r.state decision,r.note decided_reason,(select count(*)::int from app_private.content_reviews e where e.author_id=c.author_id and e.state='REMOVED' and e.content_id<>c.id) earlier,
      f.image_url image,case when f.id is null then null else (select count(*)::int from public.feed_post_views v where v.post_id=f.id and v.user_id is distinct from f.author_user_id) end views,case when f.id is null then null else (select count(*)::int from public.feed_likes l where l.post_id=f.id) end likes,
      case when f.id is null then null else array(select left(x.reason,200) from public.feed_reports x where x.post_id=f.id and x.status='OPEN' order by x.created_at limit 6) end reports
    from app_private.public_content c left join public.profiles p on p.user_id=c.author_id left join public.universities u on u.id=c.institution_id left join app_private.content_reviews r on r.kind=c.kind and r.content_id=c.id left join public.feed_posts f on c.kind='POST' and f.id=c.id
    where c.kind=${kind} and c.id=${id}::uuid and (${scope}::uuid is null or c.institution_id=${scope}::uuid)`)) ?? null;
}
