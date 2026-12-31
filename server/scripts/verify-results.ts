import { readResultPicture } from '../src/services/read-result';
import type { AIEnvironment } from '../src/lib/ai-provider';
import type { Bindings } from '../src/types';

/** One invented result sheet: the picture, and [code, units, grade] of every course on it. */
export type ResultFixture = { name: string; image: string; expected: [string, number, string][] };

/**
 * Reads an invented result sheet the way a student's scan is read, with the real picture model.
 * The sheets hold nobody's data, so the check may show what the model answered.
 */
export async function verifyResult(env: AIEnvironment, { name, image, expected }: ResultFixture) {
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
  const courses = read?.sheet.terms.flatMap((term) => term.courses) ?? [], found = new Map(courses.map((course) => [course.code, course]));
  const missing = expected.filter(([code]) => !found.has(code)).map(([code]) => code);
  const wrong = expected.flatMap(([code, units, grade]) => { const course = found.get(code); return course && (course.units !== units || course.grade !== grade) ? [`${code} ${course.units ?? '?'}${course.grade ?? '?'} instead of ${units}${grade}`] : []; });
  const extra = courses.filter((course) => !expected.some(([code]) => code === course.code)).map((course) => course.code);
  return { name, outcome: !missing.length && !wrong.length && !extra.length ? 'read_completely' : 'read_partly', right: expected.length - missing.length - wrong.length, of: expected.length, missing, wrong, extra, terms: read?.sheet.terms.length ?? 0, average: read?.averages.total.average ?? null, elapsedMs: Date.now() - start, neurons: steps.reduce((sum, step) => sum + step.neurons, 0), steps };
}
