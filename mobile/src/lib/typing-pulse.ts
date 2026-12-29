export type Typist = { display_name: string; avatar_url: string | null };
export type Pulse = { typing: Typist[]; stamp: string };
type Transport = (typing: boolean | undefined) => Promise<Pulse>;
export type Pace = { talking: number; recent: number; idle: number; quiet: number };
/** Without the live channel a chat has to look by itself. With it, new messages come by themselves, and in a private chat typing does too. */
export const pulsePace = (live: boolean, direct: boolean): Pace =>
  !live ? { talking: 1600, recent: 1600, idle: 4000, quiet: 10_000 }
  : direct ? { talking: 3000, recent: 12_000, idle: 30_000, quiet: 60_000 }
  : { talking: 2000, recent: 5000, idle: 12_000, quiet: 25_000 };

// Network work is serial. Only the boolean transition leaves the phone, never
// a draft or even its length. A delayed request cannot re-enable a cleared draft.
export function startPulse(call: Transport, show: (people: Typist[]) => void, changed: () => void, pace: () => Pace = () => pulsePace(false, true)) {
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
    let delay = pace().recent;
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
      const still = Date.now() - lastActivity, step = pace();
      delay = people.length || typing ? step.talking : still <= 25_000 ? step.recent : still <= 180_000 ? step.idle : step.quiet;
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
    /** Looks now, because the server said that something changed. */
    look() {
      if (!closed && !fetching) void poll();
    },
    stop() {
      if (closed) return;
      closed = true;
      clearTimeout(next);
      clearTimeout(expire);
      if (!fetching) clearServer();
    },
  };
}
