export type Typist = { display_name: string; avatar_url: string | null };
export type Pulse = { typing: Typist[]; stamp: string };
type Transport = (typing: boolean | undefined) => Promise<Pulse>;

// Network work is serial. Only the boolean transition leaves the phone, never
// a draft or even its length. A delayed request cannot re-enable a cleared draft.
export function startPulse(call: Transport, show: (people: Typist[]) => void, changed: () => void) {
  let closed = false,
    fetching = false,
    published = false,
    typing = false;
  let applied: number = 0,
    failures = 0,
    lastActivity = Date.now(),
    stamp: string | undefined;
  let next: ReturnType<typeof setTimeout> | undefined, expire: ReturnType<typeof setTimeout> | undefined;
  let displayed = "";
  function schedule(ms: number) {
    clearTimeout(next);
    if (!closed) next = setTimeout(() => void poll(), ms);
  }
  function update(people: Typist[]) {
    const key = JSON.stringify(people);
    if (displayed === key) return;
    displayed = key;
    show(people);
  }
  function clearServer() {
    if (published) void call(false).catch(() => undefined);
    published = false;
  }
  async function poll() {
    if (closed || fetching) return;
    fetching = true;
    clearTimeout(next);
    const now = Date.now();
    const transition = typing !== published || (typing && now - applied >= 3000) ? typing : undefined;
    let delay = 1600;
    try {
      const response = await call(transition);
      if (transition !== undefined) {
        published = transition;
        applied = now;
      }
      if (closed) return;
      failures = 0;
      const people = Array.isArray(response.typing) ? response.typing : [];
      update(people);
      if (stamp !== undefined && stamp !== response.stamp) {
        lastActivity = Date.now();
        changed();
      }
      stamp = response.stamp;
      if (people.length || typing) lastActivity = Date.now();
      if (Date.now() - lastActivity > 25000) delay = 4000;
    } catch {
      // Even if a response was lost, the presence write might have reached the server.
      if (transition === true) published = true;
      if (closed) return;
      update([]);
      failures = Math.min(4, failures + 1);
      delay = Math.min(24000, 1500 * 2 ** failures);
    } finally {
      fetching = false;
      if (closed) clearServer();
      else schedule(!failures && typing !== published ? 0 : delay);
    }
  }
  function onTyping(value: string) {
    if (closed) return;
    clearTimeout(expire);
    lastActivity = Date.now();
    typing = !!value.trim();
    if (typing) expire = setTimeout(() => onTyping(""), 2700);
    if (!fetching && !failures && typing !== published) void poll();
  }
  void poll();
  return {
    onTyping,
    stop() {
      if (closed) return;
      closed = true;
      clearTimeout(next);
      clearTimeout(expire);
      if (!fetching) clearServer();
    },
  };
}
