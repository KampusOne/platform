import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import { ADMIN_PERMISSIONS } from "../lib/admin-access";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";
import { checkEdits, codeStatus, findCode, fixStatus, listCode, readCode } from "./code";
import { dataGuide, readData } from "./data";
import { forgetLessonPause, listLessons, removeLesson, saveLesson } from "./lessons";
import { kitNames, kits, runKit } from "./repairs";
import { staffCall } from "./staff-call";
import { answerStray, strayMails } from "../lib/support-mail";
import { size, storageReport } from "./storage";
import { answerSupport, decisionsAbout, findRequest, supportTalk, talkText } from "./support";
import { areaNames, chosenSchools, findSchool, onePerson, opened, optional, permissionsFor, propose, roleSets, school, text, tool, type Tool, type Turn } from "./tools";

const person = z.string().trim().min(2).max(120);
/** The support request this conversation is about: the one named, or the one whose Slack thread the owner wrote in. */
const requestFor = async (turn: Turn, value: { request?: string | undefined; person?: string | undefined }) => {
  if (value.request || value.person) return findRequest(turn.env, { id: value.request, person: value.person });
  if (turn.about) return turn.about;
  throw new AppError(400, "BAD_REQUEST", "Say whose request you mean.");
};
const uuid = z.string().uuid().nullish().transform((value) => value || undefined);

export const deskTools: Tool[] = [
  tool("look_up_data", "Read the business data with your own SQL, to count, rank, compare or check anything exactly. If it returns an error, correct the query and try again. " + dataGuide,
    { sql: text("One SELECT. Prefer counts, sums and groups. Order and limit long lists."), why: text("What you want to know, in a few words") }, ["sql"], z.object({ sql: z.string().min(8).max(4200), why: z.string().max(300).nullish() }), async (turn, value) => {
      if (!turn.staff.operatorRoles.includes("PLATFORM_ADMIN")) return { error: "Only the owner can read the data directly." };
      try { return await readData(turn.env, value.sql); } catch (error) { return { error: error instanceof Error ? error.message : "The query failed." }; }
    }),
  tool("customer_record", "Everything on file about one person: school, plan, what they posted, bought and sold, wallet, restrictions, reports, support requests, tags and activity.", { person: text("Name, @username, email or ID") }, ["person"],
    z.object({ person }), async (turn, value) => {
      const target = await onePerson(turn, value.person, null), record = await staffCall<{ person?: Record<string, unknown> }>(turn.env, turn.staff, "GET", "/v1/admin/desk/people/" + target.id);
      turn.person = { id: target.id, name: target.name };
      const { email: _email, photo: _photo, ...about } = record.person ?? {};
      return { ...record, person: about, dashboardPath: "/admin/people?person=" + target.id };
    }),
  tool("support_inbox", "Support requests, newest activity first, with what the person wrote last.", { state: { type: "string", enum: ["WAITING", "ALL"], description: "WAITING is the ones that need an answer from us" } }, [],
    z.object({ state: z.enum(["WAITING", "ALL"]).nullish() }), async (turn, value) => {
      const rows = await database(turn.env).execute<{ total?: number }>(sql`select count(*) over()::int total,r.id request,coalesce(p.display_name,p.username) person,u.name school,lower(r.category) category,r.subject,r.status,r.awaiting='STAFF' and r.status<>'RESOLVED' needs_answer,r.last_message_at::text last_activity,
          (select left(m.body,300) from public.support_request_messages m where m.request_id=r.id and m.author_role='STUDENT' order by m.position desc limit 1) last_words
        from public.support_requests r left join public.profiles p on p.user_id=r.user_id left join public.universities u on u.id=r.institution_id where ${value.state === "ALL" ? sql`true` : sql`r.status<>'RESOLVED' and r.awaiting='STAFF'`} order by r.last_message_at desc nulls last limit 15`);
      return { total: rows.rows[0]?.total ?? 0, requests: rows.rows.map(({ total: _total, ...row }) => row), emailsFromPeopleWithoutAnAccount: (await strayMails(turn.env)).map((mail) => ({ email: mail.id, from: mail.sender_name ?? "unknown name", subject: mail.subject, words: mail.body.slice(0, 600), at: mail.received_at, ...(mail.trusted ? {} : { warning: "The sender could not be confirmed." }) })) };
    }),
  tool("reply_to_email", "Answer an email from somebody without an account, listed in support_inbox. It goes out at once, so use it only when the owner told you to answer.", { email: text("The email's ID from support_inbox"), message: text("The finished message, 1 to 8 sentences, as KampusOne Support") }, ["email", "message"], z.object({ email: z.string().uuid(), message: z.string().trim().min(2).max(3900) }), async (turn, value) => {
    const mail = await answerStray(turn.env, value.email, value.message);
    return { sent: true, to: mail.sender_name ?? "them", message: value.message, tellTheOwner: "Show the exact words you sent." };
  }),
  tool("read_support", "Read one support conversation from the start.", { request: text("Request ID, if known"), person: text("Or the person's name") }, [],
    z.object({ request: uuid, person: optional }), async (turn, value) => { const talk = await supportTalk(turn.env, await requestFor(turn, value)); return talk ? { person: talk.person, school: talk.school, subject: talk.subject, category: talk.category, status: talk.status, conversation: talkText(talk), recentDecisionsAboutThem: await decisionsAbout(turn.env, talk.person_id) } : { error: "That request is gone." }; }),
  tool("reply_to_support", "Send the owner's answer to the person who asked for support. It goes out at once, so use it only when the owner told you to tell, answer or reply to them. Put what the owner said into clear, warm, correct words without adding a promise, price, date or fact they did not give.", { message: text("The finished message, 1 to 6 sentences, written to the person as KampusOne Support. Address them by first name once."), request: text("Request ID. Leave out inside a support thread."), person: text("Or the person's name"), solved: { type: "boolean", description: "true only when the owner says the matter is settled" } }, ["message"],
    z.object({ message: z.string().trim().min(2).max(3000), request: uuid, person: optional, solved: z.boolean().nullish() }), async (turn, value) => {
      const id = await requestFor(turn, value), talk = await supportTalk(turn.env, id);
      if (!talk) return { error: "That request is gone." };
      const status = await answerSupport(turn.env, turn.staff, id, value.message, value.solved === true);
      return { sent: true, to: talk.person, message: value.message, status: status === "RESOLVED" ? "marked as solved" : "waiting for them", tellTheOwner: "Show the exact words you sent." };
    }),
  tool("storage_report", "How much space is used and left: files in the R2 buckets, the database and any outside storage.", { fresh: { type: "boolean", description: "true to measure again now" } }, [], z.object({ fresh: z.boolean().nullish() }), async (turn, value) => {
    const report = await storageReport(turn.env, value.fresh === true);
    return { files: report.files ? { used: size(report.files.used), left: size(report.files.left), freeAllowance: size(report.files.limit), share: Math.round((report.files.used / report.files.limit) * 1000) / 10 + "%" } : "No bucket is connected", places: report.places.map((place) => ({ place: place.label, used: size(place.bytes), ...(place.items === null ? {} : { files: place.items }), ...(place.place === "neon" && place.limit ? { left: size(Math.max(0, place.limit - place.bytes)), limit: size(place.limit) } : {}), ...(place.note ? { note: place.note } : {}), measured: place.measured })) };
  }),
  tool("show_access", "List what one staff account can open in the dashboard, or every staff account when no name is given.", { person: text("Name, @username or email. Leave out for all staff.") }, [], z.object({ person: optional }), async (turn, value) => {
    const target = value.person ? await onePerson(turn, value.person, null) : null;
    if (target && !target.platform_admin && !target.permissions) return { person: target.name, access: "No dashboard access." };
    const rows = (await database(turn.env).execute<{ name: string; permissions: string[]; schools: string[] | null; all: boolean; status: string; changed: string }>(sql`select coalesce(p.display_name,'Unnamed') name,a.permissions,(select array_agg(u.name) from public.universities u where u.id=any(a.university_ids)) schools,a.all_universities "all",a.status,a.updated_at::date::text changed from app_private.staff_access a left join public.profiles p on p.user_id=a.user_id where ${target ? sql`a.user_id=${target.id}::uuid` : sql`true`} order by a.updated_at desc limit 40`)).rows;
    return { staff: [...(target?.platform_admin ? [{ name: target.name, canOpen: "Everything. This is the owner's own access." }] : []), ...rows.map((row) => ({ name: row.name, status: row.status === "ACTIVE" ? "on" : "off", canOpen: opened(row.permissions), cannotOpen: areaNames.filter((name) => !name.includes("view only") && !opened(row.permissions).includes(name)), schools: row.all ? "all schools" : row.schools ?? [], changed: row.changed }))] };
  }),
  tool("prepare_staff_account", "Prepare a new dashboard login for an email address that has no KampusOne account yet. When confirmed, the account is made and the person gets an email to set their own password.", { email: text("Their email address"), name: text("Their full name"), role: { type: "string", enum: Object.keys(roleSets) }, features: { type: "array", items: { type: "string", enum: areaNames }, description: "Exactly these parts, with or without a role" }, schools: { type: "array", items: { type: "string" }, description: "School names, or [\"ALL\"]" }, reason: text("Why") }, ["email", "name"],
    z.object({ email: z.string().trim().toLowerCase().email().max(254), name: z.string().trim().min(2).max(120), role: z.enum(Object.keys(roleSets) as [string, ...string[]]).nullish(), features: z.array(z.enum(areaNames)).max(22).nullish(), schools: z.array(z.string().max(160)).max(30).nullish(), reason: z.string().trim().max(900).nullish() }), async (turn, value) => {
      const existing = firstRow(await database(turn.env).execute<{ name: string | null }>(sql`select p.display_name name from public.users u left join public.profiles p on p.user_id=u.id where lower(u.email)=${value.email} and u.deleted_at is null`));
      if (existing) return { error: "That address already has an account (" + (existing.name ?? "unnamed") + "). Use prepare_staff_access for it." };
      if (!value.role && !value.features?.length) return { error: "Ask which parts they should see. Roles: " + Object.keys(roleSets).join(", ") + ". Parts: " + areaNames.join("; ") + "." };
      const { all, schools } = await chosenSchools(turn, value.schools), permissions = permissionsFor(value.role, value.features).filter((permission) => (ADMIN_PERMISSIONS as readonly string[]).includes(permission)), reason = value.reason && value.reason.length >= 10 ? value.reason : "Created by the owner through Noah" + (value.reason ? ": " + value.reason : "");
      return propose(turn, { kind: "staff_account", title: "Create a dashboard login for " + value.name, payload: { email: value.email, name: value.name, permissions, universityIds: schools.map((entry) => entry.id), allUniversities: all, reason }, preview: {
        lines: [{ label: "Email", value: value.email }, { label: "Can open", value: opened(permissions).join(", ") || "Home only" }, { label: "Schools", value: all ? "All schools" : schools.map((entry) => entry.name).join(", ") }], warning: "They get an email with a link and set their own password. They never see revenue totals, wallet totals or Noah." } });
    }),
  tool("teach", "Save something the owner teaches you or Kira, to use from now on: a fact, the right answer to a question, or a rule. Use it when the owner says remember, from now on, teach Kira, or corrects an answer.", { who: { type: "string", enum: ["KIRA", "NOAH", "BOTH"] }, kind: { type: "string", enum: ["FACT", "ANSWER", "RULE"], description: "RULE is always followed, so keep it short. ANSWER needs the question." }, question: text("The question or topic it belongs to"), answer: text("What is true, in full sentences"), school }, ["who", "kind", "answer"],
    z.object({ who: z.enum(["KIRA", "NOAH", "BOTH"]), kind: z.enum(["FACT", "ANSWER", "RULE"]), question: z.string().trim().max(400).nullish(), answer: z.string().trim().min(3).max(4000), school: optional }), async (turn, value) => {
      const chosen = await findSchool(turn, value.school), id = await saveLesson(turn.env, turn.staff.id, { audience: value.who, kind: value.kind, question: value.question ?? "", answer: value.answer, schoolId: chosen?.id ?? null, active: true });
      forgetLessonPause();
      return { saved: true, lesson: id, usedBy: value.who === "BOTH" ? "Kira and Noah" : value.who === "KIRA" ? "Kira" : "Noah", school: chosen?.name ?? "every school" };
    }),
  tool("what_we_taught", "Look through what the owner has taught Kira and you.", { words: text("Words to look for, or leave out for the newest"), forget: text("The lesson ID to remove, only when the owner asks") }, [], z.object({ words: optional, forget: uuid }), async (turn, value) => {
    if (value.forget) return { removed: await removeLesson(turn.env, value.forget) };
    return { lessons: (await listLessons(turn.env, value.words ?? "", null, 25)).map((lesson) => ({ id: lesson.id, for: lesson.audience, kind: lesson.kind, question: lesson.question, answer: lesson.answer.slice(0, 400), school: lesson.school_name ?? "every school", on: lesson.active, used: lesson.uses })) };
  }),
  tool("run_repair", "Run one tested repair now. They are safe: they change no money and delete nothing. " + kitNames.map((id) => id + ": " + kits[id].helps).join(" "), { kit: { type: "string", enum: kitNames }, detail: text("The job name, only for background_job") }, ["kit"],
    z.object({ kit: z.enum(kitNames), detail: optional }), async (turn, value) => ({ repair: kits[value.kit].name, result: await runKit(turn.env, value.kit, value.detail ?? null) })),
  tool("work_on_code", "Get ready to look into the app's own code: to find why something is broken, explain how it works, or prepare a repair. Call this first; the code tools open after it.", {}, [], z.object({}).passthrough(), async (turn) => {
    const status = await codeStatus(turn.env);
    if (!status.connected) return { error: "The code is not connected yet. The owner adds a GitHub key in the dashboard under Noah and Slack, Code repairs." };
    turn.code = true;
    return { ready: true, repository: status.repo, map: "server/src/routes: what the app and dashboard call, one file for each area. server/src/lib and server/src/services: shared logic and background work. server/src/kira and server/src/lib/ai-*.ts: Kira. server/src/noah: you. mobile/app: the app's screens. mobile/src: its parts and logic. portal/components/desk: the dashboard. packages/contracts/src: shared shapes. docs: notes.",
      how: "Search with find_code, read only the part you need with read_code, then prepare_code_fix with small exact replacements. Read a file before changing it. Change as little as possible and keep the style around it. Say what was wrong in plain words." };
  }),
];

/** Opened by work_on_code, so ordinary questions stay quick. */
export const codeTools: Tool[] = [
  tool("find_code", "Search the project's code for exact words, such as a function name, an address like /v1/learning or a message people see.", { words: text("Exact words"), folder: text("Only inside this folder") }, ["words"], z.object({ words: z.string().trim().min(2).max(120), folder: optional }), (turn, value) => findCode(turn.env, value.words, value.folder)),
  tool("list_code", "List the files in a folder.", { folder: text("Such as server/src/routes. Empty for the top.") }, [], z.object({ folder: optional }), async (turn, value) => ({ files: await listCode(turn.env, value.folder ?? "") })),
  tool("read_code", "Read up to 220 lines of one file, with line numbers.", { path: text("The file's path"), from: { type: "integer", minimum: 1 }, to: { type: "integer", minimum: 1 } }, ["path"], z.object({ path: z.string().min(1).max(240), from: z.coerce.number().int().min(1).nullish(), to: z.coerce.number().int().min(1).nullish() }), (turn, value) => readCode(turn.env, value.path, value.from ?? 1, value.to ?? undefined)),
  tool("prepare_code_fix", "Prepare a repair as a pull request. Each edit replaces one exact piece of text that appears once in the file. The owner confirms, then the project's checks run on it.", { title: text("Short and plain, such as Show the delivery fee before payment"), why: text("What was wrong, what changes and how it was checked"), edits: { type: "array", minItems: 1, maxItems: 12, items: { type: "object", properties: { path: text("File path"), find: text("The exact text now in the file, without line numbers"), replace: text("The new text") }, required: ["path", "find", "replace"] } } }, ["title", "why", "edits"],
    z.object({ title: z.string().trim().min(6).max(100), why: z.string().trim().min(10).max(3000), edits: z.array(z.object({ path: z.string().min(1).max(240), find: z.string().min(1).max(12_000), replace: z.string().max(16_000) })).min(1).max(12) }), async (turn, value) => {
      const files = await checkEdits(turn.env, value.edits);
      return propose(turn, { kind: "code_fix", title: value.title, payload: value, preview: { lines: [...files.keys()].map((path) => ({ label: "File", value: path })), body: value.why + "\n\n" + value.edits.map((edit) => edit.path + "\n" + edit.find.split("\n").map((line) => "- " + line).join("\n") + "\n" + edit.replace.split("\n").map((line) => "+ " + line).join("\n")).join("\n\n").slice(0, 6000), warning: "Confirming opens a pull request and runs the checks. Nothing goes live until you release it." } });
    }),
  tool("repair_status", "Whether the checks on a repair passed.", { number: { type: "integer", description: "The repair's number" } }, ["number"], z.object({ number: z.coerce.number().int().positive() }), (turn, value) => fixStatus(turn.env, value.number)),
  tool("prepare_release", "Prepare putting a checked repair live, or closing it without using it.", { number: { type: "integer" }, drop: { type: "boolean", description: "true to close it unused" } }, ["number"], z.object({ number: z.coerce.number().int().positive(), drop: z.boolean().nullish() }), async (turn, value) => {
    const status = await fixStatus(turn.env, value.number), drop = value.drop === true;
    if (!drop && !status.ready) return { error: status.state === "released" ? "It is already live." : status.failed.length ? "These checks failed: " + status.failed.join(", ") + "." : "The checks are still running: " + status.running.slice(0, 5).join(", ") + "." };
    return propose(turn, { kind: "code_release", title: (drop ? "Close repair " : "Put repair ") + value.number + (drop ? " unused" : " live"), payload: { number: value.number, drop }, preview: { lines: [{ label: "Repair", value: status.title }, { label: "Checks", value: status.passed + " passed" + (status.failed.length ? ", " + status.failed.length + " failed" : "") }], ...(drop ? {} : { warning: "The server updates in about five minutes. No new Android app is built." }) } });
  }),
];
