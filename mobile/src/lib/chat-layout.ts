/** Keep the reference of every unchanged row during a socket or presence reconciliation. */
export function reconcileRows<T extends { id: string }>(before: T[], incoming: T[]): T[] {
  const known = new Map(before.map((row) => [row.id, row]));
  const next = incoming.map((row) => {
    const saved = known.get(row.id);
    return saved && (saved === row || JSON.stringify(saved) === JSON.stringify(row)) ? saved : row;
  });
  return before.length === next.length && next.every((row, i) => row === before[i]) ? before : next;
}

export const EDIT_WINDOW = 300_000;
export function canEditMessage(createdAt: string | undefined, now = Date.now()) {
  const age = now - Date.parse(createdAt || "");
  return age >= 0 && age < EDIT_WINDOW;
}

export function inputHeight(content: number) {
  return Math.min(132, Math.max(44, Math.ceil(content) || 44));
}

export function richMessage(value: string) {
  return /(?:^|\n)(?:#{1,6} |\|.*\||[-+] )|\*[^*\n]+\*|\x60[^\x60]+\x60|(?:^|\s)_[^_\n]+_|\$[^$\n]+\$|\\(?:\[|\(|frac|sqrt|begin)/.test(
    value,
  );
}

/** Both deployed community APIs return a post ID but wrap it differently. */
export function confirmedGroupPost(receipt: { id?: string; post?: { id?: string } } | null | undefined) {
  const id = receipt?.id || receipt?.post?.id;
  if (typeof id !== "string" || !id.trim()) throw new Error("Couldn’t confirm delivery. Your draft is kept. Retry to check.");
  return id;
}

export function confirmedVoiceNote(receipt: { message?: { id?: unknown } } | null | undefined, id: string) {
  if (!id || receipt?.message?.id !== id) throw new Error("Couldn’t confirm the voice note. Retry to check.");
}

export function chatVideoRatio(width?: number, height?: number) {
  if (!width || !height || width < 0 || height < 0) return 16 / 9;
  return Math.max(.8, Math.min(1.9, width / height));
}
