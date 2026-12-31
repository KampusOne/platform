import { publicPage } from "../routes/link-preview";
import { schoolsIn, shortNames, titleOf } from "./places";

export type Story = { title: string; source: string; url: string; published: string; summary: string; schools: string[]; readable: boolean };
export type School = { id: string; name: string; slug: string };

/** Fixed public feeds. Noah never opens an address that a page or a message gave him. */
export const feeds = [
  ["Punch", "https://punchng.com/topics/education/feed/"],
  ["Vanguard", "https://www.vanguardngr.com/category/education/feed/"],
  ["Premium Times", "https://www.premiumtimesng.com/category/education/feed"],
  ["Tribune", "https://tribuneonlineng.com/category/education/feed/"],
  ["Daily Trust", "https://dailytrust.com/category/education/feed/"],
  ["ThisDay", "https://www.thisdaylive.com/index.php/category/education/feed/"],
  ["Daily Post", "https://dailypost.ng/tag/asuu/feed/"],
  ["BusinessDay", "https://businessday.ng/category/education/feed/"],
] as const;
/** The Guardian and The Nation are not in the list, because they refuse every request that comes from a server. */
export const newsSources = [...new Set(feeds.map(([name]) => name))];
/**
 * The newspapers answer for one school and for one subject too, because WordPress gives every tag and every search a feed of its own.
 * Google News and Bing are not asked: their terms allow those feeds only for a person's own reading, and Google refused our server.
 */
const tagged: [string, (tag: string) => string][] = [["Daily Post", (tag) => `https://dailypost.ng/tag/${tag}/feed/`], ["Punch", (tag) => `https://punchng.com/topics/${tag}/feed/`]];
const searched: [string, string][] = [["Daily Post", "https://dailypost.ng/"], ["Punch", "https://punchng.com/"], ["Vanguard", "https://www.vanguardngr.com/"], ["Tribune", "https://tribuneonlineng.com/"]];
/** "uniben", or "covenant-university" for a school without a short name. */
export const tagOf = (school: School) => (shortNames(school)[0] ?? titleOf(school)).normalize("NFKD").toLowerCase().replace(/[^a-z\d]+/g, "-").replace(/^-|-$/g, "");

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

type Found = Omit<Story, "schools"> & { /** The newspaper itself filed the story under this school. */ school?: string | undefined };
type Source = { name: string; url: string; readable: boolean; /** A page for one school. A paper without one has no news about it, which is no fault. */ school?: string };
/**
 * Reads many feeds, five at a time. A Worker holds six connections at most and lets the others wait, so a clock that starts for
 * all of them together runs out while they queue: on 30 December slow answers of one search service cost every newspaper.
 * Now each one gets its own time once it begins, and a service that fails twice is not asked again.
 */
export async function readAll(sources: Source[], limits: { each: number; total: number }): Promise<{ lists: Found[][]; failed: Map<string, string> }> {
  const lists: Found[][] = [], failed = new Map<string, string>(), faults = new Map<string, number>(), good = new Set<string>(), end = Date.now() + limits.total;
  let next = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (next < sources.length) {
      const source = sources[next++]!, left = end - Date.now();
      if ((faults.get(source.name) ?? 0) >= 2 && !good.has(source.name)) continue;
      if (left < 800) { if (!good.has(source.name)) failed.set(source.name, failed.get(source.name) ?? "no time left"); continue; }
      try { lists.push(parseFeed(await read(source.url, Math.min(limits.each, left)), source.name, source.readable).map((story) => (source.school ? { ...story, school: source.school } : story))); good.add(source.name); failed.delete(source.name); }
      catch (error) {
        if (source.school && error instanceof Error && error.message === "HTTP 404") continue;
        faults.set(source.name, (faults.get(source.name) ?? 0) + 1); if (!good.has(source.name)) failed.set(source.name, error instanceof Error ? (/timeout|abort/i.test(error.name + error.message) ? "no answer in time" : error.message.slice(0, 60)) : "unknown"); }
    }
  }));
  if (failed.size) console.warn(JSON.stringify({ level: "warn", event: "news.sources_failed", reasons: Object.fromEntries(failed) }));
  return { lists, failed };
}
/** Recent campus news from public feeds. One unavailable source never hides the others. */
export async function campusNews(options: { query?: string | undefined; schools: School[]; focus: School[]; days: number; /** The newsroom looks at the whole country and at the schools with most students in one go. */ wide?: boolean }) {
  const { focus, days, query } = options, topic = query?.trim();
  const sources: Source[] = [
    ...feeds.map(([name, url]) => ({ name, url, readable: true })),
    // A Worker may make fifty calls in a run, so not every paper is asked about every school.
    ...focus.slice(0, options.wide ? 6 : topic ? 2 : 4).flatMap((school) => tagged.map(([name, page]) => ({ name, url: page(tagOf(school)), readable: true, school: school.id }))),
    ...(topic ? searched.map(([name, home]) => ({ name, url: `${home}?s=${encodeURIComponent(topic)}&orderby=date&order=DESC&feed=rss2`, readable: true })) : []),
  ];
  const { lists, failed } = await readAll(sources, options.wide ? { each: 9000, total: 45_000 } : { each: 6000, total: 14_000 });
  const oldest = Date.now() - days * 86_400_000, seen = new Set<string>(), wanted = new Set(focus.map((school) => school.id)), terms = topic ? words(topic).trim().split(" ").filter((term) => term.length > 3) : [];
  // The same story often comes twice. The version that the paper filed under a school is kept.
  const stories = lists.flat().sort((a, b) => Number(Boolean(b.school)) - Number(Boolean(a.school))).filter((story) => Date.parse(story.published) >= oldest && Date.parse(story.published) <= Date.now() + 3_600_000)
    .map(({ school, ...story }): Story => { const named = schoolsIn(story.title + " " + story.summary, options.schools); return { ...story, schools: named.length || !school ? named : [school] }; })
    .filter((story) => {
      const key = words(story.title).replace(/ /g, "").slice(0, 60);
      if (seen.has(key)) return false;
      if (wanted.size && !options.wide && !story.schools.some((school) => wanted.has(school))) return false;
      if (!wanted.size && terms.length && story.readable && !terms.some((term) => words(story.title + " " + story.summary).includes(" " + term))) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.published.localeCompare(a.published));
  return { stories: stories.slice(0, options.wide ? 60 : 14), checked: new Set(sources.map((source) => source.name)).size - failed.size, unavailable: [...failed.keys()] };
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
