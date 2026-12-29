import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "./database";
import { renderTransactionalEmail } from "./email-template";
import { AppError } from "./errors";
import { seal, unseal } from "./sealed";

/** People may answer our emails. What they write joins the support conversation, and Noah tells the owner like any other request. */
export type Mail = { messageId: string; from: string; fromName: string | null; subject: string; text: string; references: string[]; automatic: boolean; trusted: boolean };
export type MailState = { at?: string; problem?: string | null; received?: number };
type MailSettings = { address: string | null; secret: string | null; key: string | null; state: MailState };
const PURPOSE = "support-mail", uuid = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";

export async function mailSettings(env: Bindings): Promise<MailSettings> {
  const row = firstRow(await database(env).execute<{ mail_address: string | null; mail_secret_cipher: string | null; mail_key_cipher: string | null; mail_state: MailState }>(sql`select mail_address,mail_secret_cipher,mail_key_cipher,mail_state from app_private.noah_settings where singleton`));
  const [secret, key] = await Promise.all([unseal(env, PURPOSE, row?.mail_secret_cipher ?? null), unseal(env, PURPOSE, row?.mail_key_cipher ?? null)]);
  return { address: row?.mail_address ?? null, secret: secret ?? null, key: key ?? null, state: row?.mail_state ?? {} };
}
/** Where people may write back to, or null while no address is connected. */
export const inboxAddress = (env: Bindings) => database(env).execute<{ mail_address: string | null }>(sql`select mail_address from app_private.noah_settings where singleton`).then((rows) => firstRow(rows)?.mail_address ?? null, () => null);
export async function saveMailSettings(env: Bindings, actor: string, value: { address: string; secret: string | null; key: string | null } | null) {
  const [secret, key] = await Promise.all([value?.secret ? seal(env, PURPOSE, value.secret) : null, value?.key ? seal(env, PURPOSE, value.key) : null]);
  await database(env).execute(value
    ? sql`update app_private.noah_settings set mail_address=${value.address.toLowerCase()},mail_secret_cipher=coalesce(${secret},mail_secret_cipher),mail_key_cipher=coalesce(${key},mail_key_cipher),mail_state=mail_state||'{"problem":null}'::jsonb,updated_by=${actor}::uuid,updated_at=now() where singleton`
    : sql`update app_private.noah_settings set mail_address=null,mail_secret_cipher=null,mail_key_cipher=null,mail_state='{}'::jsonb,updated_by=${actor}::uuid,updated_at=now() where singleton`);
}
const noteState = (env: Bindings, problem: string | null) => database(env).execute(sql`update app_private.noah_settings set mail_state=jsonb_build_object('at',now(),'problem',${problem}::text,'received',coalesce((mail_state->>'received')::int,0)+${problem ? 0 : 1}) where singleton`).then(() => undefined, () => undefined);

/** Plain words of an HTML email, for mail programs that send no text part. */
export const plainWords = (html: string) => html.replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ").replace(/<blockquote[\s\S]*$/i, "").replace(/<br\s*\/?>|<\/(?:p|div|li|tr|h[1-6])>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#0?39;|&apos;/gi, "'").replace(/&amp;/gi, "&").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
/** Only what the person wrote now. The email they answered hangs below it and is left out. */
export function newWords(text: string) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n"), kept: string[] = [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!, next = lines[index + 1] ?? "";
    if (/^\s*>/.test(line) || /^-{2,}\s*(?:original message|forwarded message)/i.test(line.trim()) || /^_{10,}$/.test(line.trim())) break;
    // "On Tue, 29 Dec 2026 at 15:30, KampusOne <hello@…> wrote:" may be broken over two lines.
    if (/^\s*on\b.{6,200}\bwrote:\s*$/i.test(line) || (/^\s*on\b.{6,200}$/i.test(line) && /\bwrote:\s*$/i.test(next))) break;
    if (/^\s*from:\s.+@/i.test(line) && /^\s*(?:sent|date|to|subject):/i.test(next)) break;
    if (/^--\s?$/.test(line)) break;
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
const addressOf = (value: string) => { const found = /<([^<>\s]+@[^<>\s]+)>\s*$/.exec(value) ?? /^\s*([^<>\s]+@[^<>\s]+)\s*$/.exec(value); return found ? found[1]!.toLowerCase() : null; };
const nameOf = (value: string) => value.replace(/<[^<>]*>\s*$/, "").replace(/^["'\s]+|["'\s]+$/g, "").slice(0, 200) || null;
/** The receiving server checks who really sent it. Without a passed check the message is kept, with a warning beside it. */
export function sentByOwner(headers: Record<string, string>, from: string) {
  const domain = from.split("@")[1] ?? "", result = (headers["authentication-results"] ?? headers["arc-authentication-results"] ?? "").toLowerCase();
  if (!result || !domain) return false;
  return /\bdmarc=pass\b/.test(result) || (/\bdkim=pass\b/.test(result) && new RegExp("header\\.(?:d|i)=@?(?:[a-z0-9-]+\\.)*" + domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(result));
}
type Received = { from?: string; subject?: string; text?: string | null; html?: string | null; message_id?: string; headers?: Record<string, unknown> | null };
export function readReceived(value: Received): Mail | null {
  const headers = Object.fromEntries(Object.entries(value.headers ?? {}).map(([name, content]) => [name.toLowerCase(), Array.isArray(content) ? content.join(" ") : String(content ?? "")]));
  const full = headers.from || value.from || "", from = addressOf(full) ?? addressOf(value.from ?? "");
  if (!from) return null;
  const words = newWords(value.text?.trim() ? value.text : plainWords(value.html ?? ""));
  const automatic = /^(?!no\b)./i.test((headers["auto-submitted"] ?? "").trim()) || /\b(?:bulk|junk|list|auto_reply)\b/i.test(headers.precedence ?? "") || Boolean(headers["list-id"]) || /^(?:mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i.test(from);
  return { messageId: (value.message_id || headers["message-id"] || "").trim().slice(0, 500), from, fromName: nameOf(full), subject: (value.subject ?? headers.subject ?? "").replace(/\s+/g, " ").trim().slice(0, 300), text: words.slice(0, 19_000), references: [...`${headers.references ?? ""} ${headers["in-reply-to"] ?? ""}`.matchAll(/<([^<>\s]+)>/g)].map((found) => found[1]!), automatic, trusted: sentByOwner(headers, from) };
}

const appealWords = /\bappeal|taken? down|took down|remov|delet|\bban|suspend|restrict|blocked|locked|mistake|unfair|put (?:it|my post) back|restore/i;
/** Joins a mail to a support conversation, or keeps it for the owner when nobody with an account sent it. */
export async function takeIn(env: Bindings, mail: Mail): Promise<{ state: "AGAIN" | "IGNORED" | "JOINED" | "NEW"; requestId: string | null }> {
  const db = database(env);
  // Forty mails a day from one address are enough. More would only be somebody filling the inbox.
  const saved = firstRow(await db.execute<{ id: string; state: string }>(sql`insert into app_private.support_emails(message_id,sender,sender_name,subject,body,trusted,state) select ${mail.messageId || crypto.randomUUID()},${mail.from},${mail.fromName},${mail.subject},${mail.text},${mail.trusted},case when ${mail.automatic || !mail.text} or (select count(*) from app_private.support_emails where sender=${mail.from} and received_at>now()-interval '1 day')>=40 then 'IGNORED' else 'NEW' end on conflict(message_id) do nothing returning id,state`));
  if (!saved) return { state: "AGAIN", requestId: null };
  if (saved.state === "IGNORED") return { state: "IGNORED", requestId: null };
  const person = firstRow(await db.execute<{ id: string; school: string | null }>(sql`select u.id,p.university_id school from public.users u left join public.profiles p on p.user_id=u.id where lower(u.email)=${mail.from} and u.deleted_at is null limit 1`));
  if (!person) {
    await db.execute(sql`insert into app_private.noah_alerts(kind,title,body,path,dedupe_key) values('SUPPORT',${("Email from " + (mail.fromName ?? mail.from)).slice(0, 190)},${(mail.subject ? "“" + mail.subject + "” " : "") + mail.text.slice(0, 900)},${"/admin/support?mail=" + saved.id},${"mail:" + saved.id}) on conflict(dedupe_key) do nothing`);
    return { state: "NEW", requestId: null };
  }
  const named = mail.references.map((entry) => new RegExp("^support-(" + uuid + ")@", "i").exec(entry)?.[1]).find(Boolean) ?? null, decision = mail.references.some((entry) => /^decision-/i.test(entry)), appeal = decision || appealWords.test(mail.subject + " " + mail.text);
  const known = firstRow(await db.execute<{ id: string }>(sql`select id from public.support_requests where user_id=${person.id}::uuid and (id=${named}::uuid or (${named === null} and status<>'RESOLVED' and last_message_at>now()-interval '30 days' and (category='APPEAL')=${appeal})) order by (id=${named}::uuid) desc nulls last,last_message_at desc nulls last limit 1`));
  const words = (mail.text + (mail.trusted ? "" : "\n\n(This came by email, and the mail service could not confirm the sender.)")).slice(0, 3990), key = saved.id;
  let requestId = known?.id ?? null;
  if (requestId) await db.execute(sql`select message_id from app_private.support_post_message(${requestId}::uuid,${person.id}::uuid,'STUDENT',${words},${key}::uuid,null)`);
  else requestId = firstRow(await db.execute<{ id: string }>(sql`select id from app_private.support_open_request(${person.id}::uuid,${person.school}::uuid,${appeal ? "APPEAL" : "ACCOUNT"},${(mail.subject.replace(/^(?:(?:re|fw|fwd)\s*:\s*)+/i, "").trim() || "Email from " + (mail.fromName ?? "a student")).slice(0, 158).padEnd(3, ".")},${words.padEnd(5, ".")},${key}::uuid)`))?.id ?? null;
  // One short receipt for each new conversation, so the person knows that somebody will read it.
  await db.execute(sql`with joined as (update app_private.support_emails set user_id=${person.id}::uuid,request_id=${requestId}::uuid,state='JOINED' where id=${saved.id}::uuid returning id)
    insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key) select ${person.id}::uuid,'EMAIL',${"Re: " + (mail.subject.replace(/^(?:(?:re|fw|fwd)\s*:\s*)+/i, "").trim() || "Your message").slice(0, 150)},${appeal ? "We have your appeal. Somebody on the team will look at it again and answer you here. You can add to it by replying to this email." : "We have your message. Somebody on the team will read it and answer you here. You can add to it by replying to this email."},${"support-mail:" + requestId + ":receipt"} from joined where ${known === undefined} on conflict(dedupe_key) do nothing`);
  return { state: "JOINED", requestId };
}

/** Fetches a received email from the mail service. Its webhook names the email but leaves out the words. */
export async function fetchReceived(env: Bindings, emailId: string) {
  const settings = await mailSettings(env), key = settings.key ?? env.RESEND_API_KEY;
  if (!key) throw new AppError(503, "PROVIDER_UNAVAILABLE", "The mail service is not connected.");
  const response = await fetch("https://api.resend.com/emails/receiving/" + encodeURIComponent(emailId), { headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) {
    const problem = response.status === 401 || response.status === 403 ? "The mail key may only send. In Resend, make a key with full access and paste it here." : "The mail service did not hand over an email (HTTP " + response.status + ").";
    await noteState(env, problem);
    throw new AppError(503, "PROVIDER_UNAVAILABLE", problem);
  }
  return (await response.json()) as Received;
}
export async function receive(env: Bindings, emailId: string) {
  const mail = readReceived(await fetchReceived(env, emailId));
  if (!mail) return { state: "IGNORED" as const, requestId: null };
  const taken = await takeIn(env, mail);
  await noteState(env, null);
  return taken;
}

/** People who wrote by email, or who cannot open the app now, get our answer by email too. */
export const answerByEmail = (env: Bindings, requestId: string, message: string) => database(env).execute(sql`insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)
  select r.user_id,'EMAIL',left('Re: '||r.subject,160),${message.slice(0, 3900)},'support-mail:'||r.id||':'||gen_random_uuid() from public.support_requests r where r.id=${requestId}::uuid
    and (exists(select 1 from app_private.support_emails e where e.request_id=r.id) or exists(select 1 from public.account_restrictions x where x.user_id=r.user_id and x.revoked_at is null and x.starts_at<=now() and (x.ends_at is null or x.ends_at>now())))`).then(() => undefined, () => console.warn(JSON.stringify({ level: "warn", event: "support.email_answer_failed", request: requestId })));
/** Tells the person by email what was taken down and how to appeal. The notification in the app says the same. */
export const tellByEmail = (env: Bindings, decision: { userId: string | null; what: string; kind: string; id: string; title: string; reason: string }) => decision.userId ? database(env).execute(sql`insert into app_private.notification_outbox(user_id,channel,subject,body,dedupe_key)
  select u.id,'EMAIL',${("Your " + decision.what + " was taken down").slice(0, 160)},left(${((decision.title ? "“" + decision.title.slice(0, 120) + "”: " : "") + decision.reason).slice(0, 3600)}||' If you think this is a mistake, '||case when exists(select 1 from app_private.noah_settings where singleton and mail_address is not null) then 'reply to this email or ' else '' end||'write to us in Help & support in the app. A person will look at it again.',3900),${"decision:" + decision.kind + ":" + decision.id + ":" + Date.now()}
  from public.users u where u.id=${decision.userId}::uuid and u.deleted_at is null and u.email_verified_at is not null on conflict(dedupe_key) do nothing`).then(() => undefined, () => console.warn(JSON.stringify({ level: "warn", event: "content.email_failed", kind: decision.kind, id: decision.id }))) : Promise.resolve(undefined);

/** Keeps an answer in the same mailbox conversation, and sends it back to the address Noah reads. */
export function mailThread(dedupeKey: string) {
  const support = new RegExp("^support-mail:(" + uuid + "):", "i").exec(dedupeKey)?.[1], decision = new RegExp("^decision:([A-Z_]+):(" + uuid + "):", "i").exec(dedupeKey);
  const id = support ? `<support-${support}@kampusone.app>` : decision ? `<decision-${decision[1]!.toLowerCase()}-${decision[2]}@kampusone.app>` : null;
  return id ? { References: id, "In-Reply-To": id } : null;
}

export type StrayMail = { id: string; sender: string; sender_name: string | null; subject: string; body: string; trusted: boolean; state: string; received_at: string };
/** Mail from people without an account. */
export const strayMails = (env: Bindings, all = false) => database(env).execute<StrayMail>(sql`select id,sender,sender_name,subject,left(body,4000) body,trusted,state,received_at from app_private.support_emails where user_id is null and ${all ? sql`state in ('NEW','ANSWERED')` : sql`state='NEW'`} order by received_at desc limit 40`).then((rows) => rows.rows);
export async function answerStray(env: Bindings, id: string, message: string) {
  const mail = firstRow(await database(env).execute<StrayMail & { message_id: string }>(sql`select id,message_id,sender,sender_name,subject,body,trusted,state,received_at from app_private.support_emails where id=${id}::uuid and user_id is null and state in ('NEW','ANSWERED')`));
  if (!mail) throw new AppError(404, "NOT_FOUND", "That email is not waiting any more.");
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) throw new AppError(503, "PROVIDER_UNAVAILABLE", "The mail service is not connected.");
  const subject = ("Re: " + (mail.subject.replace(/^(?:(?:re|fw|fwd)\s*:\s*)+/i, "") || "Your message")).slice(0, 160), { address } = await mailSettings(env), reply = address ?? env.RESEND_REPLY_TO;
  const response = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(10_000), headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json", "Idempotency-Key": "stray-mail-" + id + "-" + (await crypto.subtle.digest("SHA-256", new TextEncoder().encode(message)).then((bytes) => [...new Uint8Array(bytes)].slice(0, 8).map((byte) => byte.toString(16).padStart(2, "0")).join(""))) },
    body: JSON.stringify({ from: env.RESEND_FROM_EMAIL, to: [mail.sender], subject, ...(reply ? { reply_to: reply } : {}), ...(mail.message_id.includes("@") ? { headers: { "In-Reply-To": /^</.test(mail.message_id) ? mail.message_id : `<${mail.message_id}>`, References: /^</.test(mail.message_id) ? mail.message_id : `<${mail.message_id}>` } } : {}), ...renderTransactionalEmail({ subject, label: "Campus One Support", heading: subject.replace(/^Re: /, ""), intro: message, note: "Reply to this email to answer us." }) }) });
  if (!response.ok) throw new AppError(503, "PROVIDER_UNAVAILABLE", "The mail service did not take the answer (HTTP " + response.status + "). Try again.");
  await database(env).execute(sql`update app_private.support_emails set state='ANSWERED' where id=${id}::uuid`);
  return mail;
}
