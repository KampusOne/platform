import { api } from "./api";
import { groupBase } from "./group-study";
import { normalizeGroupDetail, normalizeGroupPosts, type GroupPost } from "./student-group-state";
import type { CircleGroup, CirclePost, CircleData } from "../components/circle-content";
export type ThreadQuery = {
  post?: string | undefined;
  before?: string | undefined;
  replies?: string | undefined;
  invite?: boolean;
  files?: boolean;
  knownMember?: boolean;
};
export type Member = {
  user_id: string;
  display_name: string;
  username: string;
  avatar_url?: string;
  role: string;
};
type LegacyPost = GroupPost &
  Pick<
    CirclePost,
    | "media_id"
    | "content_type"
    | "original_name"
    | "size_bytes"
    | "replies"
    | "is_kira"
    | "reply_to"
    | "reply_author"
    | "reply_body"
    | "answer"
  > & { question?: boolean; media_kind?: string };
function mapLegacy(rows: LegacyPost[]): CirclePost[] {
  const posts = normalizeGroupPosts({ posts: rows });
  return rows
    .map((r, i) => {
      const post = posts[i]!;
      const title =
        post.title && post.title !== "Photo" && !post.body.startsWith(post.title) && !r.is_kira
          ? post.title
          : "";
      return {
        ...r,
        legacyPost: post,
        author: r.author_user_id,
        avatar: r.avatar_url || undefined,
        admin: r.author_role === "ADMIN",
        public_media: r.media_kind === "post",
        body: [title, post.body, post.venue ? "Venue · " + post.venue : ""].filter(Boolean).join("\n"),
        kind: post.poll_options.length
          ? ("poll" as const)
          : r.question
            ? ("question" as const)
            : ("message" as const),
        options: post.poll_options,
        votes: Object.fromEntries(post.votes.map((v) => [v.index, v.count])),
      };
    })
    .reverse();
}
export async function readThread(id: string, legacy: boolean, query: ThreadQuery): Promise<CircleData> {
  const base = groupBase(id, legacy);
  const suffix =
    "?thread=yes&timeline=yes" +
    (query.post ? "&post="+encodeURIComponent(query.post) : "") +
    (query.invite ? "&invite=yes" : "") +
    (query.before ? "&before=" + query.before : "") +
    (query.replies ? "&replies=" + query.replies : "") +
    (query.files ? "&files=yes" : "");
  if (!legacy) return api<CircleData>(base + suffix, { cache: "no-store" });
  const fetchPosts = () => api<{ posts: LegacyPost[]; events?: NonNullable<CircleData["events"]> }>(base + "/posts" + suffix, { cache: "no-store" });
  // Once membership has been confirmed, refresh metadata and history together.
  // A revoked membership is resolved by the metadata before any rows are shown.
  const [detail, feed] = await Promise.all([
    api<{group?: Pick<CircleGroup,"quiz_enabled" | "admin_assignment">}>(base, { cache: "no-store" }),
    query.knownMember
      ? fetchPosts().then(
          (value) => ({ value }),
          (error) => ({ error }),
        )
      : undefined,
  ]);
  const { group: g } = normalizeGroupDetail(detail, id);
  const group: CircleGroup = {
    id: g.id,
    legacy: true,
    quiz_enabled: detail?.group?.quiz_enabled === true,
    admin_assignment: detail?.group?.admin_assignment === true,
    owner: g.owner_user_id,
    kind: g.kind === "COMMUNITY" ? "info" : "study",
    name: g.name,
    description: g.description,
    guidelines: g.guidelines,
    guidelines_version: g.guidelines_version,
    members: g.members,
    manual: g.kind === "COMMUNITY",
    admin: g.member_role === "ADMIN",
    notifications_enabled: g.notifications_enabled,
    avatar_media_id: g.avatar_media_id,
    cover_media_id: g.cover_media_id,
    avatar_url: g.avatar_url,
    cover_url: g.cover_url,
    state: g.joined_at ? "joined" : g.request_status === "PENDING" ? "pending" : "guest",
    pending_requests: g.pending_requests,
  };
  if (g.joined_at && feed && "error" in feed) throw feed.error;
  const page = g.joined_at ? (feed && "value" in feed ? feed.value : await fetchPosts()) : undefined;
  return { group, posts: page ? mapLegacy(page.posts) : [], events: page?.events ?? [], requests: [] };
}
export function groupAction<T>(base: string, path: string, payload: object, method = "POST") {
  return api<T>(base + path, {
    method,
    body: JSON.stringify(payload),
    timeoutMs: path === "/kira" ? 70000 : 35000,
  });
}
export const getMembers = (base: string, query: string) =>
  api<{ members: Member[] }>(base + "/members?q=" + encodeURIComponent(query), { cache: "no-store" });
