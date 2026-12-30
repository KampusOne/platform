import { publicPage } from "../routes/link-preview";
import { schoolsIn, titleOf } from "./places";

export type Story = { title: string; source: string; url: string; published: string; summary: string; schools: string[]; readable: boolean };
export type School = { id: string; name: string; slug: string };

/** Fixed public feeds. Noah never opens an address that a page or a message gave him. */
const feeds = [
  ["Punch", "https://punchng.com/topics/education/feed/"],
  ["Vanguard", "https://www.vanguardngr.com/category/education/feed/"],
  ["Premium Times", "https://www.premiumtimesng.com/category/education/feed"],
  ["The Guardian Nigeria", "https://guardian.ng/category/features/education/feed/"],
  ["Tribune", "https://tribuneonlineng.com/category/education/feed/"],
  ["Daily Trust", "https://dailytrust.com/category/education/feed/"],
  ["ThisDay", "https://www.thisdaylive.com/index.php/category/education/feed/"],
  ["Daily Post", "https://dailypost.ng/tag/asuu/feed/"],
] as const;
const search = (query: string, days: number) => "https://news.google.com/rss/search?q=" + encodeURIComponent(query + " when:" + days + "d") + "&hl=en-NG&gl=NG&ceid=NG:en";
const bing = (query: string) => "https://www.bing.com/news/search?q=" + encodeURIComponent(query) + "&format=rss&setmkt=en-NG";

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#8217": "’", "#8216": "‘", "#8220": "“", "#8221": "”", "#8211": "–", "#8212": "—", "#8230": "…" };
export const plain = (value: string) => value
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ")
  .replace(/&(#?\w+);/g, (whole, name: string) => entities[name] ?? (/^#\d+$/.test(name) ? String.fromCodePoint(Math.min(0x10ffff, Number(name.slice(1)))) : /^#x[0-9a-f]+$/i.test(name) ? String.fromCodePoint(Math.min(0x10ffff, parseInt(name.slice(2), 16))) : whole))
  .replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const field = (item: string, name: string) => new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i").exec(item)?.[1] ?? "";

export function parseFeed(xml: string, name: string, readable: boolean): Omit<Story, "schools">[] {
  return [...xml.slice(0, 900_000).matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].slice(0, 40).flatMap(([item]) => {
    const published = Date.parse(plain(field(item, "pubDate"))), url = plain(field(item, "link")), source = plain(field(item, "source")) || name;
    let title = plain(field(item, "title"));
    if (title.endsWith(" - " + source)) title = title.slice(0, -(source.length + 3));
    if (!title || !/^https?:\/\//.test(url) || !Number.isFinite(published)) return [];
    const summary = plain(plain(field(item, "description"))).slice(0, 400);
    return [{ title: title.slice(0, 220), source: source.slice(0, 60), url: url.replace(/^http:/, "https:"), published: new Date(published).toISOString(), summary: summary.startsWith(title) ? "" : summary, readable }];
  });
}

const words = (value: string) => " " + value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim() + " ";

async function read(url: string, timeout = 7000) {
  const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; KampusOneNews/1.0; +https://kampusone.app)", Accept: "application/rss+xml, application/xml, text/html;q=0.8" }, redirect: "follow", signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.text();
}

type Source = { name: string; url: string; readable: boolean };
/**
 * Reads many feeds, five at a time. A Worker holds six connections at most and lets the others wait, so a clock that starts for
 * all of them together runs out while they queue: on 30 December slow answers of one search service cost every newspaper.
 * Now each one gets its own time once it begins, the newspapers go first, and a service that fails twice is not asked again.
 */
export async function readAll(sources: Source[], limits: { each: number; total: number }): Promise<{ lists: Omit<Story, "schools">[][]; failed: Map<string, string> }> {
  const lists: Omit<Story, "schools">[][] = [], failed = new Map<string, string>(), faults = new Map<string, number>(), good = new Set<string>(), end = Date.now() + limits.total;
  let next = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (next < sources.length) {
      const source = sources[next++]!, left = end - Date.now();
      if ((faults.get(source.name) ?? 0) >= 2 && !good.has(source.name)) continue;
      if (left < 800) { if (!good.has(source.name)) failed.set(source.name, failed.get(source.name) ?? "no time left"); continue; }
      try { lists.push(parseFeed(await read(source.url, Math.min(limits.each, left)), source.name, source.readable)); good.add(source.name); failed.delete(source.name); }
      catch (error) { faults.set(source.name, (faults.get(source.name) ?? 0) + 1); if (!good.has(source.name)) failed.set(source.name, error instanceof Error ? (/timeout|abort/i.test(error.name + error.message) ? "no answer in time" : error.message.slice(0, 60)) : "unknown"); }
    }
  }));
  if (failed.size) console.warn(JSON.stringify({ level: "warn", event: "news.sources_failed", reasons: Object.fromEntries(failed) }));
  return { lists, failed };
}
/** Recent campus news from public feeds. One unavailable source never hides the others. */
export async function campusNews(options: { query?: string | undefined; schools: School[]; focus: School[]; days: number; /** The newsroom looks at the whole country and at the schools with most students in one go. */ wide?: boolean }) {
  const { focus, days, query } = options, topic = query?.trim();
  const names = focus.slice(0, options.wide ? 8 : 4).map((school) => '"' + titleOf(school).replace(",", "") + '"');
  const national = ["Nigerian university students", "ASUU OR NELFUND OR JAMB OR NUC university", "polytechnic OR \"college of education\" students Nigeria", "university resumption OR matriculation OR convocation OR \"school fees\" Nigeria"];
  const queries = options.wide ? [...national, ...names] : topic ? [names.length ? "(" + names.join(" OR ") + ") " + topic : "Nigeria university " + topic] : names.length ? names : ["Nigerian university students", "ASUU OR NELFUND OR JAMB OR NUC university"];
  const sources: Source[] = [
    ...feeds.map(([name, url]) => ({ name, url, readable: true })),
    // One search service for each question is enough when there are many of them. A Worker may make fifty calls in a run.
    ...queries.flatMap((text, index) => [...(options.wide && index > 3 ? [] : [{ name: "Bing News", url: bing(text), readable: false }]), { name: "Google News", url: search(text, days), readable: false }]),
  ];
  const { lists, failed } = await readAll(sources, options.wide ? { each: 9000, total: 45_000 } : { each: 6000, total: 14_000 });
  const oldest = Date.now() - days * 86_400_000, seen = new Set<string>(), wanted = new Set(focus.map((school) => school.id)), terms = topic ? words(topic).trim().split(" ").filter((term) => term.length > 3) : [];
  // The same story often comes twice. The version that can be read in full is kept.
  const stories = lists.flat().sort((a, b) => Number(b.readable) - Number(a.readable)).filter((story) => Date.parse(story.published) >= oldest && Date.parse(story.published) <= Date.now() + 3_600_000)
    .map((story): Story => ({ ...story, schools: schoolsIn(story.title + " " + story.summary, options.schools) }))
    .filter((story) => {
      const key = words(story.title).replace(/ /g, "").slice(0, 60);
      if (seen.has(key)) return false;
      if (wanted.size && !options.wide && !story.schools.some((school) => wanted.has(school))) return false;
      if (!wanted.size && terms.length && story.readable && !terms.some((term) => words(story.title + " " + story.summary).includes(" " + term))) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => Number(b.readable) - Number(a.readable) || b.published.localeCompare(a.published));
  // Newest first, but keep a readable source ahead of the same day's search result.
  return { stories: stories.sort((a, b) => b.published.slice(0, 10).localeCompare(a.published.slice(0, 10)) || Number(b.readable) - Number(a.readable)).slice(0, options.wide ? 60 : 14), checked: new Set(sources.map((source) => source.name)).size - failed.size, unavailable: [...failed.keys()] };
}

/** The facts of one article, so a post can be written from them in new words. */
export async function readStory(url: string) {
  const page = publicPage(url);
  if (!page || !feeds.some(([, feed]) => new URL(feed).hostname.replace(/^www\./, "") === page.hostname.replace(/^www\./, ""))) return null;
  const html = (await read(page.href)).slice(0, 700_000);
  const article = /<article[\s\S]*?<\/article>/i.exec(html)?.[0] ?? html;
  const paragraphs = [...article.matchAll(/<p[\s>][\s\S]*?<\/p>/gi)].map(([part]) => plain(part)).filter((part) => part.length > 50 && !/cookie|subscribe|copyright|all rights reserved|whatsapp|follow us/i.test(part));
  return paragraphs.join("\n").slice(0, 3500) || null;
}
