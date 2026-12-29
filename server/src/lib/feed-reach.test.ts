import { describe, expect, it } from "vitest";
import { nextReachCursor, reachCursor, reachPage } from "./feed-reach";

const at = new Date(Date.now() - 60_000).toISOString(), id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const post = (n: number, score: number, creator: string, more: Record<string, unknown> = {}) => ({ id: id(n), source_user_id: creator, rank_score: score, rank_boosted: false, rank_pinned: false, rank_trend: null, title: `Post ${n}`, ...more });

describe("a page of the ranked feed", () => {
  it("never puts two posts of one person in a row while there is another", () => {
    const { posts, nextCursor } = reachPage([post(1, 9, "a"), post(2, 8, "a"), post(3, 7, "b"), post(4, 1, "c")], 4, at);
    expect(posts.map((row) => row.source_user_id)).toEqual(["a", "b", "a", "c"]);
    expect(nextCursor).toBeNull();
  });
  it("keeps boosted posts apart and private numbers inside", () => {
    const { posts } = reachPage([post(1, 9, "a", { rank_boosted: true }), post(2, 8.9, "b", { rank_boosted: true }), post(3, 5, "c"), post(4, 4, "d"), post(5, 3, "e", { rank_trend: "UP" })], 5, at);
    expect(posts[0]!.id).toBe(id(1));
    expect(posts[1]!.id).toBe(id(3));
    expect(posts.every((row) => !Object.keys(row).some((key) => key.startsWith("rank_")))).toBe(true);
    expect(posts.find((row) => row.id === id(5))!.trending).toBe(true);
  });
  it("continues from the last score", () => {
    const { nextCursor } = reachPage([post(1, 3.5, "a"), post(2, -1.25, "b"), post(3, -2, "c")], 2, at);
    expect(reachCursor(nextCursor!)).toEqual({ at, score: -1.25, id: id(2) });
    expect(nextReachCursor(at, post(7, 2, "x"))).toMatch(/^r3\.\d{13}\.2\.000000\./);
  });
  it("leaves older page links to the older order, and asks for a refresh after a day", () => {
    expect(reachCursor("2026-12-28T00:00:00.000000Z|" + id(1))).toBeNull();
    expect(() => reachCursor(`r3.${Date.now() - 2 * 86_400_000}.1.000000.${id(1)}`)).toThrow();
  });
});
