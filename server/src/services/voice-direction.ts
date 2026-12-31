/**
 * What a good speaker does with a written lesson before saying it. Signs become words, and the text gets marks
 * for pauses, breaths and a laugh. The transcript on the phone never changes: the marks exist only for the voice.
 */
type Voice = "alba" | "marius";
/** Greek letters, small raised and lowered signs and units: what a formula is full of and no voice can read. */
const greek: Record<string, string> = { α: "alpha", β: "beta", γ: "gamma", Γ: "gamma", δ: "delta", Δ: "delta", ε: "epsilon", ϵ: "epsilon", ζ: "zeta", η: "eta", θ: "theta", Θ: "theta", κ: "kappa", λ: "lambda", Λ: "lambda", μ: "mu", µ: "mu", ν: "nu", ξ: "xi", π: "pi", ρ: "rho", σ: "sigma", Σ: "sigma", τ: "tau", φ: "phi", Φ: "phi", ϕ: "phi", χ: "chi", ψ: "psi", Ψ: "psi", ω: "omega", Ω: "omega", ℛ: "R", ℝ: "R", ℓ: "l", ℏ: "h bar" };
const lowered = "₀₁₂₃₄₅₆₇₈₉", raised = "⁰¹²³⁴⁵⁶⁷⁸⁹", small: Record<string, string> = { ₐ: "a", ₑ: "e", ₕ: "h", ᵢ: "i", ⱼ: "j", ₖ: "k", ₗ: "l", ₘ: "m", ₙ: "n", ₒ: "o", ₚ: "p", ᵣ: "r", ₛ: "s", ₜ: "t", ᵤ: "u", ᵥ: "v", ₓ: "x" };
const units: Record<string, [string, string]> = { V: ["volt", "volts"], A: ["ampere", "amperes"], W: ["watt", "watts"], Hz: ["hertz", "hertz"], Ω: ["ohm", "ohms"], F: ["farad", "farads"], H: ["henry", "henries"], N: ["newton", "newtons"], J: ["joule", "joules"], Pa: ["pascal", "pascals"], C: ["coulomb", "coulombs"], T: ["tesla", "teslas"], Wb: ["weber", "webers"], g: ["gram", "grams"], m: ["metre", "metres"], s: ["second", "seconds"], L: ["litre", "litres"], l: ["litre", "litres"], mol: ["mole", "moles"], eV: ["electronvolt", "electronvolts"], K: ["kelvin", "kelvin"] };
const sizes: Record<string, string> = { p: "pico", n: "nano", μ: "micro", µ: "micro", u: "micro", m: "milli", c: "centi", k: "kilo", M: "mega", G: "giga" };
/** Letters are a unit only behind a number and in front of a break. "5 A" can be a grade and "20s" an age, so a lone A, C, F or K stays a letter, and a small one needs its space. */
const measure = /(?<![\w.₦$€£])(\d[\d,]*(?:\.\d+)?)([ \u00a0]?)([pnμµumckMG]?)(Hz|Pa|Wb|mol|eV|[VAWΩFHNJCTgmsLlK])(?![\w²³/·^])/gu;
function formulas(text: string) {
  return text
    .replace(/\$\$?/g, " ").replace(/\\(?:d|t)?frac\s*\{([^{}]{1,80})\}\s*\{([^{}]{1,80})\}/g, " $1 divided by $2 ").replace(/\\sqrt\s*\{([^{}]{1,80})\}/g, " the square root of $1 ").replace(/\\(?:times|cdot)\b/g, " × ").replace(/\\(?:text|mathrm|mathbf)\s*\{([^{}]{1,60})\}/g, "$1").replace(/\\(alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|omega|eta)\b/gi, (_, name: string) => " " + name.toLowerCase() + " ").replace(/\\[a-z]+/gi, " ").replace(/\\[,;!()[\]]/g, " ")
    .replace(/(?<=[\p{L}])_\{?(\w{1,12})\}?/gu, " $1").replace(/[{}]/g, "")
    .replace(/([₀-₉]+)/g, (digits) => { const plain = [...digits].map((sign) => lowered.indexOf(sign)).join(""); return plain === "0" ? " nought" : " " + plain; }).replace(/[ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ]+/g, (signs) => " " + [...signs].map((sign) => small[sign]).join(""))
    .replace(/⁻?[⁰⁴⁵⁶⁷⁸⁹]+|⁻[¹²³]+/g, (signs) => " to the power of " + (signs.startsWith("⁻") ? "minus " : "") + [...signs.replace("⁻", "")].map((sign) => raised.indexOf(sign)).join(""))
    .replace(measure, (whole, value: string, gap: string, size: string, unit: string) => {
      const name = units[unit]?.[value === "1" ? 0 : 1];
      if (!name || size === "u" && !/[FH]/.test(unit) || !size && (/^[ACFK]$/.test(unit) || /^[a-zL]$/.test(unit) && !gap) || size && !gap && /^[mKl]$/.test(unit) && size !== "c" && size !== "k" && size !== "m") return whole;
      return value + " " + (unit === "Ω" && /[kM]/.test(size) ? (size === "k" ? "kil" : "meg") + name : (sizes[size] ?? "") + name);
    })
    .replace(/\s*[·∙⋅]\s*(?=[\p{L}\d(])/gu, " times ").replace(/\s*[⁄∕]\s*/g, " divided by ").replace(/(?<=[\p{L}\d)])\s+\/\s+(?=[\p{L}\d(])/gu, " divided by ").replace(/(?<![\w/])(\d{1,3})\/([A-Za-z])(?![\p{L}/])/gu, "$1 divided by $2")
    .replace(/\s*∝\s*/g, " is proportional to ").replace(/∞/g, " infinity ").replace(/∑/g, " the sum of ").replace(/∫/g, " the integral of ").replace(/∂/g, " d ").replace(/∴/g, " therefore ")
    .replace(/[αβγΓδΔεϵζηθΘκλΛμµνξπρσΣτφΦϕχψΨωΩℛℝℓℏ]/gu, (letter, at: number, whole: string) => (/[\p{L}\d]/u.test(whole[at - 1] ?? "") ? " " : "") + greek[letter] + (/[\p{L}\d]/u.test(whole[at + 1] ?? "") ? " " : ""));
}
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
  let out = formulas(text.normalize("NFC")).replace(/<[^>]{1,40}>/g, " ").replace(/\[\d+\]/g, "").replace(/```[\s\S]*?```/g, " The example is in your notes. ").replace(/[*_`#]+/g, "").replace(/^\s*(?:[-•–]|\d{1,2}[.)])\s+/gm, "");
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
