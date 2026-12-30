import { sql, type SQL } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "../lib/database";
import { insightPeriod, type PeriodKey } from "../lib/insights";
import { schoolsInUse } from "./numbers";
import { quoted, whenWas } from "./say";
import { count, naira } from "./words";

/** "Who sells the most", "which school leads", "how many use Android": questions with one plain query behind them. No model is needed. */
export type Span = { key: PeriodKey; words: string };
export type Rank = { text: string; page: { title: string; path: string } };
type Ask = { env: Bindings; span: Span | null; school: string | null };
type Row = { name: string | null; more?: string | null; n: number; extra?: number };
/** Words that belong to a question of this kind, so that what is left over names a school or means something else. */
export const rankWords = /^(?:who|whose|which|what|list|top|best|most|biggest|largest|highest|least|popular|active|leading|leads?|first|by|than|more|made|makes?|sells?|sold|selling|seller|sellers|vendors?|shops?|stores?|buys?|bought|buyers?|customers?|spends?|spent|spenders?|orders?|ordered|products?|items?|goods|things?|posts?|posted|posters?|creators?|authors?|videos?|likes?|liked|views?|viewed|comments?|commented|schools?|university|universities|campuses|sales?|revenue|money|kira|asks?|asked|talks?|chats?|questions?|follow(?:ers|ed)|streaks?|longest|earns?|earned|earning|uses?|app|names?|ranking|rank|five|three|ten|performing|doing|number|one)$/;

const rows = (env: Bindings, query: SQL) => database(env).execute<Row>(query).then((found) => found.rows);
/** Kept private on purpose: a ranking that is nearly empty says so instead of pretending. */
const listed = (found: Row[], line: (row: Row) => string) => found.map((row, index) => `${index + 1}. ${row.name ?? "Someone"}${row.more ? " (" + row.more + ")" : ""}: ${line(row)}`).join("\n");
const inside = (span: Span | null, column: string) => { if (!span || span.key === "all") return sql`true`; const { start, end } = insightPeriod(span.key); return sql`${sql.raw(column)}>=${start}::timestamptz and ${sql.raw(column)}<${end}::timestamptz`; };
const at = (school: string | null) => sql`(${school}::text is null or x.school=${school})`;
const during = (span: Span | null) => (span ? " " + span.words : " so far");

const kinds: { ask: RegExp; not?: RegExp; answer(ask: Ask): Promise<Rank> }[] = [
  { ask: /\b(?:which|what|top|best|biggest|largest|leading) (?:\d+ )?(?:schools?|universit(?:y|ies)|campus(?:es)?)\b|\b(?:schools?|universities|campuses) (?:by|with the most|ranking)\b|\bwhere (?:are|do) (?:my |our |the |all )*(?:users?|people|students|members)\b.*\bfrom\b|\b(?:users?|people|students|members) (?:by|per|in each) (?:school|university|campus)\b/, async answer({ env }) {
    const found = await schoolsInUse(env), [first] = found.top;
    const rest = found.top.slice(1).map((school) => `${school.name} (${school.people})`);
    return { text: first ? `${first.name} leads with ${count(first.people, "person", "people")}${rest.length ? ", then " + rest.slice(0, -1).join(", ") + (rest.length > 1 ? " and " : "") + rest.at(-1) : ""}.` : "Nobody has joined from any school yet.", page: { title: "Open People", path: "/admin/people" } };
  }, not: /\b(?:sales?|sells?|sold|money|revenue|orders?|buys?|bought|posts?|active)\b/ },
  { ask: /\b(?:which|what|top|best) (?:\d+ )?(?:schools?|universit(?:y|ies)|campus(?:es)?)\b.*\b(?:sales?|sells?|sold|money|revenue|orders?|buys?|bought)\b/, async answer({ env, span }) {
    const found = await rows(env, sql`select x.school name,sum(x.total_naira)::float8 n,count(*)::int extra from noah_data.sales x where x.school is not null and ${inside(span, "x.paid_at")} group by 1 order by 2 desc limit 5`);
    return { text: found.length ? `Sales by school${during(span)}:\n` + listed(found, (row) => `${naira(row.n * 100)} from ${count(row.extra ?? 0, "payment")}`) : `No school has a sale${during(span)}.`, page: { title: "Open Money", path: "/admin/finance" } };
  } },
  { ask: /\b(?:top|best|biggest|leading|highest|who|which)\b.*\b(?:sellers?|vendors?|shops?|stores?)\b|\bwho (?:sells?|sold|earns?|earned|makes?|made) (?:the )?(?:most|highest|more)\b/, not: /\b(?:how many|joined|applied|new|waiting|pending|online)\b/, async answer({ env, span, school }) {
    const found = await rows(env, sql`select x.seller name,min(x.school) more,sum(x.total_naira)::float8 n,count(*)::int extra from noah_data.sales x where x.seller is not null and ${at(school)} and ${inside(span, "x.paid_at")} group by x.seller_id,x.seller order by 3 desc limit 5`);
    return { text: found.length ? `The top sellers${during(span)}:\n` + listed(found, (row) => `${naira(row.n * 100)} from ${count(row.extra ?? 0, "sale")}`) : `Nobody has sold anything${during(span)}.`, page: { title: "Open Sellers", path: "/admin/sellers/active" } };
  } },
  { ask: /\b(?:best|top|most|which|what)\b.*\b(?:products?|items?|goods|things?)\b|\bwhat (?:sells?|sold|do (?:people|students|they) buy|are (?:people|students|they) buying) ?(?:the )?(?:most|best)?\b/, not: /\b(?:how many|waiting|pending|approve|new|latest|on my|to do|should|happen(?:ed|ing)?)\b/, async answer({ env, school }) {
    const found = await rows(env, sql`select x.name,x.seller more,x.sold::int n from noah_data.products x where x.sold>0 and ${at(school)} order by x.sold desc,x.name limit 5`);
    return { text: found.length ? "What sells best:\n" + listed(found, (row) => `${row.n} sold`) : "No product has been sold yet.", page: { title: "Open Shops", path: "/admin/sellers/stores" } };
  } },
  { ask: /\bwho (?:buys?|bought|spends?|spent|orders?|ordered) (?:the )?(?:most|more|highest)\b|\b(?:top|best|biggest) (?:\d+ )?(?:buyers?|customers?|spenders?)\b/, async answer({ env, span, school }) {
    const found = await rows(env, sql`select x.buyer name,min(x.school) more,sum(x.total_naira)::float8 n,count(*)::int extra from noah_data.sales x where x.buyer is not null and ${at(school)} and ${inside(span, "x.paid_at")} group by x.buyer_id,x.buyer order by 3 desc limit 5`);
    return { text: found.length ? `The best buyers${during(span)}:\n` + listed(found, (row) => `${naira(row.n * 100)} in ${count(row.extra ?? 0, "payment")}`) : `Nobody has bought anything${during(span)}.`, page: { title: "Open Money", path: "/admin/finance" } };
  } },
  // Who writes to whom is private. He gets the reason and what he can have instead.
  { ask: /\bwho (?:sends?|sent|texts?|texted|chats?|chatted) (?:the )?most\b|\bmost (?:messages|dms|chats)\b/, not: /\bkira\b/, answer: async () => ({ text: "Private messages are the one thing I do not look into, not even to count them. I can tell you who posts the most, who uses the app the most or who asks Kira the most.", page: { title: "Open People", path: "/admin/people" } }) },
  { ask: /\bwho (?:asks?|asked|uses?|used|talks? (?:to|with)|chats? with) kira (?:the )?most\b|\btop kira users?\b/, async answer({ env, span, school }) {
    const found = await rows(env, sql`select x.person name,min(x.school) more,count(*)::int n from noah_data.kira_requests x where x.person<>'Deleted account' and ${at(school)} and ${inside(span ?? { key: "30d", words: "" }, "x.asked_at")} group by x.person_id,x.person order by 3 desc limit 5`);
    return { text: found.length ? `Who asks Kira the most${span ? " " + span.words : " in the last 30 days"}:\n` + listed(found, (row) => count(row.n, "question")) : "Nobody asked Kira in that time.", page: { title: "Open Kira", path: "/admin/controls/kira" } };
  } },
  { ask: /\bwho (?:posts?|posted) (?:the )?most\b|\btop (?:\d+ )?(?:posters?|creators?|authors?)\b/, async answer({ env, span, school }) {
    const found = await rows(env, sql`select x.author name,min(x.school) more,count(*)::int n,coalesce(sum(x.likes),0)::int extra from noah_data.posts x where x.author is not null and x.status in ('PUBLISHED','CORRECTED') and ${at(school)} and ${inside(span, "x.posted_at")} group by x.author_id,x.author order by 3 desc,4 desc limit 5`);
    return { text: found.length ? `Who posts the most${during(span)}:\n` + listed(found, (row) => `${count(row.n, "post")}, ${count(row.extra ?? 0, "like")}`) : `Nobody posted${during(span)}.`, page: { title: "Open the feed", path: "/admin/content/feed" } };
  } },
  { ask: /\b(?:top|best|biggest|most (?:liked|viewed|popular|seen|commented)) (?:\d+ )?(?:posts?|videos?)\b|\bposts?\b.*\bmost (?:likes?|views?|comments?)\b|\bwhich posts? (?:is|are|did|does|got|has|have)\b.*\b(?:best|most|well)\b/, async answer({ env, span, school }) {
    const found = await rows(env, sql`select left(coalesce(nullif(x.title,''),x.text,'A picture'),80) name,x.author more,x.likes::int n,x.views::int extra from noah_data.posts x where x.status in ('PUBLISHED','CORRECTED') and ${at(school)} and ${inside(span, "x.posted_at")} order by x.likes+x.comments*2 desc,x.views desc limit 5`);
    return { text: found.length ? `The strongest posts${during(span)}:\n` + found.map((row, index) => `${index + 1}. ${quoted(row.name ?? "", 80)}${row.more ? " by " + row.more : ""}: ${count(row.n, "like")}, ${count(row.extra ?? 0, "view")}`).join("\n") : `No post${during(span)}.`, page: { title: "Open the feed", path: "/admin/content/feed" } };
  } },
  { ask: /\bwho has (?:the )?(?:most|highest|more) followers\b|\bmost followed\b/, async answer({ env, school }) {
    const found = await rows(env, sql`select x.name,x.school more,x.followers::int n from noah_data.people x where x.status='ACTIVE' and x.followers>0 and ${at(school)} order by x.followers desc,x.name limit 5`);
    return { text: found.length ? "Most followers:\n" + listed(found, (row) => count(row.n, "follower")) : "Nobody follows anybody yet.", page: { title: "Open People", path: "/admin/people" } };
  } },
  { ask: /\b(?:longest|highest|best|biggest) (?:day )?streaks?\b/, async answer({ env, school }) {
    const found = await rows(env, sql`select x.name,x.school more,x.streak_days::int n from noah_data.people x where x.status='ACTIVE' and x.streak_days>0 and ${at(school)} order by x.streak_days desc,x.name limit 5`);
    return { text: found.length ? "The longest streaks now:\n" + listed(found, (row) => count(row.n, "day")) : "Nobody has a streak at the moment.", page: { title: "Open People", path: "/admin/people" } };
  } },
  { ask: /\bmost active\b|\bwho (?:uses?|used|opens?|opened|is on) (?:the |our |kampusone |this )*(?:app )?(?:the )?most\b|\b(?:top|power) (?:\d+ )?(?:users?|students?|people|members?)\b|\bbest (?:\d+ )?users?\b/, async answer({ env, span, school }) {
    const time = span && span.key !== "all" ? span : { key: "7d" as const, words: "in the last 7 days" }, { start, end } = insightPeriod(time.key);
    const found = await rows(env, sql`select x.person name,min(x.school) more,count(distinct x.day)::int n,(sum(x.seconds)/60)::int extra from noah_data.app_use x where x.person<>'Deleted account' and ${at(school)} and x.day>=(${start}::timestamptz at time zone 'Africa/Lagos')::date and x.day<=(${end}::timestamptz at time zone 'Africa/Lagos')::date group by x.person_id,x.person order by 3 desc,4 desc limit 5`);
    return { text: found.length ? `The most active ${time.words}:\n` + listed(found, (row) => `${count(row.n, "day")}, ${row.extra ?? 0} minutes`) : `Nobody used the app ${time.words}.`, page: { title: "Open People", path: "/admin/people" } };
  } },
  { ask: /\b(?:how many|who|which|what)\b.*\b(?:android|iphones?|ios|web app|website app|browser|laptops?|devices?|phones?)\b/, not: /\b(?:phone numbers?|call|web ?site visitors?)\b/, async answer({ env, span, school }) {
    const time = span && span.key !== "all" ? span : { key: "30d" as const, words: "in the last 30 days" }, { start } = insightPeriod(time.key);
    const found = await rows(env, sql`select x.platform name,count(distinct x.person_id)::int n from noah_data.app_use x where ${at(school)} and x.day>=(${start}::timestamptz at time zone 'Africa/Lagos')::date group by 1 order by 2 desc`), named: Record<string, string> = { android: "the Android app", ios: "an iPhone", web: "the web app" };
    return { text: found.length ? `${time.words.charAt(0).toUpperCase() + time.words.slice(1)}: ` + found.map((row) => `${count(row.n, "person", "people")} used ${named[row.name ?? ""] ?? row.name ?? "something else"}`).join(", ") + "." : `Nobody used the app ${time.words}.`, page: { title: "Open Product", path: "/admin/growth/product" } };
  } },
  { ask: /\b(?:how many|who|which|any|anyone|anybody)\b.*\b(?:paid|paying|premium|pro|plus|plans?|subscri(?:bed|bers?|ptions?|be))\b/, not: /\b(?:payout|paid out|today's|product|order)\b/, async answer({ env, school }) {
    const found = await rows(env, sql`select x.person name,x.school more,1 n from noah_data.kira_plans x where x.status='ACTIVE' and (x.ends_at is null or x.ends_at>now()) and lower(x.tier)<>'free' and ${at(school)} order by x.ends_at desc nulls last limit 200`);
    return { text: found.length ? `${count(found.length, "person pays", "people pay")} for a Kira plan now: ${found.slice(0, 8).map((row) => row.name ?? "Someone").join(", ")}${found.length > 8 ? " and more" : ""}.` : "Nobody has a paid Kira plan yet.", page: { title: "Open Money", path: "/admin/finance" } };
  } },
  { ask: /\b(?:people|students|users|they|anyone|anybody|what)\b.*\bcomplain(?:ing|ts?|ed|s)?\b|\b(?:main|common|biggest|top) (?:complaints?|issues?|problems?)\b/, async answer({ env, school }) {
    const found = await database(env).execute<{ category: string | null; n: number; last: string; at: string }>(sql`select x.category,count(*)::int n,(array_agg(x.subject order by x.opened_at desc))[1] last,max(x.opened_at)::text at from noah_data.support x where ${at(school)} and x.opened_at>now()-interval '60 days' group by 1 order by 2 desc limit 5`).then((list) => list.rows);
    return { text: found.length ? "What people wrote to support about in the last 60 days:\n" + found.map((row) => `- ${(row.category ?? "Other").toLowerCase().replace(/_/g, " ").replace(/^./, (letter) => letter.toUpperCase())}: ${row.n}, the last one ${quoted(row.last, 70)} ${whenWas(row.at)}`).join("\n") : "Nobody has written to support in the last 60 days.", page: { title: "Open Support", path: "/admin/support" } };
  } },
];
export const rankFor = (words: string) => kinds.find((kind) => kind.ask.test(words) && !kind.not?.test(words)) ?? null;
