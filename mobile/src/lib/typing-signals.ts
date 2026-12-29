/** The server says over the live channel that somebody in a chat started or stopped typing. */
const listeners = new Map<string, Set<() => void>>();
export function onTypingSignal(room: string, look: () => void) {
  const set = listeners.get(room) ?? new Set<() => void>();
  set.add(look);
  listeners.set(room, set);
  return () => {
    set.delete(look);
    if (!set.size) listeners.delete(room);
  };
}
export function tellTyping(room: string) {
  for (const look of listeners.get(room) ?? []) look();
}
