import { afterEach, describe, expect, it, vi } from "vitest";
import { campusNews, readAll } from "./news";

const feed = (title: string) => `<rss><channel><item><title>${title}</title><link>https://news.example/${encodeURIComponent(title)}</link><pubDate>${new Date(Date.now() - 3_600_000).toUTCString()}</pubDate><description>Students of the University of Benin start exams.</description></item></channel></rss>`;
const wait = (ms: number, signal?: AbortSignal | null) => new Promise<void>((done, stop) => { const timer = setTimeout(done, ms); signal?.addEventListener("abort", () => { clearTimeout(timer); stop(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })); }); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("the news sources", () => {
  it("lets no slow service cost the newspapers, and never opens more than five at once", async () => {
    let open = 0, most = 0; const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: { signal?: AbortSignal }) => {
      asked.push(new URL(url).hostname); most = Math.max(most, ++open);
      try {
        if (url.includes("google")) await wait(60_000, init?.signal); else await wait(5);
        if (url.includes("guardian")) return new Response("no", { status: 403 });
        return new Response(feed("News from " + new URL(url).hostname));
      } finally { open--; }
    });
    const news = (name: string, count: number) => Array.from({ length: count }, (_, index) => ({ name, url: `https://${name}.example/${index}`, readable: name !== "google" }));
    const { lists, failed } = await readAll([...news("google", 4), ...news("punch", 1), ...news("vanguard", 6), ...news("guardian", 1)], { each: 60, total: 2000 });
    expect(lists).toHaveLength(7); expect(most).toBeLessThanOrEqual(5);
    expect([...failed]).toEqual(expect.arrayContaining([["google", "no answer in time"], ["guardian", "HTTP 403"]])); expect(failed.size).toBe(2);
  });
  it("does not ask a service again that failed twice, and asks the newspapers first", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => { const host = new URL(url).hostname; asked.push(host); return host.includes("google") ? new Response("busy", { status: 503 }) : new Response(feed("Exams begin at " + host)); });
    const schools = [{ id: "1", name: "University of Benin", slug: "uniben" }], found = await campusNews({ schools, focus: schools, days: 2, wide: true });
    expect(asked[0]).toBe("punchng.com"); expect(asked.filter((host) => host.includes("google")).length).toBeLessThanOrEqual(5);
    expect(found.unavailable).toEqual(["Google News"]); expect(found.stories.length).toBeGreaterThanOrEqual(8); expect(found.stories[0]!.schools).toEqual(["1"]);
  });
});
