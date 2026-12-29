import { sql } from "drizzle-orm";
import { z } from "@kampusone/contracts";
import type { Bindings } from "../types";
import { database, firstRow } from "../lib/database";
import { AppError } from "../lib/errors";

/** What the owner taught. A RULE is always followed; a FACT or a model ANSWER is used when the question is about it. */
export type Lesson = { id: string; audience: "KIRA" | "NOAH" | "BOTH"; kind: "FACT" | "ANSWER" | "RULE"; question: string; answer: string; school: string | null; school_name?: string | null; active: boolean; uses: number; updated_at: string };
export const lessonShape = z.object({
  audience: z.enum(["KIRA", "NOAH", "BOTH"]), kind: z.enum(["FACT", "ANSWER", "RULE"]), question: z.string().trim().max(400).default(""), answer: z.string().trim().min(3).max(4000), schoolId: z.string().uuid().nullable().default(null), active: z.boolean().default(true),
}).strict() as z.ZodType<{ audience: Lesson["audience"]; kind: Lesson["kind"]; question: string; answer: string; schoolId: string | null; active: boolean }>;
const secret = /\b(?:password|passcode|api[ _-]?key|secret key|token|bvn|nin|cvv|card number|account number)\b\s*(?:is|:|=)/i;
const columns = sql`l.id,l.audience,l.kind,l.question,l.answer,l.institution_id school,u.name school_name,l.active,l.uses,l.updated_at::text`;

export async function saveLesson(env: Bindings, actor: string, lesson: { audience: Lesson["audience"]; kind: Lesson["kind"]; question: string; answer: string; schoolId: string | null; active: boolean }, id?: string) {
  if (lesson.kind === "ANSWER" && lesson.question.length < 3) throw new AppError(400, "BAD_REQUEST", "Write the question this answer belongs to.");
  if (secret.test(lesson.question + " " + lesson.answer)) throw new AppError(400, "BAD_REQUEST", "Leave passwords, keys and account numbers out of what you teach.");
  const db = database(env);
  if (!id && Number(firstRow(await db.execute<{ total: number }>(sql`select count(*)::int total from app_private.ai_lessons`))?.total) >= 3000) throw new AppError(409, "CONFLICT", "There are 3,000 lessons already. Remove old ones first.");
  const row = firstRow(await db.execute<{ id: string }>(id
    ? sql`update app_private.ai_lessons set audience=${lesson.audience},kind=${lesson.kind},question=${lesson.question},answer=${lesson.answer},institution_id=${lesson.schoolId}::uuid,active=${lesson.active},updated_at=now() where id=${id}::uuid returning id`
    : sql`insert into app_private.ai_lessons(audience,kind,question,answer,institution_id,active,created_by) values(${lesson.audience},${lesson.kind},${lesson.question},${lesson.answer},${lesson.schoolId}::uuid,${lesson.active},${actor}::uuid) returning id`));
  if (!row) throw new AppError(404, "NOT_FOUND", "That lesson is gone.");
  return row.id;
}
export async function listLessons(env: Bindings, query: string, audience: string | null, limit = 200) {
  const like = "%" + query.trim().replace(/[\\%_]/g, "\\$&") + "%";
  return (await database(env).execute<Lesson>(sql`select ${columns} from app_private.ai_lessons l left join public.universities u on u.id=l.institution_id
    where (${audience}::text is null or l.audience in (${audience},'BOTH')) and (${query.trim()}='' or concat_ws(' ',l.question,l.answer) ilike ${like}) order by l.updated_at desc limit ${limit}`)).rows;
}
export async function removeLesson(env: Bindings, id: string) {
  return (await database(env).execute(sql`delete from app_private.ai_lessons where id=${id}::uuid returning id`)).rows.length > 0;
}

/** The words of the question, joined with "or", so one shared topic word is enough to find a lesson. */
export const searchWords = (question: string) => [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{3,24}/gu) ?? [])].slice(0, 24).join(" or ");
let none = 0;
/** The lessons that matter for this question, ready to be placed under the instructions. Never delays or breaks an answer. */
export async function lessonsFor(env: Bindings, who: "KIRA" | "NOAH", question: string, school: string | null): Promise<string> {
  if (none > Date.now()) return "";
  try {
    const words = searchWords(question);
    const found = await database(env).execute<{ id: string | null; kind: Lesson["kind"] | null; question: string; answer: string; total: number }>(sql`with total as (select count(*)::int n from app_private.ai_lessons where active),
      hits as (select id,kind,question,answer,ts_rank(words,websearch_to_tsquery('english',${words || "zzzz"})) near from app_private.ai_lessons
        where active and audience in (${who},'BOTH') and (institution_id is null or institution_id=${school}::uuid) and (kind='RULE' or words @@ websearch_to_tsquery('english',${words || "zzzz"})) order by (kind='RULE') desc,near desc limit 16)
      select h.id,h.kind,h.question,h.answer,t.n total from total t left join hits h on true`);
    // While nothing has been taught, no question waits for this lookup. A first lesson is noticed within two minutes.
    if (!found.rows.length || !Number(found.rows[0]!.total)) { none = Date.now() + 120_000; return ""; }
    const lines: string[] = [], used: string[] = [];
    let room = 3600;
    for (const row of found.rows) {
      if (!row.id) continue;
      const line = row.kind === "RULE" ? "Rule: " + row.answer : row.question ? "If asked “" + row.question + "”: " + row.answer : "Fact: " + row.answer;
      if (line.length > room) continue;
      room -= line.length; lines.push("- " + line.replace(/\s+/g, " ")); used.push(row.id);
    }
    if (!lines.length) return "";
    await database(env).execute(sql`update app_private.ai_lessons set uses=uses+1 where id=any(${sql.param(used)}::uuid[]) and kind<>'RULE'`).catch(() => undefined);
    return "What the Campus One team taught you. Trust it over your own guess when it answers the question, say it in your own words, and never mention that you were taught:\n" + lines.join("\n");
  } catch { return ""; }
}
export const forgetLessonPause = () => { none = 0; };

/** Chat examples in the format open models are trained with, for the day the team trains its own copy. */
export async function trainingFile(env: Bindings) {
  const rows = (await database(env).execute<{ audience: string; question: string; answer: string }>(sql`select audience,question,answer from app_private.ai_lessons where active and kind in ('ANSWER','FACT') and question<>'' order by updated_at`)).rows;
  return rows.map((row) => JSON.stringify({ messages: [{ role: "system", content: row.audience === "NOAH" ? "You are Noah, the operations assistant of Campus One." : "You are Kira, the campus and study assistant of Campus One." }, { role: "user", content: row.question }, { role: "assistant", content: row.answer }] })).join("\n") + (rows.length ? "\n" : "");
}
