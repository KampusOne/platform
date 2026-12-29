/**
 * What a good speaker does with a written lesson before saying it. Signs become words, and the text gets marks
 * for pauses, breaths and a laugh. The transcript on the phone never changes: the marks exist only for the voice.
 */
type Voice = "alba" | "marius";
const signs: [RegExp, string][] = [
  [/https?:\/\/\S+/gi, "the link in your notes"], [/₦\s?(\d(?:[\d,.]*\d)?)(?:\s?(k|m|bn)\b)?/gi, (_: string, amount: string, unit?: string) => amount + (unit ? { k: " thousand", m: " million", bn: " billion" }[unit.toLowerCase()] : "") + " naira"] as unknown as [RegExp, string],
  [/\be\.g\.,?/gi, "for example,"], [/\bi\.e\.,?/gi, "that is,"], [/\bvs\.?(?=\s)/gi, "versus"], [/\betc\.?/gi, "and so on"], [/\bapprox\.?(?=\s)/gi, "about"], [/\bw\/o\b/gi, "without"], [/\bNo\.\s?(?=\d)/g, "number "],
  [/(\d)\s?%/g, "$1 percent"], [/(\d)\s?°C\b/g, "$1 degrees Celsius"], [/(\d)\s?km\/h\b/g, "$1 kilometres per hour"], [/(\d)\s?m\/s²|(\d)\s?m\/s\^2/g, "$1$2 metres per second squared"], [/(\d)\s?m\/s\b/g, "$1 metres per second"], [/\b([1-9]00)\s?L\b/g, "$1 level"],
  [/\s*(?:→|⇒|->|=>)\s*/g, ", which gives "], [/\s*(?:≠|!=)\s*/g, " is not equal to "], [/\s*(?:≤|<=)\s*/g, " is at most "], [/\s*(?:≥|>=)\s*/g, " is at least "], [/\s*≈\s*/g, " is about "], [/(?<=[\w)²³])\s*=\s*(?=[\w(√-])/g, " equals "],
  [/(?<=[\w)²³])\s*×\s*(?=[\w(])/g, " times "], [/(?<=\d)\s*\*\s*(?=\d)/g, " times "], [/(?<=[\w)²³])\s*÷\s*(?=[\w(])/g, " divided by "], [/(?<=[\w)²³])\s\+\s(?=[\w(])/g, " plus "], [/√\s?/g, "the square root of "], [/²|\^2\b/g, " squared"], [/³|\^3\b/g, " cubed"], [/\^(\d+)/g, " to the power of $1"], [/\bπ\b/g, "pi"], [/±/g, " plus or minus "],
  [/\bCGPA\b/g, "C G P A"], [/\bGPA\b/g, "G P A"], [/\bDNA\b/g, "D N A"], [/\bRNA\b/g, "R N A"], [/\bATP\b/g, "A T P"], [/&/g, " and "],
];
const humour = /(?:😂|🤣|😆|😅|\bha\s?ha(?:\s?ha)*\b|\blol\b|\((?:laughs?|laughing|chuckles?)\)|\[(?:laughs?|laughing|chuckles?)\])/gi;
/** Words instead of signs. This alone already helps a voice that knows no marks. */
export function spokenWords(text: string) {
  let out = text.normalize("NFC").replace(/<[^>]{1,40}>/g, " ").replace(/\[\d+\]/g, "").replace(/```[\s\S]*?```/g, " The example is in your notes. ").replace(/[*_`#]+/g, "").replace(/^\s*(?:[-•–]|\d{1,2}[.)])\s+/gm, "");
  // "5 - 9 January" is a span of days, "9 - 5 = 4" is a sum.
  out = out.split("\n").map((line) => line.replace(/(?<=[\d)²³])\s[−–-]\s(?=[\d(])/g, /[=+×÷√^]/.test(line) ? " minus " : " to ").replace(/(?<=\d)–(?=\d)/g, " to ")).join("\n");
  for (const [sign, word] of signs) out = out.replace(sign, word as string);
  return out.replace(/[ \t]+/g, " ").replace(/ ([,.;:!?])/g, "$1").replace(/,\s*,/g, ",").trim();
}
/** Places where people stop for a moment: before the point, after a question to the listener, around a turn. */
const turnsHere = /(?<=[.!?…]\s)(?=(?:But here(?:'|’)s|Here(?:'|’)s the (?:trick|thing|point|catch)|Now,|However,|So,? (?:what|why|how|remember)|Remember[,:]|In other words,|Let(?:'|’)s (?:try|look|pause)|Think about it|The answer|Ready\b))/g;
const asked = /(\?)(\s+)(?=[A-Z"“])/g;
export type Direction = { text: string; style: string };
const mood = (words: string) => /\b(?:warning|careful|never forget|common mistake|lose marks|exam trap|do not confuse|don(?:'|’)t confuse)\b/i.test(words) ? "Slows down and gets a little more serious at the warning, then sounds encouraging again."
  : /\b(?:step (?:one|two|1|2)|first,|next,|then we|substitute|calculate|solve)\b/i.test(words) ? "Explains one step at a time, slower at each number, with a small lift when the answer comes out."
  : /\b(?:imagine|picture this|once upon|story|one day|suppose you)\b/i.test(words) ? "Tells it like a story to a friend: curious, playful, with suspense before the point."
  : /\b(?:welcome|today we|in this lesson|let(?:'|’)s begin|let(?:'|’)s start)\b/i.test(words) ? "Greets the listener with a smile in the voice, bright and unhurried."
  : /\b(?:well done|you(?:'|’)ve got this|good luck|that(?:'|’)s all|see you|to sum up|in summary)\b/i.test(words) ? "Warm and proud of the listener, calm at the end."
  : "Sounds interested in the subject, with emphasis on the new terms.";
/** For the expressive voice: spoken words, marks for single moments, and how the whole passage should sound. */
export function direct(text: string, voice: Voice): Direction {
  let laughs = 0;
  const marked = spokenWords(text.replace(humour, " laughmark ")).replace(/\blaughmark\b/g, () => laughs++ ? "" : "<laugh>").replace(/<laugh>\s*,/g, "<laugh>").replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
    .replace(asked, "$1 <short pause>$2").replace(turnsHere, "<short pause> ")
    // A new paragraph starts with a breath, as long as the passage is long enough for one.
    .replace(/\n{2,}(?=\S)/g, text.length > 500 ? "\n<breath> " : "\n");
  // Too many pauses sound like doubt. Ten in a passage are plenty.
  let pauses = 0;
  const calm = marked.replace(/<short pause>/g, () => ++pauses > 10 ? "" : "<short pause>").replace(/(?:<short pause>\s*){2,}/g, "<short pause> ").replace(/[ \t]{2,}/g, " ").replace(/^\s*<short pause>\s*/, "").trim();
  return { text: calm, style: mood(text) + (voice === "marius" ? " Reacts like a course mate who enjoys this." : "") };
}
/** For the standard voice, which knows no marks. It rests at punctuation, so a pause becomes three dots. */
export const paced = (text: string) => spokenWords(text.replace(humour, " ")).replace(/\p{Extended_Pictographic}\uFE0F?/gu, "").replace(turnsHere, "... ").replace(/\n+/g, " ").replace(/\s{2,}/g, " ").replace(/(?:\.\.\.\s*){2,}/g, "... ").trim();
