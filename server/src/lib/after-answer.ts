/** Work that goes on after the answer is sent. It can never change or delay that answer. */
export function afterAnswer(c: { executionCtx: { waitUntil: (work: Promise<unknown>) => void } }, work: Promise<unknown>) {
  const quiet = work.catch(() => undefined);
  // Outside a Worker, as in a test, there is nothing to hold open and the work simply finishes by itself.
  try { c.executionCtx.waitUntil(quiet); } catch { return; }
}
