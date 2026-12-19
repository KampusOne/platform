/**
 * Reorder only a complete, already-authorized page. Advancing from the last
 * chronological candidate (not its displayed position) preserves keyset paging
 * when engagement changes between requests. No global scan or extra round trip.
 */
type Candidate = Record<string, unknown>;
const count = (v: unknown) => Math.max(0, Math.min(10000, Number(v) || 0));

export function rankFeedPage<T extends Candidate>(rows: readonly T[], now: number) {
  const candidates = rows.map((row) => {
    const published = Date.parse(String(row.published_at));
    const hours = Number.isFinite(published) ? Math.max(0, now - published) / 3600000 : 720;
    const followed = row.rank_followed === true;
    const discover = !followed && !row.can_delete && !!row.source_user_id;
    const author = String(row.source_user_id || row.source_name || row.id);
    // A handful of meaningful replies can compete with raw popularity.
    const engagement = count(row.like_count) + 2 * count(row.comment_count) + 3 * count(row.repost_count);
    const score = Math.min(4, Math.log1p(engagement) * 0.96)
      + (followed ? 1.65 : 0)
      + (row.urgent && hours < 24 ? 10 : 0)
      - (row.rank_seen ? 1.1 : 0)
      - Math.log1p(hours / 4) * 1.55;
    return { row, score, author, discover };
  });
  const result: T[] = [];
  const appearances = new Map<string, number>();
  let last = "";
  let lastDiscovery = -1;
  while (candidates.length) {
    let best = 0, top = -Infinity;
    for (let i = 0; i < candidates.length; i++) {
      const entry = candidates[i]!;
      const exposure = appearances.get(entry.author) || 0;
      const value = entry.score - 0.6 * exposure - (last === entry.author ? 2 : 0)
        + (entry.discover && result.length - lastDiscovery >= 4 ? 3 : 0);
      // Keep the SQL timestamp/UUID order for ties.
      if (value > top) { best = i; top = value; }
    }
    const chosen = candidates.splice(best, 1)[0]!;
    if (chosen.discover) lastDiscovery = result.length;
    last = chosen.author;
    appearances.set(last, (appearances.get(last) || 0) + 1);
    result.push(chosen.row);
  }
  return result;
}
