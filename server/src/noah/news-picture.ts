import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "../lib/database";
import { imageProcessingToken, newsCardAudience } from "../lib/image-processing-auth";
import { shortNames, stateOf, titleOf, type Place } from "./places";

/** Drawn scenes for news without a photo. The portal holds the drawings, in six colour moods and endless small variations. */
export const drawings = ["gate", "lecture", "exam", "calendar", "court", "money", "protest", "vote", "sport", "health", "power", "rain", "transport", "hostel", "books", "tech", "market", "food", "stage", "graduation", "work", "science", "farm", "security", "admission", "news"] as const;
export type Drawing = (typeof drawings)[number];
export type Picture = { kind: "DRAWING" | "PHOTO" | "OWN" | "NONE"; topic?: Drawing; seed?: number; photo?: string; credit?: string; problem?: string };

/** The first pattern that fits decides, from the special to the general. */
const themes: [Drawing, RegExp][] = [
  ["court", /\bcourt|judge|tribunal|lawsuit|\bsue[sd]?\b|legal|law school|\blaw\b|convict|jail|EFCC|ICPC/i], ["protest", /strike|protest|boycott|shut ?down|picket|ultimatum|\bASUU\b|\bNASU\b|\bSSANU\b/i], ["vote", /\belection|\bvote|SUG|student union|\bNANS\b|president-elect/i],
  ["money", /loan|NELFUND|bursary|scholarship|\bfees?\b|tuition|grant|stipend|salar|fund|₦|naira|allowance|TETFUND/i], ["exam", /\bexam|JAMB|UTME|WAEC|NECO|result|CBT|\btest\b|post-?UTME/i], ["graduation", /convocation|graduat|first[- ]class|graduand|degree/i],
  ["admission", /admission|matriculat|cut-?off|fresher|new students|screening/i], ["calendar", /resum|calendar|holiday|break\b|semester|session|date/i], ["health", /health|hospital|outbreak|cholera|lassa|medical|nurs|doctor|clinic/i], ["security", /secur|kidnap|robber|cult|attack|safety|police|gunmen|scam|fraud/i],
  ["power", /electric|power supply|blackout|solar|light\b/i], ["hostel", /hostel|accommodation|rent\b|lodge/i], ["transport", /transport|shuttle|bus\b|road|accident|fuel/i], ["rain", /flood|rain|storm|weather/i], ["sport", /sport|football|NUGA|games\b|athlet|\bcup\b|medal/i],
  ["tech", /tech|innovation|robot|software|\bAI\b|app\b|startup|hackathon|internet|digital/i], ["science", /research|scien|laborator|discover|professor/i], ["farm", /agricultur|farm|crop/i], ["work", /\bjobs?\b|career|intern|NYSC|corps member|employ|SIWES/i],
  ["stage", /concert|festival|cultur|music|pageant|award|show\b/i], ["food", /food|cafeteria|meal/i], ["books", /library|book|reading/i], ["market", /market|business|entrepreneur|trade/i], ["lecture", /lectur|course|programme|curriculum|faculty|department|teach|NUC\b|accredit/i], ["gate", /campus|universit|polytechnic|college/i],
];
export const drawingFor = (text: string): Drawing => themes.find(([, pattern]) => pattern.test(text))?.[0] ?? "news";

type Found = { title: string; url: string; page: string; credit: string; points: number };
const plain = (value: string) => value.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const agent = "KampusOneNews/1.0 (https://kampusone.app; support@kampusone.app)";
type Page = { title?: string; imageinfo?: { thumburl?: string; width?: number; height?: number; mime?: string; descriptionurl?: string; extmetadata?: Record<string, { value?: string }> }[] };

/** Free photos of a school from Wikimedia Commons, the main gate first. Only licences that allow this use, always with the photographer's name. */
export function rankPhotos(pages: Page[], school: Place): Found[] {
  const name = titleOf(school).split(",")[0]!.toLowerCase(), codes = shortNames(school).filter((code) => code.length > 4).map((code) => code.toLowerCase()), state = stateOf(school.name)?.toLowerCase();
  return pages.flatMap((page): Found[] => {
    const info = page.imageinfo?.[0], title = (page.title ?? "").replace(/^File:/, "").replace(/\.\w+$/, ""), about = (title + " " + plain(info?.extmetadata?.ImageDescription?.value ?? "")).toLowerCase(), licence = plain(info?.extmetadata?.LicenseShortName?.value ?? "");
    if (!info?.thumburl || !/^image\/(jpeg|png|webp)$/.test(info.mime ?? "") || (info.width ?? 0) < 900 || (info.width ?? 0) < (info.height ?? 0)) return [];
    if (!/^(?:cc0|cc by(?:-sa)? \d|public domain|pd)/i.test(licence)) return [];
    if (!about.includes(name) && !codes.some((code) => about.includes(code))) return [];
    // "University of Benin" also has photos of places that only lie on its campus, and a namesake in another country.
    if (/logo|\bmap\b|crest|seal|portrait|\bbenin republic|abomey|cotonou|diagram|chart/i.test(about)) return [];
    const points = (/main gate|main entrance/.test(about) ? 8 : /\bgate\b|entrance/.test(about) ? 5 : /senate building|administrative|admin block/.test(about) ? 4 : /campus|library|faculty|building|auditorium|tower/.test(about) ? 2 : 0) - (/church|mosque|chapel|hospital|convocation|students|meeting|workshop|conference|statue|burial|people/.test(title.toLowerCase()) ? 9 : 0) + (state && about.includes(state) ? 1 : 0);
    if (points < 2) return [];
    const artist = plain(info.extmetadata?.Artist?.value ?? "").slice(0, 60) || "Unknown";
    return [{ title, url: info.thumburl.split("?")[0]!, page: (info.descriptionurl ?? "").split("?")[0]!, credit: `Photo: ${artist}, ${licence}, Wikimedia Commons`, points }];
  }).sort((a, b) => b.points - a.points || a.title.length - b.title.length).slice(0, 6);
}
export async function searchPhotos(school: Place): Promise<Found[]> {
  const ask = async (words: string) => {
    const address = "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=" + encodeURIComponent(words) + "&gsrnamespace=6&gsrlimit=20&prop=imageinfo&iiprop=url%7Cextmetadata%7Csize%7Cmime&iiurlwidth=1280&iiextmetadatafilter=LicenseShortName%7CArtist%7CImageDescription&format=json&formatversion=2";
    const response = await fetch(address, { headers: { "User-Agent": agent, Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("COMMONS_" + response.status);
    const answer = (await response.json()) as { query?: { pages?: Page[] }; error?: { code?: string } };
    if (answer.error) throw new Error("COMMONS_" + (answer.error.code ?? "ERROR"));
    return rankPhotos(answer.query?.pages ?? [], school);
  };
  const name = titleOf(school).replace(",", ""), gate = await ask(name + " main gate");
  return gate.length ? gate : ask(name + " Nigeria campus");
}
/** The photo that stands for a school. The first search is kept, also when it found nothing, and tried again after two months. */
export async function schoolPhoto(env: Bindings, school: Place): Promise<{ url: string; credit: string } | null> {
  const db = database(env), had = firstRow(await db.execute<{ image_url: string | null; credit: string; fresh: boolean; chosen: boolean }>(sql`select image_url,credit,checked_at>now()-interval '60 days' fresh,chosen_by is not null chosen from app_private.school_photos where school_id=${school.id}::uuid`));
  if (had && (had.image_url || had.fresh || had.chosen)) return had.image_url ? { url: had.image_url, credit: had.credit } : null;
  const found = await searchPhotos(school).catch((error) => { console.warn(JSON.stringify({ level: "warn", event: "news.photo_search_failed", reason: error instanceof Error ? error.message.slice(0, 60) : "unknown" })); return null; });
  if (!found) return null;
  const best = found[0];
  await db.execute(sql`insert into app_private.school_photos(school_id,image_url,credit,page_url) values(${school.id}::uuid,${best?.url ?? null},${best?.credit ?? ""},${best?.page ?? null}) on conflict(school_id) do update set image_url=excluded.image_url,credit=excluded.credit,page_url=excluded.page_url,checked_at=now() where app_private.school_photos.chosen_by is null`);
  return best ? { url: best.url, credit: best.credit } : null;
}

export const cardURL = "https://agents.kampusone.app/internal-processing/news-card";
/** Asks the portal to draw the card, keeps it beside the pictures of posts, and returns its address. */
export async function drawCard(env: Bindings, owner: string, card: { headline: string; school: string; topic: Drawing; seed: number; photo?: string | undefined; credit?: string | undefined }): Promise<string> {
  if (!env.JWT_SECRET || !env.MEDIA_BUCKET) throw new Error("CARD_NOT_CONFIGURED");
  const body = JSON.stringify(card), token = await imageProcessingToken(env.JWT_SECRET, body, newsCardAudience);
  const response = await fetch(cardURL, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(25_000), headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body });
  if (!response.ok || !/^image\/jpeg/.test(response.headers.get("content-type") ?? "")) throw new Error("CARD_" + response.status);
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength < 5_000 || bytes.byteLength > 3_000_000) throw new Error("CARD_SIZE");
  return keepPicture(env, owner, bytes, "image/jpeg", "campus-news.jpg");
}
/** Keeps a picture beside the pictures of posts and returns its address. Whoever has the address can open it. */
export async function keepPicture(env: Bindings, owner: string, bytes: ArrayBuffer | Uint8Array, type: "image/jpeg" | "image/png", name: string): Promise<string> {
  const store = env.MEDIA_BUCKET; if (!store) throw new Error("NO_MEDIA_BUCKET");
  const id = crypto.randomUUID(), key = `${owner}/post/${id}`;
  await store.put(key, bytes, { httpMetadata: { contentType: type } });
  try {
    await database(env).execute(sql`insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) select ${id}::uuid,p.user_id,p.university_id,'post',${key},${type},${bytes.byteLength},${name} from public.profiles p where p.user_id=${owner}::uuid`);
  } catch (error) { await store.delete(key); throw error; }
  return (env.PUBLIC_API_ORIGIN ?? "https://platformp.divine-haze-54eb.workers.dev").replace(/\/$/, "") + "/v1/media/" + id;
}
