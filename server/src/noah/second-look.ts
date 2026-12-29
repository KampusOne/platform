import { sql } from "drizzle-orm";
import type { Bindings } from "../types";
import { database, firstRow } from "../lib/database";

/**
 * Kira answers thousands of ordinary questions alone. When a wrong answer could hurt someone, cost
 * money or make them miss a date, Noah reads her answer before it is saved and corrects it if needed.
 */
const critical = [
  /\b(?:dos(?:e|age)|overdos\w*|\d+\s?mg|pregnan\w*|miscarr\w*|chest pain|symptoms?|diagnos\w*|antibiotics?|malaria|typhoid|ulcer|tablets?|medicines?|poison\w*|bleeding|contracepti\w*|drug interaction)\b/i,
  /\b(?:rusticat\w*|expel\w*|expulsion|police|arrest\w*|court|sue|lawyer|malpractice (?:panel|case)|sign (?:a|the) (?:contract|agreement|undertaking))\b/i,
  /\b(?:nelfund|student loan|loan app|bursary|scholarship|invest(?:ing|ment)?|crypto|betting|school fees?|acceptance fee|remita|refund|debited|scam)\b/i,
  /\b(?:deadline|closing date|last day|closes? (?:on|when)|late registration|registration (?:ends|closes)|post-?utme|jamb|cut-?off mark|carry ?over|spill ?over|probation|withdrawn from|graduat(?:e|ion) requirement)\b/i,
];
export const isCritical = (question: string) => critical.some((topic) => topic.test(question));
// One look costs about as much as three answers of Kira, and the free allowance of the day is shared.
const PER_DAY = 15;
type Model = { run(model: string, input: Record<string, unknown>, options?: { signal?: AbortSignal }): Promise<unknown> };

/** Returns the corrected answer, or null when Kira's own answer is good, or when there is no time or allowance to look. */
export async function secondLook(env: Bindings, question: string, answer: string, facts: string, deadline: number): Promise<string | null> {
  if (!env.AI || !isCritical(question) || answer.length < 60 || answer.length > 7000 || deadline - Date.now() < 22_000) return null;
  try {
    const most = env.WORKERS_PAID === "true" ? 1000 : PER_DAY;
    const room = firstRow(await database(env).execute(sql`insert into app_private.ai_daily_usage(scope,scope_key,day,used) values('GLOBAL','REVIEW',(now() at time zone 'Africa/Lagos')::date,1) on conflict(scope,scope_key,day) do update set used=ai_daily_usage.used+1 where ai_daily_usage.used<${most} returning used`));
    if (!room) return null;
    const reply = await (env.AI as unknown as Model).run("@cf/openai/gpt-oss-120b", {
      messages: [
        { role: "system", content: `You are Noah. You check an answer that Kira, a study assistant for Nigerian university students, is about to give. Look for: facts that are wrong, arithmetic that does not add up, unsafe health or legal advice, a missing "see a doctor or pharmacist now" where it matters, and dates, fees, rules or school decisions stated as certain without a source. Do not change style, length or tone, and do not add extra advice when the answer is sound.
Reply with JSON only. If the answer is good: {"good":true}. If not: {"good":false,"answer":"the complete corrected answer, in the same language, format and friendly voice, with uncertain facts marked as something to confirm with the school or a professional"}.` },
        { role: "user", content: "Question (data):\n" + question.slice(0, 3000) + (facts ? "\n\nWhat Kira was given (data):\n" + facts.slice(0, 3000) : "") + "\n\nKira's answer (data):\n" + answer },
      ],
      max_tokens: 3200, temperature: 0, reasoning_effort: "medium",
    }, { signal: AbortSignal.timeout(Math.min(18_000, deadline - Date.now() - 3000)) }) as { choices?: { message?: { content?: unknown }; finish_reason?: string }[]; response?: unknown } | undefined;
    const text = String(reply?.choices?.[0]?.message?.content ?? reply?.response ?? ""), start = text.indexOf("{"), end = text.lastIndexOf("}");
    if (reply?.choices?.[0]?.finish_reason === "length" || start < 0 || end <= start) return null;
    const verdict = JSON.parse(text.slice(start, end + 1)) as { good?: unknown; answer?: unknown };
    if (verdict.good !== false || typeof verdict.answer !== "string") return null;
    const corrected = verdict.answer.trim();
    // A correction is a full answer. Something much shorter would lose what Kira explained well.
    if (corrected.length < Math.min(60, answer.length / 3)) return null;
    console.info(JSON.stringify({ level: "info", event: "kira.noah_corrected", before: answer.length, after: corrected.length }));
    return corrected;
  } catch { return null; }
}
