import { readResultPicture } from '../src/services/read-result';
import type { AIEnvironment } from '../src/lib/ai-provider';
import { imageProcessorURL } from '../src/lib/remote-timetable-image';
import type { Bindings } from '../src/types';

/** One invented result sheet: the picture, and [code, units, grade] of every course on it. */
export type ResultFixture = { name: string; image: string; expected: [string, number, string][]; /** What the picture service of this revision answers, by the turn it was asked for. Without it the live service is asked. */ cuts?: Record<string, unknown> };

/**
 * Reads an invented result sheet the way a student's scan is read, with the real picture model.
 * The sheets hold nobody's data, so the check may show what the model answered.
 */
export async function verifyResult(env: AIEnvironment, { name, image, expected, cuts }: ResultFixture) {
  const outside = globalThis.fetch;
  if (cuts) globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input) === imageProcessorURL ? Response.json({ cut: cuts[String((JSON.parse(String(init?.body)) as { turn?: number }).turn ?? '')] ?? {} }) : outside(input as RequestInfo, init)) as typeof fetch;
  const start = Date.now(), steps: { at: number; ms: number; neurons: number; asked: string; answer: string }[] = [];
  const watched = env.AI ? { ...env.AI, run: async (model: string, args: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
    const from = Date.now(), asked = JSON.stringify((args.messages as { content: unknown }[] | undefined)?.at(-1)?.content ?? '').replace(/[A-Za-z0-9+/=]{300,}/g, '[picture]').slice(0, 120);
    const keep = (answer: string, neurons = 0) => steps.push({ at: from - start, ms: Date.now() - from, neurons: Math.round(neurons), asked, answer });
    try {
      const answer = await env.AI!.run(model, args, options) as { choices?: { message?: { content?: unknown } }[]; response?: unknown; usage?: { neurons?: number } };
      keep(String(answer?.choices?.[0]?.message?.content ?? answer?.response ?? ''), answer?.usage?.neurons);
      return answer;
    } catch (error) { keep('FAILED: ' + (error instanceof Error ? error.message.slice(0, 160) : 'unknown')); throw error; }
  } } : undefined;
  const read = await readResultPicture({ ...env, ...(watched ? { AI: watched } : {}), AI_ASSISTANT_ENABLED: 'true' } as unknown as Bindings, { mimeType: 'image/jpeg', data: image }, { deadline: start + 65_000, school: null }).catch((error: unknown) => { steps.push({ at: Date.now() - start, ms: 0, neurons: 0, asked: 'reader', answer: 'THREW: ' + String(error).slice(0, 200) }); return null; });
  globalThis.fetch = outside;
  const courses = read?.sheet.terms.flatMap((term) => term.courses) ?? [], left = [...courses], missing: string[] = [], wrong: string[] = [];
  // A repeated course stands on the page twice, so every line is matched with a line of its own, the exact ones first.
  const take = (test: (course: (typeof courses)[number]) => boolean) => { const at = left.findIndex(test); return at < 0 ? null : left.splice(at, 1)[0]!; };
  const open = expected.filter(([code, units, grade]) => !take((course) => course.code === code && course.units === units && course.grade === grade));
  for (const [code, units, grade] of open) { const course = take((item) => item.code === code); if (course) wrong.push(`${code} ${course.units ?? '?'}${course.grade ?? '?'} instead of ${units}${grade}`); else missing.push(code); }
  const extra = left.map((course) => course.code);
  return { name, outcome: !missing.length && !wrong.length && !extra.length ? 'read_completely' : 'read_partly', right: expected.length - missing.length - wrong.length, of: expected.length, missing, wrong, extra, terms: read?.sheet.terms.length ?? 0, average: read?.averages.total.average ?? null, unsure: read?.unsure ?? [], short: read?.short?.length ?? 0, holes: read?.holes ?? [], elapsedMs: Date.now() - start, neurons: steps.reduce((sum, step) => sum + step.neurons, 0), steps };
}
