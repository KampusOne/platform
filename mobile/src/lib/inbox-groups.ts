export type JoinedGroup = {
  id: string;
  name: string;
  description?: string;
  kind: "chat" | "info" | "study" | "STUDY_GROUP" | "COMMUNITY" | "CLASS";
  state?: string;
  joined_at?: string | null;
  private?: boolean;
  avatar_media_id?: string | null;
  avatar_url?: string | null;
  body?: string;
  author?: string;
  created_at?: string;
  last_seen?: string;
  tag_post?: string | null;
  tag_body?: string | null;
};
const groupLabels = {
  chat: "Group chat", study: "Study group", info: "Info community",
  STUDY_GROUP: "Study group", COMMUNITY: "Info community", CLASS: "Class community",
};
/** Keep healthy inbox sources usable when one group endpoint returns incomplete data. */
export function inboxGroupsFromSources(parts: PromiseSettledResult<unknown>[]) {
  let error = false;
  const groups: JoinedGroup[] = [];
  for (const part of parts) {
    if (part.status === "rejected" || !Array.isArray(part.value)) {
      error = true;
      continue;
    }
    for (const row of part.value) {
      if (!row || typeof row.id !== "string" || typeof row.name !== "string" ||
          !Object.prototype.hasOwnProperty.call(groupLabels, row.kind)) {
        error = true;
        continue;
      }
      groups.push(row);
    }
  }
  return { groups, error };
}
export function groupThreads(groups: JoinedGroup[], me: string) {
  return groups.filter(g => g.state === "joined" || !!g.joined_at).map(group => ({
    id: "group:" + group.kind + ":" + group.id,
    group, display_name: group.name,
    last_message: group.body === "This message was deleted" ? group.body : [groupLabels[group.kind], group.body || group.tag_body || group.description].filter(Boolean).join(" · "),
    unread_count: group.tag_post || group.author && group.author !== me && group.created_at &&
      (!group.last_seen || Date.parse(group.created_at) > Date.parse(group.last_seen)) ? 1 : 0,
    updated_at: group.created_at || group.joined_at || "",
    status: "ACTIVE",
  }));
}

export function inboxDay(now: number) {
  return new Date(now + 3_600_000).toISOString().slice(0, 10);
}
export function isUpwardDrag(dx: number, dy: number) {
  return dy < -12 && -dy > Math.abs(dx) * 1.15;
}

/** An offline source keeps its previous joined rows. A successful empty
 * response or an access failure must remove them, including private groups. */
export function joinedSources(parts: PromiseSettledResult<unknown>[], previous: JoinedGroup[]) {
  const sources = [["study","info"],["chat"],["CLASS","COMMUNITY","STUDY_GROUP"]];
  const fresh = new Set<string>();
  const groups:JoinedGroup[] = [];
  let error = false;
  for (const [index,part] of parts.entries()) {
    const kinds = sources[index] ?? [];
    const parsed = inboxGroupsFromSources([part]);
    error ||= parsed.error;
    if (parsed.error && !(part.status === "rejected" && [401,403,404].includes(part.reason?.status))) {
      groups.push(...previous.filter(g => kinds.includes(g.kind)));
    } else {
      for (const kind of kinds) fresh.add(kind);
      groups.push(...parsed.groups.filter(g => g.state === "joined" || !!g.joined_at));
    }
  }
  return {groups, error, fresh};
}
