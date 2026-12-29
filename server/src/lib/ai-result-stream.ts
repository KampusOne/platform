import { AppError } from './errors';

export const aiResultStreamType = 'application/vnd.kampusone.ai-result+json';

/** Whitespace is valid before JSON. Sending it while inference runs keeps the
 * HTTP invocation and its proxy connection active; waitUntil alone only gives
 * a disconnected Worker another 30 seconds. The final payload is still one
 * JSON document, so native and browser clients can use response.json(). */
export function aiResultStream(job: Promise<unknown>, requestId: string) {
  const encoder = new TextEncoder();
  let finished = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => { finished = true; if (timer !== undefined) clearTimeout(timer); };
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const keepAlive = () => {
        if (finished) return;
        try { controller.enqueue(encoder.encode(' '.repeat(2048) + '\n')); }
        catch { stop(); return; }
        timer = setTimeout(keepAlive, 5000);
      };
      const finish = (payload: unknown) => {
        if (finished) return;
        stop();
        try { controller.enqueue(encoder.encode(JSON.stringify(payload))); controller.close(); }
        catch { /* A disconnected reader does not change the saved receipt. */ }
      };
      keepAlive();
      void job.then(finish, error => {
        const failure = error instanceof AppError ? error
          : new AppError(503, 'PROVIDER_UNAVAILABLE', 'This attempt could not finish. Your file is kept; retry to check the same attempt.', {reason:'AI_SAVE_FAILED',retryWithNewKey:false});
        finish({requestId,status:'failed',httpStatus:failure.status,error:{code:failure.code,message:failure.message,details:failure.details}});
      });
    },
    cancel() { stop(); },
  });
}

export const aiLiveStreamType = 'application/vnd.kampusone.ai-live+json';
const lookups: Record<string, string> = {
  find_events: 'Checking campus events', search_products: 'Checking the marketplace', search_vendors: 'Checking campus shops', search_tutors: 'Looking for tutors', search_materials: 'Looking through materials',
  find_communities: 'Checking communities', find_place: 'Checking the campus map', campus_news: 'Reading campus news', get_my_timetable: 'Checking your timetable', get_my_alarms: 'Checking your alarms', get_my_calendar: 'Checking your calendar',
  my_orders: 'Checking your orders', my_plan: 'Checking your plan', calculate: 'Working it out', take_over: 'Thinking it through', contact_support: 'Telling the team', remember: 'Saving that', forget: 'Clearing that', prepare_alarm: 'Setting up your alarm', prepare_timetable_entry: 'Preparing your class', prepare_calendar_event: 'Preparing your date',
};
/**
 * Sends an answer while it is being written, one JSON object per line:
 * {"t":"note","v":"Checking campus events"}, {"t":"text","v":"…"}, {"t":"restart"} when Kira stops to look
 * something up, then {"t":"done","v":{the saved answer}} or {"t":"failed","v":{…}}.
 * The saved answer always replaces the preview. Losing the connection loses nothing.
 */
export function aiLiveStream(requestId: string, safe: (text: string) => string) {
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined, closed = false, waiting = '', shown = false;
  let timer: ReturnType<typeof setTimeout> | undefined, alive: ReturnType<typeof setTimeout> | undefined;
  const send = (event: object) => { if (!closed && controller) try { controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')); } catch { stop(); } };
  const stop = () => { closed = true; clearTimeout(timer); clearTimeout(alive); };
  const beat = () => { if (closed) return; send({ t: 'wait' }); alive = setTimeout(beat, 8000); };
  const flush = () => {
    timer = undefined;
    // Hold back an unfinished word: a link or key is only recognised once it is whole.
    const end = Math.max(waiting.lastIndexOf(' '), waiting.lastIndexOf('\n')) + 1;
    if (!end) return;
    const text = safe(waiting.slice(0, end)).replace(/https?:\/\/\S*(?:youtube\.com|youtu\.be)\S*/gi, '');
    waiting = waiting.slice(end);
    if (text) { shown = true; send({ t: 'text', v: text }); }
  };
  const stream = new ReadableStream<Uint8Array>({ start(value) { controller = value; beat(); }, cancel() { stop(); } });
  return {
    stream,
    text(delta: string) { waiting += delta; timer ??= setTimeout(flush, 70); },
    lookup(names: string[]) { clearTimeout(timer); timer = undefined; waiting = ''; if (shown) { shown = false; send({ t: 'restart' }); } send({ t: 'note', v: lookups[names[0] ?? ''] ?? 'Checking' }); },
    note(value: string) { send({ t: 'note', v: value }); },
    follow(job: Promise<unknown>) {
      const end = (event: object) => { clearTimeout(timer); send(event); if (!closed) { stop(); try { controller?.close(); } catch { /* The reader has gone. */ } } };
      void job.then((result) => end({ t: 'done', v: result }), (error) => {
        const failure = error instanceof AppError ? error : new AppError(503, 'PROVIDER_UNAVAILABLE', 'This attempt could not finish. Your draft is kept; retry to check the same attempt.', { reason: 'AI_SAVE_FAILED', retryWithNewKey: false });
        end({ t: 'failed', v: { requestId, httpStatus: failure.status, error: { code: failure.code, message: failure.message, details: failure.details } } });
      });
      return stream;
    },
  };
}
