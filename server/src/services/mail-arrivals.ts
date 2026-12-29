import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "../lib/database";
import { mailSettings } from "../lib/support-mail";
import { reconcileEmailEvents } from "./broadcast-delivery";

/**
 * The mail service says "taken" at once and "delivered" some seconds later. Its webhook tells us when it is
 * connected. Without it we ask: one question brings the last event of a hundred emails.
 */
export type ArrivalsState = { at?: string; /** The key may only send, so nobody can ask with it. */ blocked?: boolean; problem?: string | null; found?: number; /** Where the next question goes on in a long list. */ after?: string | null };
export const arrivalsState = (env: Bindings) => database(env).execute<{ arrivals_state: ArrivalsState }>(sql`select arrivals_state from app_private.noah_settings where singleton`).then((rows) => firstRow(rows)?.arrivals_state ?? {}, () => ({}) as ArrivalsState);
const HOUR = 3_600_000;
const meaning: Record<string, string> = { delivered: "email.delivered", opened: "email.delivered", clicked: "email.delivered", bounced: "email.bounced", complained: "email.complained", failed: "email.failed", suppressed: "email.suppressed", canceled: "email.failed" };

export async function checkArrivals(env: Bindings, now = Date.now(), fetcher: typeof fetch = fetch) {
  if (env.UNIFIED_SCHEMA_READY !== "true" || !env.RESEND_API_KEY) return "no mail service";
  const db = database(env);
  const open = firstRow(await db.execute<{ total: number; oldest: string | null; newest: string | null; state: ArrivalsState }>(sql`select count(r.id)::int total,min(r.accepted_at)::text oldest,max(r.accepted_at)::text newest,(select arrivals_state from app_private.noah_settings where singleton) state
    from app_private.email_recipients r where r.status='ACCEPTED' and r.provider_email_id is not null and r.accepted_at>now()-interval '3 days' and r.accepted_at<now()-interval '15 seconds'`))!;
  if (!open.total) return "nothing open";
  // Most emails arrive within a minute. After twenty minutes the slow ones are looked at every quarter of an hour.
  const state = open.state ?? {}, last = state.at ? Date.parse(state.at) : 0, fresh = now - Date.parse(open.newest!) < 20 * 60_000;
  if (now - last < (state.blocked ? 6 * HOUR : fresh ? 45_000 : 15 * 60_000)) return "asked lately";
  const keys = [env.RESEND_API_KEY.trim(), (await mailSettings(env).catch(() => null))?.key?.trim()].filter((key): key is string => Boolean(key));
  const seen: { id: string; event: string }[] = [], until = Date.parse(open.oldest!) - 10 * 60_000;
  // A run on the free plan may only ask fifty things in all, so a long list is read over several minutes.
  const pages = env.WORKERS_PAID === "true" ? 20 : 3;
  let problem: string | null = null, blocked = false, after: string | null = null;
  for (const key of keys) {
    problem = null; blocked = false; after = state.after ?? null;
    for (let page = 0; page < pages; page++) {
      const response = await fetcher("https://api.resend.com/emails?limit=100" + (after ? "&after=" + encodeURIComponent(after) : ""), { headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
      if (!response?.ok) { await response?.body?.cancel().catch(() => undefined); blocked = response?.status === 401 || response?.status === 403; problem = response ? "HTTP " + response.status : "no answer"; break; }
      const answer = await response.json<{ has_more?: boolean; data?: { id?: string; last_event?: string | null; created_at?: string }[] }>(), list = answer.data ?? [];
      seen.push(...list.flatMap((entry) => (entry.id && meaning[entry.last_event ?? ""] ? [{ id: entry.id, event: meaning[entry.last_event!]! }] : [])));
      const end = list.at(-1);
      after = answer.has_more && end?.id && !(Date.parse(end.created_at ?? "") < until) ? end.id : null;
      if (!after) break;
    }
    if (!blocked) break;
  }
  let found = 0;
  if (seen.length) {
    // The same records as from the webhook, so an address that bounced is not written to again.
    const logged = (await db.execute<{ id: string }>(sql`with seen as (select distinct on (x.id) x.id,x.event from jsonb_to_recordset(${JSON.stringify(seen)}::jsonb) x(id text,event text)),
      logged as (insert into app_private.email_delivery_events(event_id,provider_email_id,event_type,occurred_at,recipient_email) select 'asked:'||s.id||':'||s.event,s.id,s.event,now(),lower(r.email) from seen s join app_private.email_recipients r on r.provider_email_id=s.id and r.status='ACCEPTED' on conflict(event_id) do nothing returning provider_email_id,event_type,recipient_email),
      suppressed as (insert into app_private.email_suppressions(email,reason,provider_email_id) select distinct on (l.recipient_email) l.recipient_email,l.event_type,l.provider_email_id from logged l where l.event_type in ('email.bounced','email.complained','email.suppressed') on conflict(email) do nothing)
      select provider_email_id id from logged`)).rows;
    found = logged.length;
    if (found) await reconcileEmailEvents(env, logged.map((row) => row.id));
  }
  await db.execute(sql`update app_private.noah_settings set arrivals_state=${JSON.stringify({ at: new Date(now).toISOString(), blocked, problem, found, after: blocked || problem ? null : after } satisfies ArrivalsState)}::jsonb where singleton`);
  console.info(JSON.stringify({ level: "info", event: "mail.arrivals", open: open.total, found, blocked, problem }));
  return found;
}
