import { withoutClosed } from "./closed-groups";
import { sql, type SQL } from "drizzle-orm";
import { database } from "./database";
import { unblockedAuthor } from "./profile-safety";
import type { AuthenticatedUser, Bindings } from "../types";

const days = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const topicAliases = {
  technology: /\b(?:tech|hackathons?|coding|software|programming|robotics|developer|digital|ai)\b/i,
  business: /\b(?:business|startups?|entrepreneur\w*|founders?|funding)\b/i,
  sports: /\b(?:sports?|football|basketball|athletics)\b/i,
  creative: /\b(?:art|design|music|film|photography|creative)\b/i,
  study: /\b(?:study|academic|tutoring|revision|learning)\b/i,
};
const roomTraits = {
  quiet: /\b(?:quiet|peaceful|no noise|low noise)\b/i,
  tidy: /\b(?:cleanliness|neat|tidy|clean)\b/i,
  "early riser": /\b(?:early riser|early bird|wakes? up early)\b/i,
  "night owl": /\b(?:night owl|stays? up late|late sleeper)\b/i,
};
type Topic = keyof typeof topicAliases;
type Trait = keyof typeof roomTraits;
export type DiscoveryIntent =
  | { kind: "event"; date?: string | undefined; topic?: Topic | undefined; dateIssue?: "invalid" | "past" }
  | { kind: "community"; topic?: Topic | undefined }
  | { kind: "room"; area?: string | undefined; budget?: number | undefined; trait?: Trait | undefined; ready: boolean };
export type DiscoveryCard = { id: string; kind: "event" | "community" | "room"; title: string; subtitle: string; path: string };

function dateAtCampus(now: number) {
  return new Date(now + 3_600_000).toISOString().slice(0, 10);
}
export function parseCampusDiscovery(prompt: string, now = Date.now(), preceding?: string): DiscoveryIntent | undefined {
  if (prompt.length > 420 || !prompt.trim() || /\b(?:don't|do not|never)\s+(?:find|show|recommend|search|look for)\b/i.test(prompt)) return;
  const room = /\b(?:roommates?|room mates?|padi|rooms? to rent)\b/i;
  const actions = /\b(?:find|show|look(?:ing)?|need|want|recommend|suggest|any|search|browse|got|happening|list)\b/i;
  const topic = (Object.keys(topicAliases) as Topic[]).find(key => topicAliases[key].test(prompt));
  const directRoom = room.test(prompt) && actions.test(prompt);
  if (directRoom || (preceding && room.test(preceding) && actions.test(preceding) && /\b(?:around|near|budget|under|below|free|quiet|tidy|clean|early bird|night owl)\b/i.test(prompt) && !/\b(?:events?|communit(?:y|ies)|courses?|tutorials?)\b/i.test(prompt))) {
    const preferences = preceding && room.test(preceding) && !room.test(prompt) ? preceding + " " + prompt : prompt;
    const area = /\b(?:around|near|at|in)\s+([a-z][a-z0-9 -]{1,32})/i.exec(preferences)?.[1]?.split(/\b(?:with|who|for|under|below|within|and|or|please|budget|campus)\b/i)[0]?.trim();
    // Never turn sensitive criteria or identifying details into a query.
    const safeArea = area && !/\b(?:christian|muslim|religion|tribe|ethnic|igbo|yoruba|hausa|muslim|female|male|girl|boy)\b/i.test(area) ? area : undefined;
    const cash = /\b(?:under|below|budget(?: is| of)?|within|up to)\s*(?:₦|ngn\s*|n\s*(?=\d))?([\d,]+)\s*(k|m|thousand|million)?\b/i.exec(preferences);
    const raw = cash ? Number(cash[1]!.replace(/,/g, "")) * (/^(?:k|thousand)$/i.test(cash[2] ?? "") ? 1_000 : /^(?:m|million)$/i.test(cash[2] ?? "") ? 1_000_000 : 1) : undefined;
    const budget = raw !== undefined && raw >= 0 && raw <= 99_999_999 ? raw : /\b(?:free|no rent)\b/i.test(preferences) ? 0 : undefined;
    const trait = (Object.keys(roomTraits) as Trait[]).find(key => roomTraits[key].test(preferences));
    return { kind: "room", ready: Boolean(safeArea || budget !== undefined || trait), area: safeArea, budget, trait };
  }
  if (!actions.test(prompt) || /\b(?:feeds?|posts?|messages?|private)\b/i.test(prompt)) return;
  if (/\b(?:events?|meetups?|hackathons?|workshops?|what(?:'s| is) happening)\b/i.test(prompt)) {
    const today = dateAtCampus(now);
    const day = days.findIndex(name => new RegExp(`\\b${name}\\b`, "i").test(prompt));
    const inDays = /\btomorrow\b/i.test(prompt) ? 1 : /\btoday\b/i.test(prompt) ? 0 :
      day < 0 ? undefined : (day - new Date(today + "T00:00:00Z").getUTCDay() + 7) % 7;
    const exact = /\b\d{4}-\d{2}-\d{2}\b/.exec(prompt)?.[0];
    if (/\byesterday\b/i.test(prompt)) return { kind: "event", topic, dateIssue: "past" };
    if (exact) {
      const instant = Date.parse(exact);
      if (!Number.isFinite(instant) || dateAtCampus(instant) !== exact) return { kind: "event", topic, dateIssue: "invalid" };
      if (exact < today) return { kind: "event", topic, dateIssue: "past" };
      return { kind: "event", date: exact, topic };
    }
    // Do not turn an unsupported explicit date format into a broad lookup.
    if (/\b(?:\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}|\d{1,2}\s+(?:january|february|march|april|may|june|july|august|september|october|november|december))\b/i.test(prompt)) return { kind: "event", topic, dateIssue: "invalid" };
    const date = inDays === undefined ? undefined : dateAtCampus(now + inDays * 86_400_000);
    return { kind: "event", date, topic };
  }
  if (/\b(?:communit(?:y|ies)|study groups?)\b/i.test(prompt)) return { kind: "community", topic };
}

const patterns: Record<Topic, string> = {
  technology: "tech(nology)?|hackathons?|coding|software|programming|robotics|developers?|digital|ai",
  business: "business|startups?|entrepreneur(ship|s)?|founders?|funding",
  sports: "sports?|football|basketball|athletics",
  creative: "arts?|design|music|film|photography|creative",
  study: "study|academic|tutoring|revision|learning",
};
const traitPatterns: Record<Trait, string> = {
  quiet: "quiet|peaceful|low noise",
  tidy: "neat|tidy|clean",
  "early riser": "early risers?|early birds?|wakes? up early",
  "night owl": "night owls?|stays? up late|late sleepers?",
};
const wordMatch = (column: SQL, pattern: string) => sql`${column} ~* ${"\\m(" + pattern + ")\\M"}`;
export type ScopedDiscovery = { state: "found" | "no_matches" | "unavailable" | "needs_preferences" | "needs_date"; cards: DiscoveryCard[]; topic?: string | undefined; date?: string | undefined; note?: string };

export async function lookupCampusDiscovery(env: Bindings, user: AuthenticatedUser, intent: DiscoveryIntent): Promise<ScopedDiscovery> {
  if (!user.universityId) return { state: "unavailable", cards: [], note: "Complete your campus profile first." };
  const db = database(env);
  try {
    if (intent.kind === "event") {
      if (intent.dateIssue) return { state: "needs_date", cards: [],
        note: intent.dateIssue === "past" ? "Only upcoming events can be searched. Ask for an upcoming date." : "Ask the student to clarify the date. No event lookup ran." };
      const start = intent.date ? intent.date + "T00:00:00+01:00" : null;
      const match = intent.topic ? wordMatch(sql`concat_ws(' ',e.title,e.description)`, patterns[intent.topic]) : sql`true`;
      const rows = await db.execute<{ id: string; title: string; venue: string; local_time: string }>(sql`
        select e.id,e.title,e.venue,to_char(e.starts_at at time zone 'Africa/Lagos','Dy DD Mon, HH24:MI') local_time
        from app_private.campus_events e
        join public.profiles p on p.user_id=e.owner and p.university_id=e.institution_id and p.deleted_at is null
        join public.users a on a.id=e.owner and a.deleted_at is null and a.status::text='ACTIVE'
        where e.institution_id=${user.universityId}::uuid and ${unblockedAuthor(user.id, sql`e.owner`)}
          and e.starts_at > now() and to_jsonb(e)->>'removed_at' is null
          and (${start}::timestamptz is null or e.starts_at >= ${start}::timestamptz and e.starts_at < ${start}::timestamptz + interval '1 day')
          and ${match}
        order by e.starts_at,e.id limit 3`);
      const cards = rows.rows.map(row => ({ id: row.id, kind: "event" as const, title: row.title,
        subtitle: row.local_time + " WAT · " + row.venue, path: "/events?id=" + row.id }));
      return { state: cards.length ? "found" : "no_matches", cards, topic: intent.topic, date: intent.date };
    }
    if (intent.kind === "community") {
      // Legacy groups have no public designation; only explicitly public, non-chat circles qualify.
      const match = intent.topic ? wordMatch(sql`concat_ws(' ',g.name,g.description)`, patterns[intent.topic]) : sql`true`;
      const rows = await db.execute<{ id: string; name: string }>(sql`
        select g.id,g.name from app_private.circles g
        join public.profiles p on p.user_id=g.owner and p.university_id=g.institution_id and p.deleted_at is null
        join public.users a on a.id=p.user_id and a.deleted_at is null and a.status::text='ACTIVE'
        where g.institution_id=${user.universityId}::uuid and g.kind in ('info','study') and g.private is false
          and ${unblockedAuthor(user.id, sql`g.owner`)} and ${match}
        order by g.created_at desc,g.id limit 3`);
      const cards = (await withoutClosed(env, rows.rows)).map(row => ({ id: row.id, kind: "community" as const, title: row.name,
        subtitle: "Public campus community", path: "/circle?id=" + row.id }));
      return { state: cards.length ? "found" : "no_matches", cards, topic: intent.topic,
        note: "Only groups marked public are eligible. No group posts, members or messages were accessed." };
    }
    if (!intent.ready) return { state: "needs_preferences", cards: [], note: "Ask for a practical preference such as area, move-in budget, or quiet versus social." };
    // Look at listing text for a scoped preference, but never return raw description,
    // intro, identity, contact info or photos to the model.
    const trait = intent.trait ? wordMatch(sql`r.description`, traitPatterns[intent.trait]) : sql`true`;
    const rows = await db.execute<{ id: string; price: number }>(sql`
      select r.id,r.price from app_private.padi_rooms r
      join public.profiles p on p.user_id=r.owner and p.deleted_at is null and p.university_id=r.institution_id
      join public.users a on a.id=p.user_id and a.status::text='ACTIVE'
      where r.institution_id=${user.universityId}::uuid and r.owner<>${user.id}::uuid
        and ${unblockedAuthor(user.id, sql`r.owner`)}
        and (${intent.area ?? null}::text is null or strpos(lower(r.area),lower(${intent.area ?? null}::text))>0)
        and (${intent.budget ?? null}::int is null or r.price<=${intent.budget ?? null}::int)
        and ${trait}
      order by r.created_at desc,r.id limit 3`);
    const cards = rows.rows.map((row, index) => ({ id: row.id, kind: "room" as const, title: "Room listing " + (index + 1),
      subtitle: [row.price ? "₦" + Number(row.price).toLocaleString("en-NG") : "Free listing",
        intent.area ? "Matches area preference" : "", intent.trait ? "Listing mentions your routine preference" : ""].filter(Boolean).join(" · "),
      path: "/padi?id=" + row.id }));
    return { state: cards.length ? "found" : "no_matches", cards,
      note: "These are room listings, not verified personality matches. No request was sent." };
  } catch {
    return { state: "unavailable", cards: [] };
  }
}

const expansions: Record<string, string[]> = {
  "computer engineering": ["digital circuits", "digital logic", "signals", "embedded systems", "computer architecture", "microprocessors", "electronics"],
  "computer science": ["programming", "algorithms", "data structures", "software engineering", "computer architecture"],
  "electrical engineering": ["electronics", "electrical circuits", "digital circuits", "electrical machines", "signals", "power systems"],
  "mechanical engineering": ["fluid mechanics", "thermodynamics", "machine design", "engineering mechanics"],
  "civil engineering": ["structural mechanics", "surveying", "soil mechanics", "structural analysis"],
};
export function catalogueTopicMatch(column: SQL, query: string) {
  const terms = [query, ...(expansions[query.toLowerCase()] ?? [])];
  return sql`(${sql.join(terms.map(term => sql`strpos(lower(${column}),lower(${term}::text))>0`), sql` or `)})`;
}
