import { afterEach, describe, expect, it, vi } from "vitest";
import { campusNews, readAll } from "./news";

const feed = (title: string, about = "Students of the University of Benin start exams.") => `<rss><channel><item><title>${title}</title><link>https://news.example/${encodeURIComponent(title)}</link><pubDate>${new Date(Date.now() - 3_600_000).toUTCString()}</pubDate><description>${about}</description></item></channel></rss>`;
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
  const schools = [{ id: "1", name: "University of Benin", slug: "uniben" }, { id: "2", name: "Covenant University", slug: "covenant" }];
  it("asks the newspapers about each school too, and a paper without a page for a school has not failed", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url); const { hostname } = new URL(url);
      if (hostname.includes("guardian")) return new Response("no", { status: 403 });
      if (/covenant/.test(url)) return new Response("nothing here", { status: 404 });
      return new Response(/uniben/.test(url) ? feed("Hostel fees go up in January", "The new price starts next month.") : feed("Exams begin at " + hostname));
    });
    const found = await campusNews({ schools, focus: schools, days: 2, wide: true });
    expect(new URL(asked[0]!).hostname).toBe("punchng.com"); expect(asked).toEqual(expect.arrayContaining(["https://dailypost.ng/tag/uniben/feed/", "https://punchng.com/topics/uniben/feed/", "https://dailypost.ng/tag/covenant-university/feed/"]));
    // The feeds of Google and Bing are for a person's own reading, not for an app.
    expect(asked.filter((url) => /google|bing/.test(url))).toEqual([]); expect(asked.length).toBeLessThanOrEqual(22);
    expect(found.unavailable).toEqual(["The Guardian Nigeria"]); expect(found.stories.length).toBeGreaterThanOrEqual(8); expect(found.stories.every((story) => story.readable)).toBe(true);
    // The paper filed it under UNIBEN, although neither the headline nor the first lines say so.
    expect(found.stories.filter((story) => story.title.startsWith("Hostel")).map((story) => [story.source, story.schools])).toEqual([[expect.stringMatching(/Daily Post|Punch/), ["1"]]]);
  });
  it("searches the newspapers for a subject", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => { asked.push(url); return new Response(url.includes("?s=") ? feed("NELFUND opens the portal at " + new URL(url).hostname, "Loans for students.") : feed("Something else")); });
    const found = await campusNews({ query: "NELFUND loan", schools, focus: [], days: 7 });
    expect(asked).toContain("https://www.vanguardngr.com/?s=NELFUND%20loan&orderby=date&order=DESC&feed=rss2"); expect(asked.filter((url) => url.includes("?s="))).toHaveLength(4);
    expect(found.stories.map((story) => story.title).sort()).toEqual(["dailypost.ng", "punchng.com", "tribuneonlineng.com", "www.vanguardngr.com"].map((host) => "NELFUND opens the portal at " + host));
  });
});
