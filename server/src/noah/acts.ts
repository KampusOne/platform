import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database } from "../lib/database";
import type { Prepared } from "./actions";
import { count } from "./words";

/** What Noah prepared or did, and how each one ended. He reads this before he answers, so nothing is done twice. */
export type Act = {
  id: string; kind: string; title: string; status: string; expired: boolean; created_at: string; decided_at: string | null; message: string | null; error: string | null; here: boolean; preview: { lines?: { label: string; value: string }[]; body?: string } | null;
  campaign_id: string | null; subject: string | null; body: string | null; campaign: string | null; people: number | null; accepted: number | null; delivered: number | null; failed: number | null;
};
const columns = sql`a.id,a.kind,a.title,a.status,a.expires_at<now() expired,a.created_at::text,a.decided_at::text,a.result->>'message' message,a.error,a.preview,c.id campaign_id,c.subject,left(c.body,2400) body,c.status campaign,r.people,r.accepted,r.delivered,r.failed`;
const joined = sql`app_private.noah_actions a left join app_private.email_campaigns c on a.kind='email' and c.id=nullif(a.payload->>'campaignId','')::uuid
  left join lateral (select count(*)::int people,count(*) filter (where x.status in ('ACCEPTED','DELIVERED'))::int accepted,count(*) filter (where x.status='DELIVERED')::int delivered,count(*) filter (where x.status in ('BOUNCED','COMPLAINED','FAILED'))::int failed from app_private.email_recipients x where x.campaign_id=c.id and x.status<>'PREVIEW' and not x.is_test) r on c.id is not null`;
export const recentActs = (env: Bindings, staffId: string, threadId: string | null, limit = 12) => database(env).execute<Act>(sql`select ${columns},coalesce(a.thread_id=${threadId}::uuid,false) here from ${joined}
  where a.requested_by=${staffId}::uuid and a.created_at>now()-interval '14 days' and (a.thread_id=${threadId}::uuid or a.created_at>now()-interval '4 days') order by a.created_at desc limit ${limit}`).then((rows) => rows.rows);
export const oneAct = (env: Bindings, staffId: string, id: string) => database(env).execute<Act>(sql`select ${columns},false here from ${joined} where a.requested_by=${staffId}::uuid and a.id::text like ${id.toLowerCase() + "%"} order by a.created_at desc limit 2`).then((rows) => (rows.rows.length === 1 ? rows.rows[0]! : null));

const clock = (at: string) => new Date(at).toLocaleString("en-GB", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
export function actState(act: Act) {
  if (act.status === "PENDING") return act.expired ? "EXPIRED without being confirmed. Nothing happened." : "WAITING for him to press Confirm since " + clock(act.created_at) + ". Nothing has happened yet.";
  if (act.status === "CANCELLED") return "CANCELLED. Nothing happened.";
  if (act.status === "FAILED") return "FAILED: " + (act.error ?? "no reason was given") + ".";
  if (act.status === "RUNNING") return "being carried out now.";
  const at = act.decided_at ? " " + clock(act.decided_at) : "";
  if (act.kind !== "email" || !act.campaign) return "DONE" + at + ". " + (act.message ?? "");
  const total = act.people ?? 0, went = act.accepted ?? 0;
  return (act.campaign === "COMPLETED" ? "SENT" + at + ". It is finished: " : act.campaign === "CANCELLED" ? "STOPPED. " : "SENDING since" + at + ": ") + went + " of " + count(total, "person", "people") + " reached the mail service" + (act.delivered ? ", " + act.delivered + " confirmed as delivered" : "") + (act.failed ? ", " + act.failed + " failed" : "") + ".";
}
export function actsText(acts: Act[]) {
  // On 31 December he told the owner twice that a notice had gone out. There was none, and only a list that says so can correct the chat.
  const none = acts.length < 12 ? ([["notice", "notification"], ["email", "email"]] as const).filter(([kind]) => !acts.some((act) => act.kind === kind)).map(([, words]) => words) : [];
  const missing = none.length ? "You prepared and sent no " + none.join(", no ") + " lately. If the chat says so, it is wrong." : "";
  if (!acts.length) return missing;
  return (missing ? missing + "\n" : "") + "What you already prepared or did, newest first. This list is right, even if the chat says something else:\n" + acts.map((act) => "- [" + act.id.slice(0, 8) + "] " + (act.kind === "email" && act.subject ? "email “" + act.subject + "”: " : act.title + ": ") + actState(act) + (act.here ? " (in this chat)" : "")).join("\n").slice(0, 3600);
}

const wordsOf = (text: string) => new Set(text.normalize("NFKC").toLowerCase().replace(/https?:\/\/\S+/g, " ").match(/[\p{L}\d]{3,}/gu) ?? []);
/** How much two texts say the same, from 0 to 1. */
export function similar(a: string, b: string) {
  const one = wordsOf(a), two = wordsOf(b);
  if (!one.size || !two.size) return 0;
  let shared = 0;
  for (const word of one) if (two.has(word)) shared++;
  return shared / Math.min(one.size, two.size);
}
const repeatable = new Set(["email", "notice", "news_post"]);
/** The earlier act that this one would repeat: the same kind, to the same readers, saying nearly the same, in the last three days. */
export async function repeats(env: Bindings, staffId: string, action: Prepared, words: { title: string; body: string }, except: string | null = null) {
  if (!repeatable.has(action.kind)) return null;
  const acts = (await recentActs(env, staffId, null, 30)).filter((act) => act.kind === action.kind && act.id !== except && !act.expired && ["PENDING", "RUNNING", "DONE"].includes(act.status) && Date.now() - Date.parse(act.created_at) < 3 * 86_400_000);
  return acts.find((act) => {
    const title = act.kind === "email" ? act.subject ?? "" : act.preview?.lines?.[0]?.value ?? act.title, body = act.kind === "email" ? act.body ?? "" : act.preview?.body ?? "";
    return title.trim().toLowerCase() === words.title.trim().toLowerCase() || similar(title + " " + body, words.title + " " + words.body) >= 0.72;
  }) ?? null;
}
/** Only his own words may ask for the same thing a second time. */
export const wantsAnother = (question: string) => /\b(?:again|resend|re-send|repeat it|another (?:one|email|mail|notice|post)|second (?:one|email|mail)|one more|new (?:one|email|mail)|different (?:one|email|mail)|send it twice)\b/i.test(question);
