import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "./database";
import { imageProcessingToken, yearCardAudience } from "./image-processing-auth";
import { sha256 } from "./security";

/** The subject of a question to Kira. Only its name and a number are kept for the yearly summary, never the question. */
const subjects: [string, RegExp][] = [
  ["Mathematics", /\bmath|calculus|algebra|integrat(?:e|ion)|differentia(?:l|te|tion)|matri(?:x|ces)|equation|trigonomet|logarithm|probabilit|geometry\b/i], ["Statistics", /statistic|standard deviation|regression|variance|hypothesis test|\bmean and\b/i],
  ["Chemistry", /chemi|\bmole(?:s|cule|cular)?\b|titrat|periodic table|organic|\bacids?\b|\bbases?\b.*\bacid|stoichio|electroly|hydrocarbon/i], ["Physics", /physics|newton|velocity|acceleration|momentum|thermodynamic|electromagnet|optics|\bforce\b|circuit|quantum/i],
  ["Biology", /biolog|\bcells?\b|photosynthesis|genetic|\bdna\b|ecosystem|taxonom|botan|zoolog|evolution/i], ["Anatomy and medicine", /anatom|physiolog|medicin|pharmaco|patholog|clinical|surgery|patient|diagnos|histolog/i], ["Nursing", /nursing|midwif/i], ["Biochemistry", /biochem|enzyme|metabol|glycolysis|protein synthesis/i], ["Microbiology", /microbio|bacteri|virus|fung(?:i|us)|parasit/i],
  ["Programming", /\bcod(?:e|ing)\b|program(?:ming|mer)|python|javascript|java\b|\bc\+\+|algorithm|data structure|\bhtml\b|software|database|\bsql\b/i], ["Computer science", /computer|operating system|network(?:s|ing)|cyber|artificial intelligence|machine learning/i],
  ["Economics", /econom|demand and supply|inflation|elasticit|\bgdp\b|market structure/i], ["Accounting", /accounting|balance sheet|ledger|debit|depreciation|audit(?:ing|or)?\b|trial balance/i], ["Business", /business|management|marketing|entrepreneur|human resource/i], ["Finance", /finance|banking|investment|interest rate|capital budgeting/i],
  ["Law", /\blegal\b|constitutional|\btorts?\b|jurispruden|\bcourts?\b|\b(?:contract|criminal|company|commercial|nigerian|international|customary|family|land|administrative|constitutional) law\b|\blaw of (?:contract|torts?|evidence|equity|crime)\b|\blaw (?:students?|school|faculty|exams?|courses?)\b/i], ["Political science", /politic|democra|government|federalis|international relations/i], ["Sociology", /sociolog|social stratif|culture\b/i], ["Psychology", /psycholog|behaviou?r|cognit|freud|piaget/i],
  ["History", /histor|colonial|civil war|independence|empire/i], ["Philosophy and logic", /philosoph|\blogic\b|ethics|plato|aristotle/i], ["English", /\benglish\b|essay|grammar|literature|poem|poetry|comprehension|novel\b/i], ["French", /\bfrench\b/i], ["Nigerian languages", /\byoruba\b|\bigbo\b|\bhausa\b|\bedo language\b/i], ["Religious studies", /religio|bible|quran|islamic|christian/i],
  ["Engineering", /engineer|mechanic(?:s|al)|structur(?:al|es)|fluid|material science|welding|\bcad\b/i], ["Electrical engineering", /transistor|semiconductor|electronics|power system|signals?\b.*system/i], ["Architecture and building", /architect|quantity survey|building construction|urban planning/i], ["Agriculture", /agricult|crop|soil|livestock|fisher|agronom/i],
  ["Geography", /geograph|climate|weather|\bmaps?\b|population density/i], ["Geology", /geolog|\brocks?\b|mineral|petroleum/i], ["Mass communication", /journalis|mass comm|broadcast|public relations|media law/i], ["Education", /pedagog|curriculum|teaching method|classroom/i], ["General studies", /\bgst\b|\bges\b|use of english|peace and conflict/i], ["Exam preparation", /past question|exam|revision|quiz me|\btest\b/i],
];
export function subjectsOf(text: string): string[] {
  const words = text.slice(0, 1200), codes = [...new Set([...words.matchAll(/\b([A-Z]{3})\s?-?(\d{3})\b/g)].map((found) => found[1] + " " + found[2]))].slice(0, 1), named = subjects.filter(([, pattern]) => pattern.test(words)).map(([name]) => name);
  // "Exam preparation" says something only when the question names no subject.
  const real = named.filter((name) => name !== "Exam preparation");
  return [...codes, ...(real.length ? real : named).slice(0, 2)];
}
type Asked = { user_id: string; prompt: string | null; at: string; year: number };
/** How many people read a post in the year that is told. Everybody's summary compares with this number, so it is counted once a day. */
export const countReaders = (env: Bindings, year = yearNow().year) => database(env).execute(sql`update app_private.year_counting set readers=(select count(*)::int from public.users u where exists(select 1 from public.feed_post_views v
    where v.user_id=u.id and v.first_viewed_at>=make_timestamptz(${year},1,1,0,0,0,'Africa/Lagos') and v.first_viewed_at<make_timestamptz(${year + 1},1,1,0,0,0,'Africa/Lagos'))),readers_year=${year},readers_at=now()
  where singleton and (readers_year is distinct from ${year} or readers_at is null or readers_at<now()-interval '20 hours')`);
/** Counts the questions of the last hours. It reads each question once, long before the question itself is deleted. */
export async function countTopics(env: Bindings) {
  const db = database(env), rows = (await db.execute<Asked>(sql`select r.user_id,left(r.result->>'prompt',1200) prompt,r.created_at::text at,extract(year from r.created_at at time zone 'Africa/Lagos')::int as year from app_private.ai_requests r
    where r.created_at>(select counted_until from app_private.year_counting) and r.created_at<now()-interval '3 minutes' and r.mode in ('study','explanation','quiz','notes','summary') order by r.created_at limit 1500`)).rows;
  if (!rows.length) return 0;
  const counts = new Map<string, { user_id: string; year: number; topic: string; questions: number }>();
  for (const row of rows) for (const topic of subjectsOf(row.prompt ?? "")) { const key = row.user_id + row.year + topic, had = counts.get(key); if (had) had.questions++; else counts.set(key, { user_id: row.user_id, year: row.year, topic, questions: 1 }); }
  await db.execute(sql`with counted as (
      insert into app_private.year_topics as t(user_id,year,topic,questions) select x.user_id,x.year,x.topic,x.questions from jsonb_to_recordset(${JSON.stringify([...counts.values()])}::jsonb) x(user_id uuid,year smallint,topic text,questions int)
        where not exists(select 1 from app_private.year_choices c where c.user_id=x.user_id and c.off) and exists(select 1 from public.users u where u.id=x.user_id and u.deleted_at is null) on conflict(user_id,year,topic) do update set questions=t.questions+excluded.questions returning 1)
    update app_private.year_counting set counted_until=${rows.at(-1)!.at}::timestamptz where singleton and (select count(*) from counted)>=0`);
  return rows.length;
}

export type Year = { year: number; activeDays: number; longestRun: { days: number; from: string; to: string } | null; minutes: number; busiestHour: number | null; busiestMonth: number | null; posts: number; viewers: number; campusViewers: number; likesReceived: number; commentsReceived: number; bestPost: { id: string; title: string; likes: number; views: number } | null; postsSeen: number; favourite: { id: string; name: string; username: string | null; photo: string | null; times: number } | null; questions: number; quizzes: number; audioLessons: number; topics: { name: string; questions: number }[]; lessonsWatched: number; newFollowers: number; orders: number; foundPadi: boolean; joined: string | null };
/** The year that is told now: this one from the middle of December, last one until the end of January. */
export function yearNow(now = Date.now()) {
  const clock = new Date(now + 3_600_000), month = clock.getUTCMonth(), day = clock.getUTCDate(), year = clock.getUTCFullYear();
  return month === 11 && day >= 15 ? { year, open: true } : month === 0 ? { year: year - 1, open: true } : { year, open: false };
}
export async function yearOf(env: Bindings, userId: string, year: number) {
  const row = firstRow(await database(env).execute<{ off: boolean; opened: boolean; summary: Year | null }>(sql`select coalesce(c.off,false) off,c.opened_at is not null opened,case when coalesce(c.off,false) then null else app_private.year_summary(${userId}::uuid,${year}) end summary from (select 1) one left join app_private.year_choices c on c.user_id=${userId}::uuid`));
  return { off: row?.off ?? false, opened: row?.opened ?? false, summary: row?.summary ?? null };
}
/** Off means that nothing is counted any more, and what was counted goes at once. */
export const chooseYear = (env: Bindings, userId: string, off: boolean) => database(env).execute(sql`with kept as (insert into app_private.year_choices(user_id,off) values(${userId}::uuid,${off}) on conflict(user_id) do update set off=excluded.off,updated_at=now() returning off)
  delete from app_private.year_topics where user_id=${userId}::uuid and (select off from kept)`);
export const openedYear = (env: Bindings, userId: string) => database(env).execute(sql`insert into app_private.year_choices(user_id,opened_at) values(${userId}::uuid,now()) on conflict(user_id) do update set opened_at=coalesce(app_private.year_choices.opened_at,now())`);

/** Who somebody was this year, from their own numbers. The first that fits. */
export function titleOfYear(year: Year): { title: string; why: string } {
  const night = year.busiestHour !== null && (year.busiestHour >= 22 || year.busiestHour < 4), early = year.busiestHour !== null && year.busiestHour >= 4 && year.busiestHour < 8;
  if (year.posts >= 10 && year.likesReceived >= 30) return { title: "Voice of the campus", why: "People stop when you post." };
  if (year.questions >= 60) return { title: "Never without a question", why: "Kira knows your name by now." };
  if ((year.longestRun?.days ?? 0) >= 14) return { title: "Iron streak", why: "You kept coming back, day after day." };
  if (night) return { title: "Night reader", why: "You are at your best when the hostel sleeps." };
  if (early) return { title: "First light", why: "You are up before the first lecture." };
  if (year.postsSeen >= 80) return { title: "Eyes on campus", why: "Nothing on the feed gets past you." };
  if (year.questions >= 10) return { title: "Curious mind", why: "You ask before you guess." };
  return { title: "Just getting started", why: "Next year is yours." };
}
/** Draws the picture for a story on WhatsApp or Instagram. It is a private file of its owner, drawn again only when the numbers changed. */
export async function yearCard(env: Bindings, user: { id: string; universityId?: string | null }, name: string, year: Year): Promise<string> {
  if (!env.JWT_SECRET || !env.PRIVATE_BUCKET) throw new Error("CARD_NOT_CONFIGURED");
  const facts = ([["days on Campus One", year.activeDays], ["days in a row", (year.longestRun?.days ?? 0) > 1 ? year.longestRun!.days : 0], ["questions to Kira", year.questions], ["people saw your posts", year.viewers], ["likes on your posts", year.likesReceived], ["posts you read", year.postsSeen]] as [string, number][]).filter(([, value]) => value > 0).slice(0, 4);
  const body = JSON.stringify({ kind: "year", year: year.year, name: name.slice(0, 40), title: titleOfYear(year).title, facts, topic: year.topics[0]?.name.slice(0, 40) ?? null }), hash = await sha256(body), db = database(env);
  const had = firstRow(await db.execute<{ card_media: string | null; card_hash: string | null }>(sql`select c.card_media,c.card_hash from app_private.year_choices c join public.media_objects m on m.id=c.card_media and m.deleted_at is null where c.user_id=${user.id}::uuid`));
  if (had?.card_media && had.card_hash === hash) return had.card_media;
  const response = await fetch("https://agents.kampusone.app/internal-processing/year-card", { method: "POST", redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { "Content-Type": "application/json", Authorization: "Bearer " + await imageProcessingToken(env.JWT_SECRET, body, yearCardAudience) }, body });
  if (!response.ok || !/^image\/jpeg/.test(response.headers.get("content-type") ?? "")) throw new Error("CARD_" + response.status);
  const bytes = await response.arrayBuffer(), id = crypto.randomUUID(), key = `${user.id}/message/${id}`;
  if (bytes.byteLength < 5_000 || bytes.byteLength > 3_000_000) throw new Error("CARD_SIZE");
  await env.PRIVATE_BUCKET.put(key, bytes, { httpMetadata: { contentType: "image/jpeg" } });
  try {
    await db.execute(sql`with made as (insert into public.media_objects(id,owner_user_id,institution_id,kind,object_key,content_type,size_bytes,original_name) values(${id}::uuid,${user.id}::uuid,${user.universityId ?? null}::uuid,'message',${key},'image/jpeg',${bytes.byteLength},${"My " + year.year + " on Campus One.jpg"}) returning id),
      old as (update public.media_objects set deleted_at=now() where id=${had?.card_media ?? null}::uuid returning id)
      insert into app_private.year_choices(user_id,card_media,card_hash) select ${user.id}::uuid,made.id,${hash} from made on conflict(user_id) do update set card_media=excluded.card_media,card_hash=excluded.card_hash,updated_at=now()`);
  } catch (error) { await env.PRIVATE_BUCKET.delete(key); throw error; }
  return id;
}
