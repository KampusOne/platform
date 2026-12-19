export type TheaterMode = "inline" | "portrait" | "landscape";
export type SeekBurst = { side: -1 | 1; at: number; target: number; origin: number; taps: number };

export function boundedTime(seconds: number, duration: number) {
  return Number.isFinite(seconds) && Number.isFinite(duration)
    ? Math.min(Math.max(0, duration), Math.max(0, seconds))
    : 0;
}
export function playbackTime(seconds: number) {
  const n = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    (n >= 3600 ? Math.floor(n / 3600) + ":" + pad(Math.floor(n / 60) % 60) : String(Math.floor(n / 60))) +
    ":" +
    pad(n % 60)
  );
}
// Use the outstanding target, not the last native progress callback. Rapid taps
// often arrive before a stream has completed the preceding seek.
export function seekBurst(
  last: SeekBurst | null,
  side: -1 | 1,
  at: number,
  position: number,
  duration: number,
): SeekBurst {
  const live = last && at >= last.at && at - last.at <= (last.taps > 1 ? 550 : 310);
  const origin = live ? last.target : boundedTime(position, duration);
  if (!live || last.side !== side) return { side, at, origin, target: origin, taps: 1 };
  return {
    side,
    at,
    origin: last.origin,
    target: boundedTime(last.target + 10 * side, duration),
    taps: last.taps + 1,
  };
}
export function notePosition(x: number, y: number, width: number, height: number, top: number, bottom: number) {
  const left = Math.max(0, Math.min(width - 44, x)),
    yEnd = height - bottom - 44;
  return {
    left,
    top: Math.max(top, Math.min(yEnd, y)),
    remove: Math.hypot(left + 22 - width / 2, y + 22 - (height - bottom - 45)) <= 54,
  };
}

export type PendingSeek = { at: number; target: number };

/** Native and iframe players can send the previous time before applying seek.
 * Keep the preview only until the matching sample arrives or the player reports
 * where it actually landed after a short grace period. Never tick a JS clock. */
export function lessonPosition(sample: number, duration: number, pending: PendingSeek | null, now: number) {
  const measured = boundedTime(sample, duration);
  if (pending && now >= pending.at && now - pending.at < 1100 && Math.abs(pending.target - measured) > 0.65) {
    return { position: boundedTime(pending.target, duration), pending };
  }
  return { position: measured, pending: null };
}

export function videoShape(width: number | undefined, height: number | undefined) {
  if (!width || !height || width <= 0 || height <= 0 || !Number.isFinite(width + height)) return undefined;
  return width < height ? "portrait" as const : "landscape" as const;
}
