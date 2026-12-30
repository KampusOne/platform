import { z } from "@kampusone/contracts";
import { sql } from "drizzle-orm";
import { resolveAdminScope } from "../lib/admin-access";
import { database, firstRow } from "../lib/database";
import { insightPeriod, type PeriodKey } from "../lib/insights";
import type { Bindings } from "../types";
import { shortNames } from "./places";
import { clockOf } from "./say";
import { findSchool, optional, school as schoolText, tool, type Tool } from "./tools";
import { count } from "./words";

/** Somebody who was in the app. To the owner "logged in" means this: people stay signed in for weeks. */
export type Visitor = { id: string; name: string; username: string | null; school: string | null; minutes: number; last: string; devices: string[]; joined: boolean };
export type Visits = { people: Visitor[]; total: number; newAccounts: number };
export async function visitors(env: Bindings, period: PeriodKey, scope: string | null, limit = 30): Promise<Visits> {
  const { start, end } = insightPeriod(period);
  const found = firstRow(await database(env).execute<{ total: number; fresh: number; people: Visitor[] | null }>(sql`with seen as (
      select g.user_id,sum(g.seconds) seconds,max(g.ended_at) last,array_agg(distinct g.platform) devices from app_private.foreground_usage_samples g
      where g.ended_at>=${start}::timestamptz and g.started_at<${end}::timestamptz group by g.user_id),
    shown as (select s.*,coalesce(p.display_name,p.username,'Someone') name,p.username,u.name school,p.university_id,a.created_at from seen s join public.users a on a.id=s.user_id and a.deleted_at is null left join public.profiles p on p.user_id=s.user_id left join public.universities u on u.id=p.university_id
      where ${scope}::uuid is null or p.university_id=${scope}::uuid)
    select (select count(*)::int from shown) total,
      (select count(*)::int from public.users n left join public.profiles p on p.user_id=n.id where n.deleted_at is null and n.created_at>=${start}::timestamptz and n.created_at<${end}::timestamptz and (${scope}::uuid is null or p.university_id=${scope}::uuid)) fresh,
      (select jsonb_agg(x) from (select user_id id,name,username,school,greatest(1,round(seconds/60))::int minutes,last,devices,created_at>=${start}::timestamptz joined from shown order by last desc limit ${limit}) x) people`));
  return { people: found?.people ?? [], total: found?.total ?? 0, newAccounts: found?.fresh ?? 0 };
}
const machine: Record<string, string> = { android: "Android", ios: "iPhone", web: "web" };
const short = (name: string | null) => (name ? shortNames({ id: "", name })[0] ?? name : "no school yet");
/** "Five people used the app today", each with school, minutes and when it was last. */
export function sayVisits(found: Visits, words: string, where = "", most = 12): string {
  const today = /today|this morning/.test(words), when = (last: string) => (today ? clockOf(Date.parse(last)) : new Date(last).toLocaleDateString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short" }) + ", " + clockOf(Date.parse(last)));
  if (!found.total) return `Nobody has opened the app${where} ${words}.${found.newAccounts ? ` ${count(found.newAccounts, "new account")} came in.` : ""}`;
  const list = found.people.slice(0, most).map((person) => `- ${person.name}${person.username ? " (@" + person.username + ")" : ""}, ${short(person.school)}: ${count(person.minutes, "minute")}, last at ${when(person.last)}${person.devices.length ? " on " + person.devices.map((device) => machine[device] ?? device).join(" and ") : ""}${person.joined ? ", new" : ""}`);
  return `${count(found.total, "person", "people")} logged in and used the app${where} ${words}:\n${list.join("\n")}${found.total > list.length ? `\nand ${found.total - list.length} more.` : ""}\n${found.newAccounts ? count(found.newAccounts, "new account") + (found.newAccounts === 1 ? " was" : " were") + " opened" : "Nobody opened a new account"} ${words}.`;
}

export const visitTools: Tool[] = [
  tool("who_was_active", "Who logged in or used the app in a period: names, schools, minutes, device and when they were last there, and how many new accounts were opened. Use it for 'who logged in today', 'what are their names', 'which school are they from'.", { period: { type: "string", enum: ["today", "yesterday", "7d", "30d"] }, school: schoolText }, ["period"],
    z.object({ period: z.enum(["today", "yesterday", "7d", "30d"]), school: optional }), async (turn, value) => {
      const wanted = value.school && !/^all\b/i.test(value.school) ? await findSchool(turn, value.school) : null, scope = await resolveAdminScope(turn.env, turn.staff, wanted?.id ?? undefined, "users.view");
      const found = await visitors(turn.env, value.period, scope);
      return { period: value.period, people: found.total, newAccounts: found.newAccounts, names: found.people.map((person) => ({ name: person.name, username: person.username, school: person.school, minutes: person.minutes, lastSeen: person.last, device: person.devices.map((device) => machine[device] ?? device).join(", "), ...(person.joined ? { newAccount: true } : {}) })) };
    }),
];
