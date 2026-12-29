import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { noahSettings, saveChannel, type NoahSettings } from "./settings";
import { postSlack, slack, slackProblem, type SlackReply } from "./slack";

/** Slack's own names of what the app may do, and why Noah needs each one. */
export const slackScopes: readonly [scope: string, why: string][] = [
  ["chat:write", "Post messages"], ["channels:read", "See public channels"], ["groups:read", "See private channels he was invited to"], ["app_mentions:read", "Hear you when you mention him"],
  ["im:history", "Read what you send him directly"], ["im:write", "Open a direct chat with you"], ["commands", "Answer /noah"],
];
export type SlackChannel = { id: string; name: string; private: boolean; member: boolean };
export type SlackTrouble = { code: string; message: string; missing: string[] };
export type SlackState = { at?: string; problem?: SlackTrouble | null; scopes?: string[] | null; missing?: string[]; channels?: number; member?: number; appId?: string | null; delivery?: { at: string; ok: boolean; code: string | null; message: string | null } };

const rest = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** One question to Slack. A short limit is waited out once, and no answer becomes an error with a name. */
async function answer(token: string, method: string, body: Record<string, unknown> = {}, pause: (ms: number) => Promise<unknown> = rest): Promise<SlackReply> {
  const ask = () => slack(token, method, body).catch((): SlackReply => ({ ok: false, error: "unreachable" })), first = await ask();
  if (first.error !== "ratelimited" || Number(first.wait ?? 0) > 5) return first;
  await pause(Number(first.wait ?? 1) * 1000);
  return ask();
}
const words = (value: unknown) => (typeof value === "string" ? value.split(",").map((part) => part.trim()).filter(Boolean) : []);
export function slackTrouble(reply: SlackReply, missing: string[] = []): SlackTrouble {
  const code = reply.error ?? "unknown_error", lacks = missing.length ? missing : words(reply.needed);
  return { code, missing: lacks, message: slackProblem(code) + (code === "missing_scope" && lacks.length ? " It needs " + lacks.join(" and ") + "." : "") };
}
/** Only the name of the fault and of the permission. Never a token, a message or a channel name. */
const report = (method: string, trouble: SlackTrouble) => console.warn(JSON.stringify({ level: "warn", event: "noah.slack_problem", method, error: trouble.code, missing: trouble.missing }));

/** Every channel Noah can see: public ones, and private ones he was invited to. It reads page after page and never hides an error. */
export async function listChannels(token: string, options: { pages?: number; wait?: (ms: number) => Promise<unknown> } = {}): Promise<{ channels: SlackChannel[]; problem: SlackTrouble | null; scopes: string[] | null }> {
  const found = new Map<string, SlackChannel>();
  let types = "public_channel,private_channel", cursor = "", scopes: string[] | null = null, problem: SlackTrouble | null = null;
  for (let page = 0; page < (options.pages ?? 15); ) {
    const reply = await answer(token, "conversations.list", { types, exclude_archived: true, limit: 200, ...(cursor ? { cursor } : {}) }, options.wait);
    scopes = reply.scopes ?? (reply.provided ? words(reply.provided) : scopes);
    if (!reply.ok) {
      const both = types.includes(","), missing = reply.error === "missing_scope" ? ["channels:read", "groups:read"].filter((scope) => !(scopes ?? []).includes(scope)) : [];
      // With only one of the two permissions, that half still works. The other half is named, not hidden.
      if (reply.error === "missing_scope" && both && missing.length === 1 && scopes) { problem = slackTrouble(reply, missing); types = missing[0] === "groups:read" ? "public_channel" : "private_channel"; continue; }
      problem = slackTrouble(reply, missing);
      break;
    }
    for (const row of (reply.channels ?? []) as { id?: string; name?: string; is_private?: boolean; is_member?: boolean }[]) if (row.id && row.name) found.set(row.id, { id: row.id, name: row.name, private: row.is_private === true, member: row.is_member === true || row.is_private === true });
    cursor = ((reply.response_metadata as { next_cursor?: string } | undefined)?.next_cursor ?? "").trim(); page++;
    if (!cursor) break;
  }
  if (problem) report("conversations.list", problem);
  return { channels: [...found.values()].sort((a, b) => Number(b.member) - Number(a.member) || a.name.localeCompare(b.name)), problem, scopes };
}

const keep = (env: Bindings, state: SlackState) => database(env).execute(sql`update app_private.noah_settings set slack_state=slack_state||${JSON.stringify(state)}::jsonb where singleton`).then(() => undefined, () => undefined);
/** Asks Slack who Noah is, what he may do and which channels he sees. The result is kept, so the dashboard shows it at once next time. */
export async function checkSlack(env: Bindings, settings: NoahSettings) {
  if (!settings.token) throw new AppError(409, "CONFLICT", "Paste the Slack keys first.");
  const me = await answer(settings.token, "auth.test");
  if (!me.ok) {
    const problem = slackTrouble(me);
    report("auth.test", problem);
    await keep(env, { at: new Date().toISOString(), problem, scopes: null, missing: [], channels: 0, member: 0 });
    return { channels: [] as SlackChannel[], problem, scopes: null, missing: [] as string[], appId: null as string | null };
  }
  const [list, bot] = await Promise.all([listChannels(settings.token), typeof me.bot_id === "string" ? answer(settings.token, "bots.info", { bot: me.bot_id }) : null]);
  const scopes = me.scopes ?? list.scopes, missing = scopes ? slackScopes.map(([scope]) => scope).filter((scope) => !scopes.includes(scope)) : list.problem?.missing ?? [];
  const appId = (bot?.bot as { app_id?: string } | undefined)?.app_id ?? null;
  await keep(env, { at: new Date().toISOString(), problem: list.problem, scopes, missing, channels: list.channels.length, member: list.channels.filter((channel) => channel.member).length, ...(appId ? { appId } : {}) });
  return { ...list, scopes, missing, appId };
}

/** Accepts a channel ID, a link copied in Slack, or <#C123|name>. */
export function channelId(value: string) {
  const clean = value.trim(), found = /(?:^|\/archives\/|<#|\/client\/[A-Z0-9]+\/)([CGD][A-Z0-9]{7,20})(?:$|[/?|>#])/.exec(clean);
  return found?.[1] ?? null;
}
/** What happened to the last message, for the dashboard. */
export const keepDelivery = (env: Bindings, reply: { ok: boolean; error?: string }) => keep(env, { delivery: { at: new Date().toISOString(), ok: reply.ok, code: reply.ok ? null : reply.error ?? "unknown_error", message: reply.ok ? null : slackProblem(reply.error) } });
/** Posts to the channel and says exactly what Slack answered. */
export async function postOrExplain(env: Bindings, token: string, channel: string, text: string) {
  const sent: SlackReply = await postSlack(token, { channel, text }).catch(() => ({ ok: false, error: "unreachable" }));
  await keepDelivery(env, sent);
  if (sent.ok) return String(sent.ts ?? "");
  const trouble = slackTrouble(sent);
  report("chat.postMessage", trouble);
  throw new AppError(400, "BAD_REQUEST", trouble.message + " (Slack error: " + trouble.code + ")");
}
/** Uses a channel for alerts. It is saved only after a message really arrived there. */
export async function chooseChannel(env: Bindings, settings: NoahSettings, id: string, known?: string) {
  if (!settings.token) throw new AppError(409, "CONFLICT", "Paste the Slack keys first.");
  const about = await answer(settings.token, "conversations.info", { channel: id }), info = about.channel as { name?: string; is_member?: boolean; is_private?: boolean; is_archived?: boolean } | undefined;
  if (info?.is_archived) throw new AppError(400, "BAD_REQUEST", slackProblem("is_archived"));
  // A public channel can be joined without an invitation. For a private one Slack says no, and the message below explains it.
  if (about.ok && info && !info.is_member && !info.is_private) await answer(settings.token, "conversations.join", { channel: id });
  await postOrExplain(env, settings.token, id, "Noah here. I will post Campus One alerts in this channel. Mention me or send me a direct message when you need something.");
  const channel = { id, name: (info?.name ?? known ?? "").trim().replace(/^#/, "") || id };
  await saveChannel(env, channel);
  return channel;
}
export const lastSlackEvent = (env: Bindings) => database(env).execute<{ at: string | null }>(sql`select max(received_at)::text at from app_private.noah_slack_events`).then((rows) => firstRow(rows)?.at ?? null);

/** Looks at the connection once a day, and every hour while something is missing. The page then shows the answer at once. */
export async function watchSlack(env: Bindings) {
  const settings = await noahSettings(env);
  if (!settings.enabled || !settings.token) return "not connected";
  const state = settings.slackState, age = state.at ? Date.now() - Date.parse(state.at) : Infinity, healthy = state.at && !state.problem && !state.missing?.length && settings.channel;
  if (age < (healthy ? 24 : 1) * 3_600_000) return "checked lately";
  const check = await checkSlack(env, settings);
  console.info(JSON.stringify({ level: "info", event: "noah.slack_checked", problem: check.problem?.code ?? null, missing: check.missing, channels: check.channels.length, member: check.channels.filter((channel) => channel.member).length, chosen: Boolean(settings.channel) }));
  return check.problem?.code ?? "fine";
}
