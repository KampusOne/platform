import type { FeedPage, SocialFeedPost } from "./feed-social";

type Connections = { people: { user_id: string }[]; nextCursor?: string | null };
type Read = <T>(path: string) => Promise<T>;

/**
 * One page of what the people somebody follows wrote or passed on. The server filters it in one request.
 * A server without that filter says so by leaving out its mark, and then the app does it as below.
 */
export async function followedPosts(base: string, cursor: string | null, read: Read): Promise<FeedPage | null> {
  const page = await read<FeedPage & { following?: boolean }>(base + "&following=1" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
  return page.following === true ? page : null;
}

// Without the filter: read the viewer's own connections only when they
// choose Following, then reuse them for paging.
export async function followedAccounts(viewer: string, read: Read) {
  const ids = new Set<string>();
  let cursor: string | null = null;
  const base = "/v1/people/" + encodeURIComponent(viewer) + "/following";
  do {
    const page: Connections = await read<Connections>(
      cursor ? base + "?cursor=" + encodeURIComponent(cursor) : base,
    );
    for (const person of page.people) ids.add(person.user_id);
    if (cursor && cursor === page.nextCursor) throw new Error("Couldn’t refresh following. Try again.");
    cursor = page.nextCursor ?? null;
  } while (cursor);
  return ids;
}

export async function followingPage(
  base: string,
  accounts: Set<string>,
  cursor: string | null,
  read: Read,
): Promise<FeedPage> {
  if (!accounts.size) return { posts: [], nextCursor: null };
  const posts: SocialFeedPost[] = [];
  // Bound work for sparse feeds. Keep the cursor available even through a
  // stretch with no matches, so older posts are always reachable.
  for (let pageNumber = 0; pageNumber < 3; pageNumber++) {
    const page: FeedPage = await read<FeedPage>(
      cursor ? base + "&cursor=" + encodeURIComponent(cursor) : base,
    );
    for (const post of page.posts) {
      if (accounts.has(post.source_user_id ?? "") || accounts.has(post.repost_by?.user_id ?? ""))
        posts.push(post);
    }
    cursor = page.nextCursor ?? null;
    if (!cursor || posts.length >= 6) break;
  }
  return { posts, nextCursor: cursor };
}
