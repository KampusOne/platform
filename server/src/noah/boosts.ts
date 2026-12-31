import { sql } from "drizzle-orm";
import { resolveAdminScope } from "../lib/admin-access";
import { database } from "../lib/database";
import { boostPost, livePost, stopBoost } from "../lib/feed-staff";
import type { Turn } from "./tools";
import { quoted, whenWas } from "./say";
import { count } from "./words";

/** The reach of a post in the owner's words. A boost shows a post to more real people. It never writes a view or a like that nobody gave. */
export const lift = /\bb+o+u?s+t+(?:s|ed|ing)?\b|\b(?:promote|pump|amplify)\b|\bpush\b.{0,24}\b(?:post|video|it|this|views?|reach|people)\b|\b(?:increase|raise|grow|add)\b.{0,30}\b(?:views?|reach)\b|\b(?:get|give|bring)\b.{0,24}\bmore (?:views|reach|eyes|people)\b/;
export type Wish = { /** How many people, or null for everyone who can see it. */ people: number | null; /** He named the views the post should have in the end, not the ones to add. */ total: boolean; likes: number | null; days: number | null };
const number = (digits: string | undefined, thousand: string | undefined) => (digits ? Math.round(Number(digits.replace(/,/g, "")) * (thousand ? 1000 : 1)) : null);
export function wishOf(said: string): Wish {
  const likes = /(\d[\d,.]*)\s*(k)?\s*(?:more |extra |new )?(?:likes?|hearts?|reactions?)\b/.exec(said), rest = said.replace(likes?.[0] ?? "\u0000", " ");
  const days = /\b(\d{1,2})\s*days?\b/.exec(rest), week = /\b(?:a|one|1) week\b/.test(rest), clean = rest.replace(days?.[0] ?? "\u0000", " ");
  const named = /(\d[\d,.]*)\s*(k)?\s*(more |extra |new |other )?(?:real )?(views?|viewers?|people|persons?|ppl|students?|users?|eyes|impressions?)\b/.exec(clean) ?? /\b(?:views?|reach)\b.{0,14}?\b(?:to|of|at|by)\s+(\d[\d,.]*)\s*(k)?\b/.exec(clean) ?? /\b(?:to|by|for)\s+(\d[\d,.]*)\s*(k)?\b/.exec(clean);
  const people = number(named?.[1], named?.[2]), more = /\bby\s+\d|\b(?:more|extra|additional|another|other)\b/.test(clean);
  return { people: people && people > 0 ? people : null, total: !more && /\bviews?\b/.test(clean) && people !== null, likes: number(likes?.[1], likes?.[2]), days: days ? Math.min(14, Math.max(1, Number(days[1]))) : week ? 7 : null };
}
const actorOf = async (turn: Turn) => ({ env: turn.env, id: turn.staff.id, scope: await resolveAdminScope(turn.env, turn.staff, undefined, "content.manage") });
/** Starts the boost he ordered, at once, and says honestly what it can and cannot do. */
export async function startBoost(turn: Turn, postId: string, wish: Wish): Promise<string> {
  const actor = await actorOf(turn), post = await livePost(actor, postId), left = post.people - post.viewers, title = quoted(post.title, 90), likes = wish.likes ? " Likes I never add. They only come from people who like it." : "";
  if (left < 1) return `Everybody who can see ${title} has seen it already: ${count(post.viewers, "view")}. More views need more people at ${post.everywhere ? "KampusOne" : post.school}.${likes}`;
  const asked = wish.people === null ? left : wish.total ? wish.people - post.viewers : wish.people;
  if (asked < 1) return `${title} has ${count(post.viewers, "view")} already, so ${wish.people} is reached. Give me a higher number and I start the boost.${likes}`;
  const goal = Math.min(asked, left), days = wish.days ?? 3;
  // A boost that runs already counts from its own start, so what it reached so far belongs to the new goal.
  const begun = (await database(turn.env).execute<{ views_before: number }>(sql`select views_before from app_private.post_boosts where post_id=${post.id}::uuid and status='ON'`)).rows[0], reached = begun ? Math.max(0, post.viewers - begun.views_before) : 0;
  await boostPost(actor, post.id, Math.min(post.people, goal + reached), days, "Asked by the owner through Noah");
  return `${begun ? "It was running already, and I changed it." : "The boost is running."} ${title} by ${post.author} has ${count(post.viewers, "view")}, and I now put it in front of ${count(goal, "more person", "more people")}, up to ${post.viewers + goal} views. It ends there, or after ${count(days, "day")}.${asked > left ? ` That is everybody who can see it, so ${wish.people} is not possible yet.` : ""}${likes}\nAsk “how is the boost going” any time, or write “stop the boost”.`;
}
type Boost = { id: string; target: number; status: "ON" | "DONE" | "STOPPED"; starts_at: string; ends_at: string; reached: number; viewers: number; title: string; author: string };
/** The boosts of the last two weeks, counted at this moment. */
export const lateBoosts = (turn: Turn) => database(turn.env).execute<Boost>(sql`
  select b.id,b.target,b.status,b.starts_at::text,b.ends_at::text,v.viewers,greatest(0,v.viewers-b.views_before)::int reached,left(coalesce(nullif(p.title,''),p.body,'Post'),120) title,coalesce(a.display_name,(select src.name from public.content_sources src where src.id=p.source_id),'Campus publisher') author
  from app_private.post_boosts b join public.feed_posts p on p.id=b.post_id left join public.profiles a on a.user_id=p.author_user_id
    cross join lateral (select count(*)::int viewers from public.feed_post_views x where x.post_id=p.id and x.user_id is distinct from p.author_user_id) v
  where b.starts_at>now()-interval '14 days' order by (b.status='ON' and b.ends_at>now()) desc,b.starts_at desc limit 5`).then((rows) => rows.rows);
const running = (boost: Boost) => boost.status === "ON" && Date.parse(boost.ends_at) > Date.now() && boost.reached < boost.target;
export function sayBoost(boost: Boost) {
  const name = `${quoted(boost.title, 80)} by ${boost.author}`;
  if (running(boost)) return `${name}: ${boost.reached} of ${count(boost.target, "person", "people")} so far, since ${whenWas(boost.starts_at)}. It has ${count(boost.viewers, "view")} now and runs until ${whenWas(boost.ends_at)}.`;
  return boost.status === "STOPPED" ? `${name}: stopped after ${boost.reached} of ${boost.target}. It has ${count(boost.viewers, "view")}.` : `${name}: ${boost.reached >= boost.target ? `reached all ${boost.target}` : `ended with ${boost.reached} of ${boost.target}`}. It has ${count(boost.viewers, "view")}.`;
}
/** "How is the boost going", "stop the boost". Null when the words are about something else. */
export async function aboutBoosts(turn: Turn, said: string): Promise<string | null> {
  if (!/\bb+o+u?s+t+(?:s|ed|ing)?\b/.test(said)) return null;
  const stop = /^(?:stop|end|cancel|remove|kill|turn off|switch off|no more)\b.{0,16}\bb+o+u?s+t/.test(said), asks = /^(?:(?:so|and|okay|ok) )?(?:how|is|are|did|has|have|what|which|any|show|list|check|status|update|where|when|tell me|do we have|the)\b|\b(?:status|update|going|progress|working|far)$/.test(said);
  if (!stop && !asks || /\bhow (?:do|does|can|to|should)\b|\bwhat (?:is|does) (?:a |the )?boost(?:ing)?(?: mean| do)?$/.test(said)) return null;
  const all = await lateBoosts(turn), on = all.filter(running);
  if (stop) {
    if (!on.length) return "No boost is running at the moment.";
    if (on.length > 1 && !/\b(?:all|both|them|every)\b/.test(said)) return `${on.length} boosts are running:\n${on.map((boost) => "- " + sayBoost(boost)).join("\n")}\nWrite “stop all boosts”, or paste the link of the one that should end.`;
    const actor = await actorOf(turn);
    for (const boost of on) await stopBoost(actor, boost.id);
    return `Stopped. ${on.map((boost) => `${quoted(boost.title, 80)} reached ${boost.reached} of ${count(boost.target, "person", "people")}`).join(", and ")}.`;
  }
  if (!all.length) return "No boost is running, and none was started in the last two weeks. Paste a post link and write “boost it to 40 views”, and it starts at once.";
  return on.length === 1 && all.length === 1 ? sayBoost(on[0]!) : (on.length ? `${count(on.length, "boost")} running:\n` : "No boost is running now. The last ones:\n") + (on.length ? on : all.slice(0, 3)).map((boost) => "- " + sayBoost(boost)).join("\n");
}
