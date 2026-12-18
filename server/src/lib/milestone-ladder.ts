// Pure milestone arithmetic shared by the Worker and tests. No imports.

export type MilestoneMetric = "users" | "active_users" | "activity" | "website_views" | "downloads" | "waitlist";

const PEOPLE = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000];
const VOLUME = [100, 1000, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000, 2500000, 5000000, 10000000, 50000000, 100000000];

export const MILESTONE_LADDERS: Record<MilestoneMetric, number[]> = {
  users: PEOPLE,
  active_users: PEOPLE,
  waitlist: PEOPLE,
  downloads: PEOPLE,
  activity: VOLUME,
  website_views: VOLUME,
};

export function milestoneProgress(value: number, ladder: number[]) {
  const safe = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  const reached = ladder.filter((threshold) => threshold <= safe);
  const next = ladder.find((threshold) => threshold > safe) ?? null;
  const previous = reached.at(-1) ?? 0;
  const progress = next === null ? 1 : (safe - previous) / (next - previous);
  return { value: safe, reached, previous, next, remaining: next === null ? 0 : next - safe, progress: Math.max(0, Math.min(1, progress)) };
}

/** Thresholds crossed now that were not yet recorded; these are written with the detection time. */
export function newlyReached(value: number, ladder: number[], recorded: number[]) {
  const known = new Set(recorded);
  return milestoneProgress(value, ladder).reached.filter((threshold) => !known.has(threshold));
}
