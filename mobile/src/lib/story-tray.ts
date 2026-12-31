/** The server clock keeps labels consistent even with a mis-set device clock. */
export function storyAge(createdAt: string, now = Date.now()) {
  const seconds = Math.floor((now - Date.parse(createdAt)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 1) return "Just now";
  const [value, unit] = seconds < 60 ? [seconds, "second"] as const
    : seconds < 3600 ? [Math.floor(seconds / 60), "minute"] as const
    : [Math.floor(seconds / 3600), "hour"] as const;
  return value + " " + unit + (value === 1 ? "" : "s") + " ago";
}

// Freeze navigation while the viewer is open. Moving an author as soon as the
// last segment is seen would otherwise skip the person who was next.
export function orderedStories<T extends {author_id:string; seen:boolean; created_at:string}>(
  stories: readonly T[], self: string, playingOrder?: readonly string[]
): T[][] {
  const groups = new Map<string, T[]>();
  for (const story of stories) {
    const group = groups.get(story.author_id) ?? [];
    group.push(story);
    groups.set(story.author_id, group);
  }
  const ranks = new Map(playingOrder?.map((id, i) => [id, i]));
  const key = (group:T[]) => {
    if (group[0]!.author_id === self) return -1;
    if (ranks.size) return ranks.get(group[0]!.author_id) ?? ranks.size;
    return group.every(story => story.seen) ? 1 : 0;
  };
  return Array.from(groups.values(), group => group.sort((a,b) => Date.parse(a.created_at)-Date.parse(b.created_at)))
    .sort((a,b) => key(a)-key(b) || Date.parse(b.at(-1)!.created_at)-Date.parse(a.at(-1)!.created_at));
}

/** Each segment has its own receipt, including on the author's device. */
export function viewedSegments<T extends {id:string;seen:boolean}>(rows:readonly T[], seen:ReadonlySet<string>) {
  return rows.map(row => row.seen || !seen.has(row.id) ? row : {...row,seen:true});
}

/** A tap stays with this author. Only a deliberate horizontal swipe changes author. */
export function authorStep(dx: number, dy: number): 1 | -1 | 0 {
  return Math.abs(dx)>44 && Math.abs(dx)>1.4*Math.abs(dy) ? (dx>0?1:-1) : 0;
}

/** Signed audio URLs are playback-only. Post only the ID from the catalogue used. */
export function storyAudioFields(track: "dawn"|"walk"|"drift"|{id:string;startMs?:number;legacy?:boolean}|null) {
  if (!track) return {};
  if (typeof track==="string") return {soundtrack:track};
  if (track.legacy) return {musicId:track.id};
  return {songId:track.id, ...(track.startMs ? {songStartMs:track.startMs} : {})};
}

/** A pending, blocked or unknown conversation must still go through the server’s contact check. */
export function knownReplyThread(rows: readonly {id:string;user_id?:string;status:string}[] | undefined, author: string) {
  return rows?.find(row => row.user_id===author && row.status==="ACCEPTED");
}
