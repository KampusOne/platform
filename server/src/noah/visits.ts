import { z } from "@kampusone/contracts";
import { sql } from "drizzle-orm";
import { resolveAdminScope } from "../lib/admin-access";
import { database, firstRow } from "../lib/database";
import { insightPeriod, periods, type PeriodKey } from "../lib/insights";
import type { Bindings } from "../types";
import { shortNames } from "./places";
import { clockOf, whenWas } from "./say";
import { findSchool, optional, school as schoolText, tool, type Tool } from "./tools";
import { count } from "./words";

const metrics = ["signins", "activity", "registrations", "online"] as const;
/** A short follow up can reuse these filters without storing a second copy of the list of people. */
export type Cohort = { metric: typeof metrics[number]; period: PeriodKey; scope: string | null; where: string; words: string; asOf: number };
type Visitor = { id: string; name: string; username: string | null; school: string | null; minutes: number; last: string; devices: string[]; /** Who the person is. Only looked up when he asks for it. */ more?: { department: string | null; level: string | null; joined: string; posts: number; comments: number; followers: number; questions: number; bought: number; badge: boolean; limited: string | null } };
type Visits = { people: Visitor[]; total: number; newAccounts: number; signins: number; active: number };

/** A session can resume for weeks without a fresh sign in. Use the same successful audit events as the daily report. */
export async function visitors(env: Bindings, filters: Cohort, full = false): Promise<Visits> {
  const { period, scope, metric, asOf } = filters;
  const window = insightPeriod(period, asOf);
  const start = metric === "online" ? new Date(asOf - 360_000).toISOString() : window.start;
  const end = metric === "online" ? new Date(asOf).toISOString() : window.end;
  const selected = metric === "signins" ? sql`signins` : metric === "registrations" ? sql`fresh` : sql`seen`;
  const found = firstRow(await database(env).execute<Visits>(sql`
    with signins as (
      select actor_user_id user_id, max(occurred_at) last from app_private.audit_events
      where action='auth.signin' and outcome='succeeded' and actor_user_id is not null
        and occurred_at>=${start}::timestamptz and occurred_at<${end}::timestamptz
        and (${scope}::uuid is null or university_id=${scope}::uuid) group by actor_user_id
    ), seen as (
      select g.user_id, sum(g.seconds) seconds, max(g.ended_at) last, array_agg(distinct g.platform) devices
      from app_private.foreground_usage_samples g join public.users a on a.id=g.user_id and a.deleted_at is null
      where g.ended_at>=${start}::timestamptz and g.ended_at<${end}::timestamptz
        and (${scope}::uuid is null or g.institution_id=${scope}::uuid) group by g.user_id
    ), fresh as (
      select n.id user_id,n.created_at at time zone 'UTC' last from public.users n left join public.profiles p on p.user_id=n.id and p.deleted_at is null
      where n.deleted_at is null and n.email_verified_at is not null
        and n.created_at at time zone 'UTC'>=${start}::timestamptz and n.created_at at time zone 'UTC'<${end}::timestamptz
        and (${scope}::uuid is null or p.university_id=${scope}::uuid)
    ), sample as (
      select * from ${selected} order by last desc,user_id limit 30
    )
    select (select count(*)::int from ${selected}) total, (select count(*)::int from fresh) "newAccounts",
      (select count(*)::int from seen) active, (select count(*)::int from signins) signins,
      (select coalesce(jsonb_agg(jsonb_build_object(
        'id',x.user_id,'name', coalesce(nullif(p.display_name,''),p.username,'Name unavailable'), 'username',p.username,'school',u.name,
        'minutes',coalesce(round(s.seconds/60.0),0), 'last',x.last, 'devices',coalesce(s.devices,'{}')${full ? more : sql``}
      ) order by x.last desc,x.user_id),'[]') from sample x
        left join seen s on x.user_id=s.user_id
        left join public.users a on a.id=x.user_id and a.deleted_at is null
        left join public.profiles p on p.user_id=a.id and p.deleted_at is null and (${scope}::uuid is null or p.university_id=${scope}::uuid)
        left join public.universities u on u.id=p.university_id) people`));
  if (!found) throw new Error("Activity report unavailable");
  return found;
}
/** The same facts as in a person's record, in one query for all of them. */
const more = sql`,'more',jsonb_build_object('department',(select d.name from public.departments d where d.id=p.department_id),'level',p.current_level,'joined',a.created_at at time zone 'UTC','badge',coalesce(p.public_badge_verified,false),
        'posts',(select count(*)::int from public.feed_posts f where f.author_user_id=a.id and f.status in ('PUBLISHED','CORRECTED')),'comments',(select count(*)::int from public.feed_comments c where c.author_user_id=a.id and c.deleted_at is null),
        'followers',(select count(*)::int from public.profile_follows w where w.followed_id=a.id),'questions',(select count(*)::int from app_private.ai_requests r where r.user_id=a.id and r.created_at>now()-interval '30 days'),
        'bought',(select count(*)::int from app_private.paid_sales b where b.buyer_id=a.id),'limited',(select r.kind from public.account_restrictions r where r.user_id=a.id and r.revoked_at is null and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()) limit 1))`;
const machine: Record<string, string> = { android: "Android", ios: "iPhone", web: "web" };
const short = (name: string | null) => (name ? shortNames({ id: "", name })[0] ?? name : "school unavailable");
const action = { signins: "signed in", activity: "used the app", registrations: "joined", online: "used the app" };
export function sayVisits(found: Visits, filters: Cohort, most = 12, full = false): string {
  const { metric, words, where, asOf } = filters;
  const sameDay = (time: number) => new Date(time + 3_600_000).toISOString().slice(0, 10);
  const when = (last: string) => (sameDay(Date.parse(last)) === sameDay(Date.now()) ? "" : new Date(last).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short" }) + ", ") + clockOf(Date.parse(last));
  const span = metric === "online" ? "in the six minutes to " + when(new Date(asOf).toISOString())
    : sameDay(asOf) !== sameDay(Date.now()) ? words + " as of " + when(new Date(asOf).toISOString()) : words;
  const list = found.people.slice(0, most).map((person) => {
    const devices = person.devices.map((device) => machine[device] ?? device).join(" and ");
    const usage = devices ? ", " + (person.minutes ? count(person.minutes, "minute") : "under a minute") + " on " + devices : "";
    if (full && person.more) {
      const { department, level, joined, posts, comments, followers, questions, bought, badge, limited } = person.more, study = [department, level ? level.replace(/\s*level$/i, "") + " level" : ""].filter(Boolean).join(", ");
      const did = [posts ? count(posts, "post") : "", comments ? count(comments, "comment") : "", followers ? count(followers, "follower") : "", questions ? count(questions, "question") + " to Kira" : "", bought ? count(bought, "purchase") : ""].filter(Boolean).join(", ");
      return `- **${person.name}**${person.username ? " (@" + person.username + ")" : ""}${badge ? ", verified" : ""}, ${short(person.school)}. ${study ? study + ". " : "No department or level filled in. "}Joined ${whenWas(joined)}${usage ? ", used the app " + usage.slice(2) : ", has not used the app in this time"}. ${did ? did.charAt(0).toUpperCase() + did.slice(1) : "Nothing posted or asked yet"}.${limited ? " Restricted: " + limited.toLowerCase() + "." : ""}`;
    }
    return `- ${person.name}${person.username ? " (@" + person.username + ")" : ""}, ${short(person.school)}: ${action[metric]} at ${when(person.last)}${usage}`;
  });
  const summary = metric === "online" || full ? [] : [
    ...(metric !== "signins" ? [count(found.signins, "person", "people") + " signed in"] : []),
    ...(metric !== "activity" ? [count(found.active, "person", "people") + " used the app"] : []),
    ...(metric !== "registrations" ? [count(found.newAccounts, "new account")] : []),
  ];
  return [
    `${found.total ? count(found.total, "person", "people") : "Nobody"} ${action[metric]}${where} ${span}${list.length ? ":" : "."}`,
    ...list, ...(found.total > list.length ? [`Showing ${list.length} of ${found.total}, most recent first.`] : []),
    ...(summary.length ? ["Same period: " + summary.join(", ") + "."] : []),
  ].join("\n");
}

export const visitTools: Tool[] = [
  tool("who_was_active", "Names, schools and counts for one cohort. signins = distinct successful logins, activity = app usage including returning sessions, registrations = new accounts, online = app usage in six minutes. Keep the previous metric, school and period for follow ups.", { period: { type: "string", enum: [...periods] }, metric: { type: "string", enum: [...metrics] }, school: schoolText }, ["period"],
    z.object({ period: z.enum(periods), metric: z.enum(metrics).optional(), school: optional }), async (turn, value) => {
      const wanted = await findSchool(turn, value.school), scope = await resolveAdminScope(turn.env, turn.staff, wanted?.id, "users.view");
      const metric = value.metric ?? (/\b(?:log(?:ged)?|sign(?:ed)?)[ -]?ins?\b/i.test(turn.question) ? "signins" : "activity");
      const found = await visitors(turn.env, { metric, period: value.period, scope, asOf: Date.now(), where: "", words: "" });
      return { period: value.period, metric, people: found.total, signins: found.signins, active: found.active, newAccounts: found.newAccounts, names: found.people.map(({ id, ...person }) => ({ personId: id, ...person })) };
    }),
];
