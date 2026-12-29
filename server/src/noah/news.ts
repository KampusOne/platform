import { publicPage } from "../routes/link-preview";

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
/** Nicknames that are not the initials of the official name. */
const nicknames: [RegExp, string[]][] = [
  [/university of benin\b/i, ["uniben"]], [/university of lagos\b/i, ["unilag"]], [/university of ibadan\b/i, ["unibadan", "u i"]], [/obafemi awolowo university\b/i, ["oau"]],
  [/university of nigeria\b/i, ["unn", "nsukka"]], [/ahmadu bello university\b/i, ["abu zaria"]], [/university of ilorin\b/i, ["unilorin"]], [/university of port harcourt\b/i, ["uniport"]],
  [/lagos state university\b(?!.*(science|education))/i, ["lasu"]], [/federal university of technology,? akure/i, ["futa"]], [/federal university of technology,? owerri/i, ["futo"]], [/federal university of technology,? minna/i, ["futminna"]],
  [/university of abuja\b/i, ["uniabuja"]], [/university of calabar\b/i, ["unical"]], [/university of uyo\b/i, ["uniuyo"]], [/university of jos\b/i, ["unijos"]], [/bayero university\b/i, ["buk"]], [/nnamdi azikiwe university\b/i, ["unizik"]],
  [/ambrose alli university\b/i, ["aau ekpoma"]], [/delta state university\b/i, ["delsu"]], [/covenant university\b/i, ["covenant university"]], [/babcock university\b/i, ["babcock"]],
];
export function matchSchools(text: string, schools: School[]) {
  const content = words(text);
  return schools.filter((school) => {
    const names = [school.name.split(",")[0]!, ...nicknames.filter(([name]) => name.test(school.name)).flatMap(([, short]) => short)];
    return names.some((name) => words(name).trim().length > 2 && content.includes(words(name)));
  }).map((school) => school.id);
}

async function read(url: string, timeout = 7000) {
  const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; KampusOneNews/1.0; +https://kampusone.app)", Accept: "application/rss+xml, application/xml, text/html;q=0.8" }, redirect: "follow", signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.text();
}

/** Recent campus news from public feeds. One unavailable source never hides the others. */
export async function campusNews(options: { query?: string | undefined; schools: School[]; focus: School[]; days: number }) {
  const { focus, days, query } = options, topic = query?.trim();
  const names = focus.slice(0, 4).map((school) => { const short = nicknames.find(([name]) => name.test(school.name))?.[1][0]; return '"' + school.name.split(",")[0] + '"' + (short ? " OR " + short.toUpperCase() : ""); });
  const queries = topic ? [names.length ? "(" + names.join(" OR ") + ") " + topic : "Nigeria university " + topic] : names.length ? names : ["Nigerian university students", "ASUU OR NELFUND OR JAMB OR NUC university"];
  const sources = [
    ...queries.flatMap((text) => [{ name: "Google News", url: search(text, days), readable: false }, { name: "Bing News", url: bing(text), readable: false }]),
    ...feeds.map(([name, url]) => ({ name, url, readable: true })),
  ];
  const failed: string[] = [];
  const lists = await Promise.all(sources.map((source) => read(source.url).then((xml) => parseFeed(xml, source.name, source.readable)).catch(() => { failed.push(source.name); return []; })));
  const oldest = Date.now() - days * 86_400_000, seen = new Set<string>(), wanted = new Set(focus.map((school) => school.id)), terms = topic ? words(topic).trim().split(" ").filter((term) => term.length > 3) : [];
  const stories = lists.flat().filter((story) => Date.parse(story.published) >= oldest && Date.parse(story.published) <= Date.now() + 3_600_000)
    .map((story): Story => ({ ...story, schools: matchSchools(story.title + " " + story.summary, options.schools) }))
    .filter((story) => {
      const key = words(story.title).replace(/ /g, "").slice(0, 60);
      if (seen.has(key)) return false;
      if (wanted.size && !story.schools.some((school) => wanted.has(school))) return false;
      if (!wanted.size && terms.length && story.readable && !terms.some((term) => words(story.title + " " + story.summary).includes(" " + term))) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => Number(b.readable) - Number(a.readable) || b.published.localeCompare(a.published));
  // Newest first, but keep a readable source ahead of the same day's search result.
  return { stories: stories.sort((a, b) => b.published.slice(0, 10).localeCompare(a.published.slice(0, 10)) || Number(b.readable) - Number(a.readable)).slice(0, 14), checked: sources.length - failed.length, unavailable: [...new Set(failed)] };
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
