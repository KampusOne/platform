/**
 * The voice that every browser brings along. It costs nothing and needs no server, so reading aloud
 * still works when the studio voice is out of its daily allowance or not reachable.
 */
export type SpeechVoice = { lang: string; name: string; localService?: boolean };

export const browserSpeaks = () => typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance === "function";

const women = /\b(?:female|woman|ezinne|sonia|libby|jenny|aria|samantha|karen|moira|tessa|zira|hazel|susan)\b/i, men = /\b(?:male|man|abeo|ryan|guy|daniel|david|george|mark|alex|fred|rishi)\b/i;
/** Nigerian English first, then its neighbours. Voices with "natural" in their name sound far less like a machine. */
export function bestVoice<T extends SpeechVoice>(voices: readonly T[], male: boolean): T | undefined {
  const near = ["en-ng", "en-gh", "en-ke", "en-za", "en-gb", "en-ie", "en-au", "en-us", "en"];
  const rank = (voice: T) => {
    const lang = voice.lang.toLowerCase().replace("_", "-"), place = near.findIndex((name) => lang === name || (name === "en" && lang.startsWith("en")));
    if (place < 0) return Infinity;
    return place * 10 - (/natural|neural|enhanced|premium|online/i.test(voice.name) ? 4 : 0) + ((male ? women : men).test(voice.name) ? 3 : 0) - ((male ? men : women).test(voice.name) ? 1 : 0);
  };
  return voices.reduce<{ voice?: T; rank: number }>((best, voice) => { const value = rank(voice); return value < best.rank ? { voice, rank: value } : best; }, { rank: Infinity }).voice;
}

/** Chrome falls silent in the middle of a long passage, so it gets a sentence or two at a time. */
export function breaths(text: string, most = 200): string[] {
  const parts: string[] = [];
  for (const sentence of text.replace(/\s+/g, " ").trim().replace(/([.!?;:]) /g, "$1\n").split("\n")) {
    let rest = sentence.trim();
    const last = parts.at(-1);
    if (last && last.length + rest.length + 1 <= most) { parts[parts.length - 1] = last + " " + rest; continue; }
    while (rest.length > most) {
      const head = rest.slice(0, most), cut = Math.max(head.lastIndexOf(", "), head.lastIndexOf(" ")), end = cut > most / 3 ? cut + 1 : most;
      parts.push(rest.slice(0, end).trim());
      rest = rest.slice(end).trim();
    }
    if (rest) parts.push(rest);
  }
  return parts;
}
