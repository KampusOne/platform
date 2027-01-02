import { sql } from "drizzle-orm";
import type { AuthenticatedUser, Bindings } from "../types";
import { database, firstRow } from "../lib/database";
import { roomAgain } from "../lib/ai-allowance";
import { AppError } from "../lib/errors";
import { ourName } from "../lib/our-name";
import { NoThought, think, type ChatMessage, type Effort } from "./model";
import { actTools } from "./act-tools";
import { confirmAction } from "./actions";
import { actsText, recentActs, similar } from "./acts";
import { linksIn } from "../lib/open-link";
import { choose, menu, openTools } from "./toolbox";
import type { NoahSettings } from "./settings";
import type { ActionCard, Chart } from "./slack";
import { codeTools, deskTools } from "./desk-tools";
import { drawTools, type Drawn } from "./draw";
import { guide, handoffGuide, supportGuide } from "./guide";
import { newsTools } from "./news-tools";
import { noteTools } from "./note-tools";
import { lessonsFor } from "./lessons";
import { ambiguousIdentityQuestion, quickAnswer, saysYes, type About, type Link, type Memory, type Past, type Quick } from "./quick";
import { dueTask, LATER, planFollowUp, postpone, waitingFollowUps } from "./reminders";
import { sayJob } from "./say";
import { ownState } from "./senses";
import { postedLately, postedText } from "./headlines";
import { setUpTools } from "./set-up";
import { visitTools } from "./visits";
import { supportTalk } from "./support";
import { tools, type Source, type Turn } from "./tools";

export type Answer = { text: string; charts: Chart[]; actions: ActionCard[]; sources: Source[]; /** Pages of the dashboard that belong to it. */ links?: Link[]; /** What he drew for this answer. */ pictures?: Drawn[]; /** Prepared changes that were just confirmed or cancelled in words. */ settled?: string[]; /** Nothing to say yet: he tries again later. */ silent?: boolean };
/** One question being worked on. It is plain data, so a long job can rest and go on in another run. */
export type Job = {
  threadId: string; staffId: string; question: string; about: string | null; code: boolean; messages: ChatMessage[]; step: number; neurons: number; startedAt: number; found?: { kind: string; id: string }[]; /** How long he waited for a free moment to think, in milliseconds. */ waited: number;
  /** What the owner wrote lately here, the tool sets in front of Noah, the tools he used, and whether his answer was checked once. */ said: string; sets: string[]; used: string[]; checked: boolean; /** The draft he read in the last message and said yes to, when nothing was prepared for it. */ agreed?: string | undefined;
  charts: Chart[]; actions: ActionCard[]; sources: Source[]; links: string[]; pictures?: Drawn[]; person?: { id: string; name: string } | undefined; slack?: { channel: string; thread: string | null; ts?: string | undefined; /** Other messages that this answer covers. */ also?: string[] | undefined } | undefined;
};
const DAILY_LIMIT = 1500, STEPS = 9, CODE_STEPS = 26;
const every = [...tools, ...deskTools, ...actTools, ...newsTools, ...noteTools, ...visitTools, ...setUpTools, ...drawTools, openTools], toolByName = new Map([...every, ...codeTools].map((entry) => [entry.spec.function.name, entry]));

export async function staffMember(env: Bindings, userId: string): Promise<AuthenticatedUser | null> {
  const row = firstRow(await database(env).execute<{ id: string; email: string; roles: string[]; university_id: string | null; operator_roles: string[] }>(sql`select u.id,u.email,u.roles::text[] roles,p.university_id,
      coalesce((select array_agg(distinct o.role) from public.operator_roles o where o.user_id=u.id and (o.role<>'PLATFORM_ADMIN' or o.university_id is null) and (o.expires_at is null or o.expires_at>now())),'{}') operator_roles
    from public.users u left join public.profiles p on p.user_id=u.id and p.deleted_at is null
    where u.id=${userId}::uuid and u.deleted_at is null and u.status::text='ACTIVE' and not exists(select 1 from public.account_restrictions r where r.user_id=u.id and r.revoked_at is null and r.starts_at<=now() and (r.ends_at is null or r.ends_at>now()))
      and (exists(select 1 from public.operator_roles o where o.user_id=u.id and (o.expires_at is null or o.expires_at>now())) or exists(select 1 from app_private.staff_access a where a.user_id=u.id and a.status='ACTIVE'))`));
  return row ? { id: row.id, email: row.email, roles: row.roles ?? [], universityId: row.university_id, operatorRoles: row.operator_roles ?? [] } : null;
}

export async function openThread(env: Bindings, staff: AuthenticatedUser, options: { id?: string | null; slackKey?: string }) {
  const db = database(env);
  if (options.slackKey) return firstRow(await db.execute<{ id: string }>(sql`insert into app_private.noah_threads as t(owner,channel,slack_key,title) values(${staff.id}::uuid,'SLACK',${options.slackKey},'Slack') on conflict(slack_key) do update set updated_at=now() returning t.id`))!.id;
  if (options.id) {
    const own = firstRow(await db.execute<{ id: string }>(sql`select id from app_private.noah_threads where id=${options.id}::uuid and owner=${staff.id}::uuid and channel='ADMIN'`));
    if (!own) throw new AppError(404, "NOT_FOUND", "That chat with Noah is not available.");
    return own.id;
  }
  return firstRow(await db.execute<{ id: string }>(sql`insert into app_private.noah_threads(owner,channel) values(${staff.id}::uuid,'ADMIN') returning id`))!.id;
}

const readable = (error: unknown) => (error instanceof AppError ? error.message : "That lookup failed. Try it once more or say it is unavailable.");

const label: Record<string, string> = {
  open_link: "Opening the link", take_down: "Taking it down", put_back: "Putting it back", find_groups: "Looking through the groups", check_action: "Checking how it went", remind_me: "Setting the reminder", prepare_email: "Writing the email", set_badge: "Changing the badge", change_reach: "Changing the reach", trending_now: "Looking at what is trending",
  tag_people: "Setting the tag", people_with_tag: "Looking at the tags", my_list: "Opening your list", look_at_picture: "Looking at the picture",
  business_report: "Reading the numbers", look_up_data: "Looking through the data", find_people: "Finding the person", customer_record: "Opening the record", who_is_set_up: "Looking at the accounts", prepare_notice: "Writing the notification", change_news_readers: "Changing who sees it", campus_news: "Searching the news", newsroom: "Opening the newsroom", post_news: "Posting the news", edit_news: "Changing the story", look_for_news: "Reading the news", read_story: "Reading a story", scan_content: "Checking posts", content_to_review: "Checking posts",
  support_inbox: "Opening support", read_support: "Reading the conversation", reply_to_support: "Writing the reply", storage_report: "Measuring storage", system_health: "Checking the system", run_repair: "Running a repair", find_code: "Searching the code", list_code: "Looking through the code", read_code: "Reading the code", prepare_code_fix: "Preparing the repair", teach: "Saving what you taught",
};
const note = (db: ReturnType<typeof database>, threadId: string, words: string | null) => db.execute(sql`update app_private.noah_threads set working=${words ? JSON.stringify({ step: words, at: new Date().toISOString() }) : null}::jsonb where id=${threadId}::uuid`).then(() => undefined, () => undefined);

/** What was said and done here lately. */
export async function readMemory(env: Bindings, staff: AuthenticatedUser, threadId: string): Promise<Memory> {
  const [acts, start] = await Promise.all([
    recentActs(env, staff.id, threadId).catch(() => []),
    database(env).execute<{ requests: number; name: string | null; history: Past[] | null }>(sql`
    with used as (insert into app_private.noah_usage as u(day,requests) values((now() at time zone 'Africa/Lagos')::date,1) on conflict(day) do update set requests=u.requests+1 returning requests),
    recent as (select id,role,content,data,created_at from app_private.noah_messages where thread_id=${threadId}::uuid and created_at>now()-interval '3 days' order by id desc limit 16)
    select (select requests from used) requests,(select coalesce(nullif(btrim(first_name),''),split_part(btrim(display_name),' ',1)) from public.profiles where user_id=${staff.id}::uuid) name,(select jsonb_agg(jsonb_build_object('role',role,'content',left(content,4000),'data',data,'at',created_at) order by id) from recent) history`).then((rows) => firstRow(rows)!),
  ]);
  if (start.requests > DAILY_LIMIT) throw new AppError(429, "RATE_LIMITED", "I have reached today's limit of " + DAILY_LIMIT + " messages. I am back after midnight.");
  return { acts, name: start.name || "boss", history: (start.history ?? []).map((past) => ({ ...past, data: past.data ?? {} })) };
}
/** The words he uses when no model is free. They are no part of the talk and say nothing about its subject. */
const STUCK = /AI allowance is used up, and our backup|think with are not answering|That one needs thinking too|^I need to think for that one|^Not yet\. I can think|^I answer this one |^Kept\. (?:You get|\d)/;
/** Puts the question together with the chat, what was taught and the support request it belongs to. */
export async function beginJob(env: Bindings, settings: NoahSettings, staff: AuthenticatedUser, threadId: string, question: string, memory: Memory, options: { about?: string | null; slack?: Job["slack"] } = {}): Promise<Job> {
  if (!settings.enabled) throw new AppError(503, "PROVIDER_UNAVAILABLE", "Noah is switched off in Settings.");
  const aboutNews = /\bnews|newsletter|headline|\bstor(?:y|ies)\b/i.test([...memory.history.slice(-3).map((past) => past.content), question].join("\n"));
  const [taught, talk, self, posted] = await Promise.all([lessonsFor(env, "NOAH", question, null), options.about ? supportTalk(env, options.about) : null, ownState(env), aboutNews ? postedLately(env).then(({ stories }) => postedText(stories), () => "") : ""]);
  // An answer that failed is not part of the talk. What he asked then still is.
  const history = memory.history.filter((past) => !past.data.failed && !(past.role === "assistant" && STUCK.test(past.content))), did = actsText(memory.acts), said = [...history.filter((past) => past.role === "user").slice(-8).map((past) => past.content), question].join("\n");
  const last = history.at(-1), agreed = last?.role === "assistant" && !last.data.actions?.length && DRAFT.test(last.content) && Date.now() - Date.parse(last.at) < 6 * 3_600_000 && saysYes(question) ? last.content : undefined;
  return {
    ...(agreed ? { agreed } : {}),
    said, sets: choose([...history.filter((past) => !STUCK.test(past.content)).slice(-3).map((past) => past.content), question].join("\n"), { about: Boolean(options.about), link: linksIn(question).length > 0 }), used: [], checked: false,
    threadId, staffId: staff.id, question, about: options.about ?? null, code: history.slice(-6).some((past) => past.data.code), step: 0, neurons: 0, startedAt: Date.now(), waited: 0, charts: [], actions: [], sources: [], links: [], pictures: [], ...(options.slack ? { slack: options.slack } : {}),
    messages: [
      { role: "system", content: guide(memory.name, self) + handoffGuide([...history.slice(-6).map((past) => past.content), question].join("\n")) + (did ? "\n\n" + did : "") + (posted ? "\n\n" + posted : "") + (taught ? "\n\n" + taught : "") + (talk ? "\n\n" + supportGuide(talk) : "") },
      ...history.map((past, index): ChatMessage => ({ role: past.role, content: (index < history.length - 4 && past.content.length > 700 ? past.content.slice(0, 680) + "… (shortened)" : past.content)
        + (past.data.actions?.length ? "\n[You prepared: " + past.data.actions.map((action) => action.title).join("; ") + ". The list of what you did says how it ended.]" : "") + (past.data.pictures?.length ? "\n[You drew and showed: " + past.data.pictures.map((picture) => picture.words + ", " + picture.url).join("; ") + "]" : "") + (past.data.about?.person ? "\n[This was about " + past.data.about.person.name + ", person ID " + past.data.about.person.id + ".]" : "") })),
      { role: "user", content: question + (dueTask(question)?.later ? "\n(He sees that message above your answer. Do not repeat it.)" : "") + (agreed ? "\n(He says yes to the draft in your last message. Nothing is prepared for it yet, so call the prepare_ tool now, with exactly those words and those people. It then goes out at once, because he has read it.)" : "") },
    ],
  };
}
const turnFor = (env: Bindings, staff: AuthenticatedUser, job: Job): Turn => ({ env, staff, threadId: job.threadId, charts: job.charts, actions: job.actions, sources: job.sources, links: new Set(job.links), pictures: job.pictures ??= [], about: job.about, code: job.code, question: job.question, said: job.said, sets: new Set(job.sets), ...(job.person ? { person: job.person } : {}) });
/** Runs one tool. A refusal is an answer too, never a crash. */
async function runTool(turn: Turn, name: string, input: unknown) {
  if ((name === "customer_record" || name === "find_people") && ambiguousIdentityQuestion(turn.question)) return { error: "A bare name is not a request for a KampusOne account. Use the conversation or ask which person the owner means." };
  const found = toolByName.get(name);
  if (!found) return { error: "There is no such tool." };
  return found.run(turn, input).catch((error) => { if (!(error instanceof AppError)) console.error(JSON.stringify({ level: "error", event: "noah.tool_failed", tool: name, message: error instanceof Error ? error.message.slice(0, 160) : "unknown" })); return { error: readable(error) }; });
}
/** A question and its answer for the chat. The words of the clock are no message of his, so of a reminder only the answer is kept. */
const pair = (threadId: string, question: string, answer: string, data: string) => sql`insert into app_private.noah_messages(thread_id,role,content,data) values${dueTask(question) ? sql`` : sql`(${threadId}::uuid,'user',${question.slice(0, 11_000)},'{}'),`}(${threadId}::uuid,'assistant',${answer.slice(0, 11_000)},${data}::jsonb) returning 1`;
/** Something that was said without a job, so that "it" means the same thing in the next message. */
export const keepTalk = (env: Bindings, threadId: string, question: string, answer: string, data = "{}") => database(env).execute(sql`with added as (${pair(threadId, question, answer, data)}) update app_private.noah_threads set updated_at=now() where id=${threadId}::uuid`);
/** Writes the question and the answer into the chat. */
async function finish(env: Bindings, job: Job, answer: Answer, about: About | undefined, kind: "thought" | "quick" | "rescued"): Promise<Answer> {
  const due = dueTask(job.question), said = ourName(answer.text).replace(/\bthe (?:person|owner|user) must (?:press|click) confirm\b/gi, (found) => (found.startsWith("T") ? "Press" : "press") + " Confirm or write “send it”").replace(/[\u202f\u00a0]/g, " ").replace(/【[^】]*】/g, "").trim();
  // An answer that comes hours later says what it answers.
  const asked = due?.later ? due.plain.replace(/\s+/g, " ").trim() : "", words = ((asked ? `You asked: “${asked.length > 140 ? asked.slice(0, 137).trimEnd() + "…" : asked}”\n` : "") + said).slice(0, 11_000), last: Answer = { ...answer, text: words };
  console.info(JSON.stringify({ level: "info", event: "noah.answered", kind, steps: job.step, ms: Date.now() - job.startedAt, waited: job.waited, tools: job.used.slice(0, 12), neurons: Math.round(job.neurons) }));
  const small = { actions: last.actions.map(({ id, title }) => ({ id, title })), ...(last.links?.length ? { links: last.links } : {}), ...(last.pictures?.length ? { pictures: last.pictures } : {}), ...(about ? { about } : {}), ...(job.code ? { code: true } : {}), ...(due ? { followUp: true } : {}), ...(job.found?.length ? { found: job.found } : {}) }, full = JSON.stringify({ charts: last.charts, sources: last.sources, ...small });
  await database(env).execute(sql`with added as (${pair(job.threadId, job.question, last.text, full.length > 59_000 ? JSON.stringify(small) : full)}),
    spent as (update app_private.noah_usage set neurons=neurons+${job.neurons} where day=(now() at time zone 'Africa/Lagos')::date returning 1)
    update app_private.noah_threads set updated_at=now(),working=null,title=case when title='New chat' then left(${job.question.replace(/\s+/g, " ")},110) else title end where id=${job.threadId}::uuid`);
  return last;
}
async function quick(env: Bindings, staff: AuthenticatedUser, job: Job, memory: Memory, sure: boolean): Promise<Answer | null> {
  const due = dueTask(job.question), plain = due?.plain ?? job.question;
  // The task of a reminder is worded for later, so it goes to the model first. A message he wrote himself is read as it stands.
  if (sure && due && !due.later) return null;
  const turn = { ...turnFor(env, staff, job), question: plain };
  let found: Quick | null = null;
  const run = (name: string, input: Record<string, unknown>) => { job.used.push(name); return runTool(turn, name, input); };
  try {
    found = await quickAnswer(turn, memory, run, sure);
    // "Send me the sales of today" was an order for later. Now it is the question "the sales of today?"
    const asked = plain.replace(/^(?:please )?(?:send|give|tell|show|bring|check|report)(?: to)?(?: me| us)?(?: about| on)? /i, "");
    if (!found && due && asked !== plain) found = await quickAnswer({ ...turn, question: asked + "?" }, memory, run, sure);
  }
  catch (error) {
    // A clear refusal is the answer. Anything else goes to the model, or to the honest last words.
    if (error instanceof AppError) found = { text: error.message };
    else { console.error(JSON.stringify({ level: "error", event: "noah.quick_failed", message: error instanceof Error ? error.message.slice(0, 160) : "unknown" })); return null; }
  }
  if (!found) return null;
  if (turn.found) job.found = turn.found;
  return finish(env, job, { text: found.text, charts: turn.charts.slice(0, 2), actions: turn.actions, sources: [], ...(turn.pictures.length ? { pictures: turn.pictures } : {}), ...(found.links ? { links: found.links } : {}), ...(found.settled ? { settled: found.settled } : {}) }, found.about, sure ? "quick" : "rescued");
}
/** Starts on a question. What needs no thinking is answered at once. */
export async function startJob(env: Bindings, settings: NoahSettings, staff: AuthenticatedUser, threadId: string, question: string, options: { about?: string | null; slack?: Job["slack"] } = {}): Promise<{ job: Job; answer: Answer | null }> {
  const memory = await readMemory(env, staff, threadId), job = await beginJob(env, settings, staff, threadId, question, memory, options);
  return { job, answer: await quick(env, staff, job, memory, true) };
}
/** The model is away. He still gets what was looked up or done, or an answer from the data, or the plain truth with a promise that is kept. */
export async function rescue(env: Bindings, staff: AuthenticatedUser, job: Job, error: NoThought): Promise<Answer> {
  const did = sayJob(job.messages);
  if (did) return finish(env, job, { text: did, charts: job.charts.slice(0, 2), actions: job.actions, sources: job.sources.slice(0, 6), ...(job.pictures?.length ? { pictures: job.pictures } : {}), ...(job.person ? { links: [{ title: "Open the full record", path: "/admin/people?person=" + job.person.id }] } : {}) }, job.person ? { person: job.person } : undefined, "rescued");
  const memory = await readMemory(env, staff, job.threadId), simple = await quick(env, staff, job, memory, false);
  if (simple) return simple;
  const promise = dueTask(job.question), reminder = promise !== null, task = promise?.task ?? "";
  const room = error.allowance ? await roomAgain(env) : { at: null, words: null }, soon = new Date(Date.now() + (error.allowance ? 60 : Math.max(error.wait / 60_000, 10)) * 60_000), due = room.at ? new Date(room.at.getTime() + 4 * 60_000) : soon;
  const when = room.words ? "at about " + room.words : error.allowance ? "as soon as the allowance has room" : "in a few minutes";
  // What he wanted to be reminded of needs no thinking to be said.
  if (promise && !promise.later) return finish(env, job, { text: `You asked me to remind you: ${task.replace(/[.]?$/, ".")}${/^(?:send|give|tell|show|check|find|report|prepare|write|look|count|compare|follow|see)\b/i.test(task) ? `\nI could not do that part myself just now, because no AI model is free. Ask me again ${room.words ? "after " + room.words : error.allowance ? "a little later" : "in a few minutes"}.` : ""}`, charts: [], actions: [], sources: [] }, undefined, "rescued");
  // A promise to answer later stands. He tries again and is quiet until he has the answer.
  if (task && await postpone(env, staff.id, task, due).catch(() => false)) { await stopWorking(env, job.threadId); return { text: "", charts: [], actions: [], sources: [], silent: true }; }
  const waiting = reminder ? [] : (await waitingFollowUps(env, staff.id)).filter((item) => item.task.startsWith(LATER)), worth = !reminder && job.question.trim().split(/\s+/).length >= 3 && waiting.length < 5;
  const kept = worth && !waiting.some((item) => item.task === LATER + job.question.slice(0, 1400)) ? await planFollowUp(env, staff.id, job.threadId, LATER + job.question.slice(0, 1400), due, null).then(() => true, () => false) : false;
  // He says why once. After that one line is enough, because the same paragraph again and again helps nobody.
  const told = memory.history.some((past) => past.role === "assistant" && STUCK.test(past.content) && Date.now() - Date.parse(past.at) < 3 * 3_600_000), number = waiting.length + (kept ? 1 : 0), turn = job.question.length + new Date().getMinutes();
  const text = told
    ? kept ? [`That one needs thinking too. I kept it and answer ${when}.`, `Kept. ${number > 1 ? `${number} of your messages wait for me now, and you get the answers here` : "You get the answer here"} ${when}.`, `I answer this one ${when}. It is on my list.`][turn % 3]!
      : [`I need to think for that one, and I can do that again ${when}.`, `Not yet. I can think again ${when}.`][turn % 2]!
    : `${error.allowance ? "The free AI allowance is used up, and our backup is at its limit too" : "The AI services I think with are not answering at the moment"}, so I cannot work this one out right now. ${kept ? `I kept your message and answer it here ${when}.` : `I can think again ${when}.`}\nNumbers, a post link to take down, a person's record, how an email is going and your list still work at once.`;
  return finish(env, job, { text, charts: [], actions: [], sources: [] }, undefined, "rescued");
}
/** Older results are shortened, so a long job stays inside what the model can read at once. */
function trim(messages: ChatMessage[]) {
  const results = messages.filter((message) => message.role === "tool");
  results.slice(0, Math.max(0, results.length - 8)).forEach((message) => { if (message.content.length > 1800) message.content = message.content.slice(0, 1700) + "… (shortened)"; });
}
const HARD = /\b(?:why|plan|strateg|analy[sz]e|compare|investigate|audit|improve|suggest|idea|explain|fix|bug|broken|not working|figure out|work out|grow|increase|forecast|predict|summari[sz]e|review)\b/i;
/** Choosing what to look up needs a little thought, planning and repairing need more, and telling the result needs none. */
const effortFor = (job: Job): Effort => (job.code || job.question.length > 260 || HARD.test(job.question) ? (job.step > 0 && !job.code ? "medium" : "high") : job.messages.at(-1)?.role === "tool" ? "low" : "medium");
const DONE_WORDS = /\b(?:i(?:'ve| have)?|has been|have been|was|were|is now|are now)\s+(?:now |just |already |successfully )?(?:sent|posted|published|emailed|taken? (?:it )?down|took (?:it )?down|removed|deleted|banned|suspended|restored|put back|boosted|scheduled|cancelled|created|given|replied|told|notified)\b/i;
const DID = /^(?:take_down|put_back|reply_to_|post_news|skip_news|edit_news|look_for_news|newsroom|set_badge|change_|remind_me|my_reminders|teach|run_repair|cancel_prepared|check_action|prepare_|support_inbox|read_support|open_link|customer_record|look_up_data|work_waiting|content_to_review|find_)/;
/** Tools that change something. Looking something up is no deed. */
const ACTS = /^(?:take_down|put_back|reply_to_|post_news|skip_news|edit_news|look_for_news|set_badge|change_|tag_people|my_list|my_reminders|remind_me|teach|run_repair|cancel_prepared|prepare_|draw_picture|work_on_code)/;
/** "Done. I've boosted the post": he says that he did it just now. */
const CLAIM = /^\W*(?:(?:it(?:'s| is)|all|that(?:'s| is)) )?done\b|\bi(?:'ve| have)?(?: now| just| already| successfully| also)*\s+(?:sent|posted|published|emailed|mailed|replied|notified|informed|taken|took|removed|deleted|hidden|hid|banned|suspended|restored|put|boosted|pushed|promoted|scheduled|cancelled|stopped|created|added|tagged|changed|updated|set|saved|switched|turned|verified|started|launched)\b/i;
/** Asked about what happened before, he may speak of a deed without doing it again. "Can you boost it?" is an order. */
const asksPast = (question: string) => /^(?:(?:so|and|but|ok|okay|noah|hey|please|abeg)[ ,]+)*(?:did|have|has|had|was|were|is|are|how|what|when|which|who|why|status|any update|update|e don|you don)\b/i.test(question.trim()) || /\?\s*$/.test(question) && !/^(?:(?:please|noah|abeg)[ ,]+)*(?:can|could|will|would|should) (?:you|u|we|i)\b/i.test(question.trim());
/** He claims a deed that no tool did. On 30 December he "boosted" a post this way, and nothing happened. */
export function emptyClaim(answer: string, job: Pick<Job, "used" | "messages" | "question">) {
  return CLAIM.test(answer.replace(/\*/g, "")) && !job.used.some((name) => ACTS.test(name)) && !(asksPast(job.question) && (job.used.length > 0 || /What you already prepared or did/.test(String(job.messages[0]?.content ?? ""))));
}
/** Tools that tell how something ended. What they say may be repeated. */
const REPORTS = /^(?:check_action|work_waiting|newsroom|support_inbox|read_support|trending_now|show_access|what_we_taught)$/;
/** "I've prepared the notification", or a draft with "Should I send it?", while nothing waits for his yes. */
const READY = /\b(?:i(?:'ve| have)?|it(?:'s| is)|(?:the|your|this) (?:[\w-]+ ){0,3}(?:notifications?|notice|e-?mails?|posts?|message|draft|announcement) (?:is|are))\s+(?:now |just |already |all )*(?:prepared|drafted|lined up|queued|ready)\b/i;
const DRAFT = /(?:^|\n)\W*(?:title|subject|message|body|headline)\W*:/i, OFFER = /\b(?:should|shall|can|may) i (?:go ahead and |now )?(?:send|post|publish)\b|\bwant me to (?:send|post|publish) (?:it|this|them)\b|\bready to (?:send|post|go out)\b/i;
export function emptyPromise(answer: string, job: Pick<Job, "used" | "messages"> & { about?: string | null }) {
  const plain = answer.replace(/[*_]/g, "").replace(/’/g, "'");
  // An answer to a student needs no card, and stories wait in the newsroom.
  return !job.about && !job.used.some((name) => /^(?:prepare_|newsroom$|look_for_news$|reply_to_)/.test(name)) && !/WAITING for him to press Confirm[^\n]*\(in this chat\)/.test(String(job.messages[0]?.content ?? "")) && (READY.test(plain) && /\b(?:notif|notice|e-?mail|post|message|announce)/i.test(plain) || OFFER.test(plain) && DRAFT.test(plain));
}
/** The same words for the same people as in the draft he read. Anything else waits for another yes. */
export function sameDraft(card: Pick<ActionCard, "preview">, draft: string) {
  const flat = (words: string) => " " + words.normalize("NFKC").toLowerCase().replace(/[^\p{L}\d]+/gu, " ").trim() + " ", shown = flat(draft), line = (label: string) => card.preview.lines.find((entry) => entry.label === label)?.value ?? "", body = card.preview.body ?? "";
  const people = card.preview.people ?? [], readers = people.length ? people.every((person) => shown.includes(flat(person.name))) : /^everyone at all schools$/i.test(line("To")) ? /\b(?:everyone|everybody|all (?:the )?(?:users|students|schools|universities))\b/.test(shown) : Boolean(line("To")) && shown.includes(flat(line("To").replace(/^everyone at /i, "")));
  return body.length > 3 && similar(body, draft) >= 0.9 && shown.includes(flat(line("Title") || line("Subject") || card.preview.lines[0]?.label || "\u0000")) && readers;
}
const NOTHING_DONE = "I have not done that yet. Nothing was changed. Write the order once more in one line, with the link or the name in it, and I do it at once.";
/** Numbers that stand in no tool result and in none of his words. How long a text should be is advice and no fact. */
function strange(answer: string, job: Pick<Job, "messages">) {
  const known = job.messages.map((message) => String(message.content ?? "")).join("\n").replace(/(?<=\d)[,\u202f\u00a0](?=\d)/g, ""), digits = [...new Set(answer.replace(/(?<=\d)[,\u202f\u00a0](?=\d)/g, "").replace(/\d+(?:\s*(?:[-\u2010-\u2015]|to)\s*\d+)?\s*[-\u2010-\u2015]?\s*(?:characters?|chars?|words?|letters?|pixels?|px)\b/gi, "").match(/(?<![\w.:/-])\d{2,}(?:\.\d+)?(?![\w:/-])/g) ?? [])];
  return digits.filter((value) => !known.includes(value) && !/^(?:19|20)\d\d$/.test(value));
}
/** "Help me improve this blog article …", with the article behind it. */
export const wantsText = (question: string) => /\b(?:improve|re-?write|write|draft|edit|polish|shorten|proof-?read|translate|re-?phrase|summari[sz]e)\b/i.test(question.slice(0, 160)) && (question.length > 400 || /\b(?:article|blog|caption|speech|letter|essay|description|bio|slogan|text|paragraph|post)\b/i.test(question.slice(0, 160)));
/** What does not add up in an answer, in words for Noah. Null when it is fine. */
export function doubts(answer: string, job: Pick<Job, "used" | "messages" | "question"> & { about?: string | null }): string | null {
  if (emptyClaim(answer, job)) return "Check yourself before he reads this: your answer says that you did it, but you used no tool that does it, so nothing happened. If he ordered it, or said yes to your offer, use the tool now and then tell him the result. If no tool can do it, say so. Then give only the final answer.";
  if (emptyPromise(answer, job)) return "Check yourself before he reads this: you say that something is ready or ask whether to send it, but nothing is prepared, so his “send it” would do nothing. Call prepare_notice, prepare_email or prepare_news_post now, with exactly these words and these people, and then say that it is ready. If you need something from him first, ask only that. Then give only the final answer.";
  if (DONE_WORDS.test(answer) && !job.used.some((name) => DID.test(name)) && !/What you already prepared or did/.test(String(job.messages[0]?.content ?? ""))) return "Check yourself before he reads this: your answer says something was done, but you used no tool that does it. If he asked for it, use the tool now. If not, correct the answer. Then give only the final answer.";
  const loose = strange(answer, job);
  // A text that he wants written or improved is not sent back for a number. A small model then talks about the check and the text is gone.
  return loose.length && !wantsText(job.question) ? "Check yourself before he reads this: these numbers are in no tool result: " + loose.slice(0, 8).join(", ") + ". If you calculated them, do the calculation again from the tool's numbers. If they are guesses, look them up or leave them out. Then give only the final answer." : null;
}
/** Tools that ask ten or more other services at once. A Worker of the free plan may ask fifty in one run. */
const HEAVY = new Set(["campus_news", "scan_content", "prepare_email", "prepare_headlines_email", "storage_report", "system_health", "business_report", "look_at_picture", "make_picture", "customer_record", "post_news", "change_news_readers", "read_story"]);
/** Works on a job for a few steps. Returns the answer, or null when there is more to do. Throws NoThought when no model is free; the job can go on later. */
export async function advance(env: Bindings, settings: NoahSettings, staff: AuthenticatedUser, job: Job, options: { steps: number; timeout: number; /** True where a job can go on in another run. */ split?: boolean }): Promise<Answer | null> {
  const db = database(env), deadline = Date.now() + options.timeout, turn = turnFor(env, staff, job);
  const keep = () => { job.links = [...turn.links]; job.code = turn.code === true; job.sets = [...turn.sets!]; if (turn.person) job.person = turn.person; if (turn.found) job.found = turn.found; };
  let text = "", finished = false;
  for (let step = 0; step < options.steps && !finished; step++) {
    const most = turn.code ? CODE_STEPS : STEPS, last = job.step >= most - 1 || deadline - Date.now() < 9_000;
    trim(job.messages);
    const reply = await think(env, settings, job.messages, last ? [] : [...(turn.code ? codeTools : []), ...menu(every, turn.sets!, job.question, job.used)].map((entry) => entry.spec), Math.max(4_000, deadline - Date.now()), effortFor(job), job.threadId).catch((error) => { keep(); throw error; });
    job.neurons += reply.neurons; job.step++;
    if (!reply.calls.length || last) {
      // One look at his own answer: a deed no tool did, or a number no tool gave, goes back to him once.
      const doubt = last || job.checked ? null : doubts(reply.content, job);
      // Told once that nothing happened, he may not say it again. The owner gets the truth instead.
      if (!doubt) {
        text = emptyClaim(reply.content, job) && !job.used.some((name) => REPORTS.test(name)) ? NOTHING_DONE : reply.content + (emptyPromise(reply.content, job) && DRAFT.test(reply.content) ? "\n(So far this is only a draft. Write “send it” and it goes out with these words.)" : "");
        const check = wantsText(job.question) ? strange(reply.content, job) : [];
        if (check.length) text += "\n\n(Please check " + (check.length === 1 ? "this number, it is" : "these numbers, they are") + " not from your text: " + check.slice(0, 8).join(", ") + ".)";
        finished = true; break;
      }
      job.checked = true;
      job.messages.push({ role: "assistant", content: reply.content }, { role: "user", name: "check", content: "(An automatic check, not a message from him.) " + doubt });
      continue;
    }
    job.used.push(...reply.calls.map((call) => call.name));
    void note(db, job.threadId, label[reply.calls[0]!.name] ?? "Working on it");
    job.messages.push({ role: "assistant", content: reply.content, tool_calls: reply.calls.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } })) });
    const results = await Promise.all(reply.calls.slice(0, 5).map(async (call) => {
      if (call.broken) return { error: "The details of this call were not valid JSON, so nothing happened. Call the tool again with short, complete details." };
      return runTool(turn, call.name, JSON.parse(call.arguments));
    }));
    // He read these very words and said yes, so they go out now and not after a second yes.
    if (job.agreed) for (const [index, call] of reply.calls.entries()) {
      const made = results[index] as { prepared?: boolean; id?: string } | undefined, at = made?.prepared && /^prepare_(?:notice|email|news_post)$/.test(call.name) ? turn.actions.findIndex((card) => card.id.startsWith(made.id ?? "-")) : -1;
      if (at < 0 || !sameDraft(turn.actions[at]!, job.agreed)) continue;
      const done = await confirmAction(env, staff, turn.actions[at]!.id).catch(() => null);
      if (done) { turn.actions[at] = done; results[index] = { sent: done.status === "DONE", result: done.result, tellTheOwner: "He had read it and said yes, so it was sent just now. Tell him the result in one sentence. There is nothing left to confirm." }; }
    }
    reply.calls.forEach((call, index) => job.messages.push({ role: "tool", tool_call_id: call.id, name: call.name, content: JSON.stringify(results[index] ?? { error: "Too many lookups at once. Ask again for this one." }).slice(0, turn.code ? 27_000 : 12_000) }));
    keep();
    // One run may ask only so many other services. After a big look round he goes on in a fresh one.
    if (options.split && reply.calls.some((call) => HEAVY.has(call.name))) return null;
  }
  keep();
  if (!finished) return null;
  // However he words it, the owner must see that it waits, and what to write.
  const waits = turn.actions.some((action) => action.status === "PENDING" && /^(?:notice|email|news_post)$/.test(action.kind)) && text && !/[“"']send it[.,]?[”"']|\b(?:write|say|type|reply|answer)\b[^.\n]{0,24}\bsend it\b|\bpress(?:es)? (?:the )?confirm/i.test(text) ? "\nNothing has gone out yet. Write “send it” and it goes." : "";
  const words = (text && text + waits) || (turn.actions.length ? "It is ready. Check it, then write “send it” or press Confirm." : sayJob(job.messages) ?? "I could not finish that. Ask me for one part of it.");
  const used = turn.sources.filter((source) => turn.actions.some((action) => action.kind === "news_post") || words.includes(source.title.split(":")[0]!)).slice(0, 8);
  return finish(env, job, { text: words, charts: turn.charts.slice(0, 2), actions: turn.actions, sources: used, ...(turn.pictures.length ? { pictures: turn.pictures } : {}), ...(turn.person && job.used.includes("customer_record") ? { links: [{ title: "Open the full record", path: "/admin/people?person=" + turn.person.id }] } : {}) }, turn.person ? { person: turn.person } : undefined, "thought");
}
export const stopWorking = (env: Bindings, threadId: string) => note(database(env), threadId, null);
export const sayWorking = (env: Bindings, threadId: string, words: string) => note(database(env), threadId, words);

/** Answers one message in one go, for places that wait for the answer. */
export async function askNoah(env: Bindings, settings: NoahSettings, staff: AuthenticatedUser, threadId: string, question: string, options: { timeout?: number; about?: string | null } = {}): Promise<Answer> {
  const { job, answer } = await startJob(env, settings, staff, threadId, question, { about: options.about ?? null });
  if (answer) return answer;
  try { return (await advance(env, settings, staff, job, { steps: CODE_STEPS, timeout: options.timeout ?? 55_000 }))!; }
  catch (error) { if (!(error instanceof NoThought)) throw error; return rescue(env, staff, job, error); }
}
