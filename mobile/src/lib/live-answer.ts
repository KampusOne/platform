/** Kira writes while the student reads. Each line of the response is one small JSON object. */
export const liveAnswerType = 'application/vnd.kampusone.ai-live+json';
export type LiveEvent = { t: 'wait' } | { t: 'restart' } | { t: 'note'; v: string } | { t: 'text'; v: string };
export type LiveFailure = { httpStatus: number; error: { code: string; message: string; details?: Record<string, unknown> } };

/**
 * Reads the answer line by line where the platform can stream, or all at once where it cannot.
 * The last line holds the saved answer. Without it the connection was lost, and the caller asks
 * the server for the same request again, so nothing is generated or counted twice.
 */
export async function readLiveAnswer<T>(response: Response, onEvent: (event: LiveEvent) => void, fail: (failure: LiveFailure) => Error): Promise<T> {
  let rest = '', answer: { value: T } | undefined;
  const take = (line: string) => {
    const text = line.trim();
    if (!text) return;
    const event = JSON.parse(text) as LiveEvent | { t: 'done'; v: T } | { t: 'failed'; v: LiveFailure };
    if (event.t === 'done') answer = { value: event.v };
    else if (event.t === 'failed') throw fail(event.v);
    else onEvent(event);
  };
  const reader = response.body?.getReader?.();
  if (reader) {
    const decoder = new TextDecoder();
    try {
      while (!answer) {
        const { done, value } = await reader.read();
        if (value) rest += decoder.decode(value, { stream: !done });
        const lines = rest.split('\n');
        rest = lines.pop() ?? '';
        lines.forEach(take);
        if (done) break;
      }
    } finally { void reader.cancel().catch(() => undefined); }
  } else rest = await response.text();
  if (!answer) rest.split('\n').forEach(take);
  if (!answer) throw new TypeError('Network request failed');
  return answer.value;
}

/**
 * Holds the answer that is being written, outside the chat screen. Only the small preview
 * listens to it, so a long conversation is not drawn again for every word.
 */
export function createLiveFeed(schedule: (run: () => void, ms: number) => unknown = setTimeout) {
  let state = { text: '', note: '' }, next = state, waiting = false;
  const listeners = new Set<() => void>();
  const show = () => { waiting = false; if (state === next) return; state = next; for (const listener of listeners) listener(); };
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get: () => state,
    push(event: LiveEvent) {
      if (event.t === 'text') next = { text: next.text + event.v, note: '' };
      else if (event.t === 'note') next = { text: next.text, note: event.v };
      else if (event.t === 'restart') next = { text: '', note: '' };
      else return;
      if (waiting) return;
      waiting = true;
      // A long answer takes longer to lay out, so it is refreshed less often.
      schedule(show, 50 + Math.min(300, Math.floor(next.text.length / 16)));
    },
    clear() { next = { text: '', note: '' }; show(); },
  };
}
export type LiveFeed = ReturnType<typeof createLiveFeed>;
