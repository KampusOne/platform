import type { SocialFeedPost } from "./feed-social";
export const searchTabs = ["ALL", "TOP", "LATEST", "PEOPLE", "MEDIA"] as const;
export type SearchTab = (typeof searchTabs)[number];
type SearchSource = Exclude<SearchTab, "ALL">;
export type SearchFilters = {
  from: string;
  since: string;
  until: string;
  language: string;
  activity: string;
  excludeReplies: boolean;
};
export const emptySearchFilters: SearchFilters = {
  from: "",
  since: "",
  until: "",
  language: "ANY",
  activity: "ALL",
  excludeReplies: false,
};
export const languages = [
  ["ANY", "Any language"],
  ["en", "English"],
  ["pcm", "Nigerian Pidgin"],
  ["yo", "Yorùbá"],
  ["ig", "Igbo"],
  ["ha", "Hausa"],
  ["und", "Unspecified"],
] as const;
export const activities = [
  ["ALL", "Everyone"],
  ["FOLLOWING", "People I follow"],
  ["LIKED", "Posts I liked"],
  ["REPLIED", "Posts I replied to"],
  ["REPOSTED", "Posts I reposted"],
] as const;
export type SearchResult =
  | { kind: "POST"; id: string; post: SocialFeedPost }
  | {
      kind: "PERSON";
      id: string;
      name: string;
      username: string | null;
      avatarUrl: string | null;
      bio: string | null;
      university: string | null;
      followed: boolean;
      verified: boolean;
      badge_kind?: string | null;
    }
  | {
      kind: "REPLY";
      id: string;
      postId: string;
      userId: string;
      name: string;
      username: string | null;
      avatarUrl: string | null;
      body: string;
      createdAt: string;
      parentTitle: string;
    };
export type SearchPage = {
  ready: boolean;
  results: SearchResult[];
  nextCursor: string | null;
  tab: SearchSource;
};
export function searchFilterError(filters: SearchFilters): string {
  if (filters.from && !/^@?[A-Za-z0-9_.]{1,40}$/.test(filters.from.trim()))
    return "Enter a username in From, such as @ade.";
  for (const value of [filters.since, filters.until])
    if (
      value &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value)
    )
      return "Use a valid date in YYYY-MM-DD format.";
  if (filters.since && filters.until && filters.since > filters.until)
    return "The start date must come before the end date.";
  return "";
}
export function discoveryPath(
  q: string,
  tab: SearchSource,
  filters: SearchFilters,
  cursor?: string | null,
) {
  const params = new URLSearchParams({
    q: q.trim(),
    tab: q.trim().startsWith("@") ? "PEOPLE" : tab,
  });
  if (params.get("tab") !== "PEOPLE") {
    for (const key of ["from", "since", "until", "language", "activity"] as const)
      if (filters[key]) params.set(key, filters[key].trim());
    params.set("excludeReplies", String(filters.excludeReplies));
  }
  if (cursor) params.set("cursor", cursor);
  return "/v1/discovery/search?" + params;
}
export function mergeSearchResults(old: SearchResult[], next: SearchResult[]) {
  const seen = new Set(old.map((r) => `${r.kind}:${r.id}`));
  return [
    ...old,
    ...next.filter((r) => {
      const key = `${r.kind}:${r.id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  ];
}

export type SearchRequest = { source: SearchSource; cursor?: string };
// A leading @ forces a people-only response on the existing server.
// Preserve it for usernames and search for the same text on the other tabs.
export function searchTerm(term: string, source: SearchSource) {
  return source === "PEOPLE" ? term : term.trim().replace(/^@+/, "").trim();
}

export function initialSearch(tab: SearchTab): SearchRequest[] {
  // Top already contains replies and media. Latest is a different sort order.
  return tab === "ALL" ? [{ source: "PEOPLE" }, { source: "TOP" }] : [{ source: tab }];
}

export async function searchAcross(
  requests: SearchRequest[],
  fetchPage: (request: SearchRequest) => Promise<SearchPage>,
) {
  const pages = await Promise.allSettled(requests.map(fetchPage));
  const next: SearchRequest[] = [];
  const people: SearchResult[] = [];
  const content: SearchResult[] = [];
  let ready = true;
  let warning = "";
  for (const [i, result] of pages.entries()) {
    const request = requests[i]!;
    if (result.status === "rejected") {
      if (pages.every((page) => page.status === "rejected")) throw result.reason;
      next.push(request);
      warning = request.source === "PEOPLE" ? "Couldn’t load people." : "Couldn’t load posts and replies.";
      continue;
    }
    const page = result.value;
    ready = ready && page.ready;
    if (page.nextCursor) next.push({ source: request.source, cursor: page.nextCursor });
    if (request.source === "PEOPLE") people.push(...page.results);
    else content.push(...page.results);
  }
  // Put a small set of profiles first, then alternate so a long list of names
  // never pushes every conversation below the first page.
  const results = people.splice(0, 2);
  for (let i = 0; i < Math.max(people.length, content.length); i++) {
    if (i < content.length) results.push(content[i]!);
    if (i < people.length) results.push(people[i]!);
  }
  return { results, next, ready, warning };
}
