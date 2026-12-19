export type ReviewArea = "Patterns" | "Clarity" | "Tone" | "Evidence" | "Repetition";
export type SourcePage = { page: number; start: number };
export type Finding = {
  sourcePage?: number;
  area: ReviewArea;
  paragraph: number;
  start: number;
  excerpt: string;
  advice: string;
  replacement?: string;
};
export type WritingReview = {
  words: number;
  paragraphs: number;
  tone: string;
  sentences: number;
  averageSentence: number;
  longestSentence: number;
  counts: Record<ReviewArea, number>;
  allFindings: Finding[];
  findings: Finding[];
  total: number;
  eligibleWords: number;
  patternedWords: number;
};
const explanations = {
  template: "Kira flagged a formulaic opening or conclusion. Lead with what you found, where it happened and why it matters.",
  filler: "Kira found abstract wording without enough detail. Add a specific observation, measurement or example from your work.",
  residue: "Kira noticed what may be assistant text. Check for pasted prompts or replies and clearly attribute any intentional quotations.",
  uniform: "Kira flagged repeated sentence patterns. Compare nearby passages and connect your points through the results they describe.",
};
export type StyleEstimate = {
  kind: "style"; provider: string; reference: string;
  stylePercentage: number; words: number; marked: number;
  flags: { start: number; end: number; words: number; paragraph: number; reason: keyof typeof explanations }[];
};
export type VerifiedEstimate = StyleEstimate | {
  kind?: "signed";
  aiPercentage: number;
  provider: string;
  reference: string;
};
export const maxReviewLength = 160000;
export const reviewAreas: ReviewArea[] = ["Patterns", "Clarity", "Tone", "Evidence", "Repetition"];
const phrases: [RegExp, string][] = [
  [/\bin order to\b/gi, "to"],
  [/\bdue to the fact that\b/gi, "because"],
  [/\bat this point in time\b/gi, "now"],
  [/\bin the event that\b/gi, "if"],
  [/\ba large number of\b/gi, "many"],
  [/\bfor the purpose of\b/gi, "for"],
  [/\bprior to\b/gi, "before"],
  [/\bwith regard to\b/gi, "about"],
  [/\bhas the ability to\b/gi, "can"],
  [/\butili[sz]e\b/gi, "use"],
  [/\bdespite the fact that\b/gi, "although"],
  [/\bwith the exception of\b/gi, "except"],
  [/\bin the near future\b/gi, "soon"],
  [/\ba majority of\b/gi, "most"],
  [/\bin close proximity to\b/gi, "near"],
  [/\bon a daily basis\b/gi, "daily"],
  [/\bin spite of the fact that\b/gi, "although"],
  [/\bconducted an analysis of\b/gi, "analysed"],
  [/\bat a later date\b/gi, "later"],
  [/\bcan['’]t\b/gi, "cannot"],
  [/\bdon['’]t\b/gi, "do not"],
  [/\bwon['’]t\b/gi, "will not"],
  [/\bisn['’]t\b/gi, "is not"],
  [/\bdidn['’]t\b/gi, "did not"],
];
const informal = /\b(?:a lot of|lots of|kind of|sort of|pretty much|really|very|huge|super|awesome|stuff|things|basically|obviously|clearly|totally|gonna)\b/gi;
const strongClaim = /\b(?:proves? that|will always|will never|undoubtedly|without a doubt|everyone knows|guarantees?|the best|completely eliminates?)\b/gi;
const needsSource = /\b(?:(?:previous |recent )?(?:studies|researchers|experts|reports) (?:have )?(?:say|suggest|show|found|indicate|demonstrate)\w*|research (?:shows|suggests|indicates)|according to research)\b/i;
const citation = /\[\d[\d\s,–-]*\]|\b(?:19|20)\d\d[a-z]?\b/i;
const wordPattern = /[A-Za-zÀ-ÖØ-öø-ÿĀ-žḀ-ỿ0-9]+(?:[’'-][A-Za-zÀ-ÖØ-öø-ÿĀ-žḀ-ỿ0-9]+)*/g;

// Local editing hints only. No authorship inference is derived from these rules.
export function reviewWriting(text: string): WritingReview {
  if (!text.trim()) throw new Error("Paste a paragraph or import a document first.");
  if (text.length > maxReviewLength) throw new Error("Choose a section of up to 160,000 characters.");
  let paragraphs = 0, total = 0, toneFlags = 0, claims = 0;
  let sentences = 0, sentenceWords = 0, longestSentence = 0;
  const counts: Record<ReviewArea, number> = { Patterns: 0, Clarity: 0, Tone: 0, Repetition: 0, Evidence: 0 };
  let references = false;
  const findings: Finding[] = [];
  let eligibleWords = 0, patternedWords = 0;
  const openings = new Map<string, number>();
  const previous = new Map<string, number>();
  for (const match of text.matchAll(/[^\r\n]+/g)) {
    const line = match[0];
    if (!line.trim()) continue;
    if (/^\s*(?:references|bibliography|works cited)\s*:?\s*$/i.test(line)) { references = true; continue; }
    if (/^\s*(?:appendi(?:x|ces)|chapter\s+\w+)/i.test(line)) references = false;
    if (references) continue;
    paragraphs++;
    const add = (area: ReviewArea, hit: RegExpMatchArray, advice: string, replacement?: string) => {
      total++;
      counts[area]++;
      const excerpt = hit[0].trimStart();
      const start = match.index! + hit.index! + hit[0].length - excerpt.length;
      findings.push({ area, start, paragraph: paragraphs, excerpt: excerpt.slice(0, 180).trimEnd(), advice,
        ...(replacement !== undefined ? { replacement } : {}) });
    };
    for (const [pattern, shorter] of phrases) {
      for (const hit of line.matchAll(pattern)) {
        const replacement = /^[A-Z]/.test(hit[0]) ? shorter[0]!.toUpperCase() + shorter.slice(1) : shorter;
        if (/['’]/.test(hit[0])) {
          toneFlags++;
          add("Tone", hit, "Spell out the contraction for a more formal academic tone.", replacement);
        } else add("Clarity", hit, "A shorter phrase can carry the same meaning. Check the sentence after replacing it.", replacement);
      }
    }
    for (const hit of line.matchAll(/\b(the|this|and|is|a|an|of|in|to|for|with|on|are|by|that)\s+\1\b/gi)) {
      add("Repetition", hit, "Check for a duplicated word.", hit[1]!);
    }
    for (const hit of line.matchAll(informal)) {
      toneFlags++;
      add("Tone", hit, /['’]/.test(hit[0])
        ? "Spell out the contraction in formal project writing."
        : "Use a precise noun, quantity or observation. For example, give the measured change instead of an intensifier.");
    }
    for (const hit of line.matchAll(strongClaim)) {
      claims++;
      add("Tone", hit, "Limit this claim to your sample and conditions. Explain where the result might change.");
    }
    for (const hit of line.matchAll(/\b(?:very|quite|highly) significant\b/gi)) {
      add("Evidence", hit, "If this is a statistical result, give the test, sample size and uncertainty. Otherwise describe the practical change.");
    }
    for (const hit of line.matchAll(/\b(?:more research is needed|further studies are required|future work should be done)\b/gi)) {
      add("Clarity", hit, "Name a specific next experiment, population or measurement and explain the limitation it would address.");
    }
    for (const hit of line.matchAll(/\b(?:TBD|TODO|FIXME|citation needed|insert reference|add source here)\b/g)) {
      add("Evidence", hit, "Resolve this draft placeholder before submission. Verify the original source and add its reference.");
    }
    for (const sentence of line.matchAll(/(?:[^.!?]|\.(?=\d))+(?:[.!?]+|$)/g)) {
      const value = sentence[0].trim();
      const count = value.match(wordPattern)?.length ?? 0;
      if (count) {
        sentences++;
        sentenceWords += count;
        longestSentence = Math.max(count, longestSentence);
      }
      if (count > 32) add("Clarity", sentence, `This sentence has ${count} words. Separate the method from the result, or give each claim its own sentence.`);
      if (needsSource.test(value) && !citation.test(value)) {
        add("Evidence", sentence, "Name the study and add an in-text citation. Check that the source supports this exact claim.");
      }
      if (!needsSource.test(value) && !citation.test(value) && /[“"][^"”]{25,}["”]/.test(value)) {
        add("Evidence", sentence, "Check whether this quotation needs an author, publication date and page number or another citation in your department’s style.");
      }
      if (count >= 9 && !citation.test(value) && /\b\d+(?:\.\d+)?\s*(?:%|per cent|percent)/i.test(value)) {
        add("Evidence", sentence, "Check the basis for this percentage. Give your sample size and method or cite the original data.");
      }
      if (count >= 9) {
        eligibleWords += count;
        const opening = value.toLowerCase().match(wordPattern)?.slice(0, 4).join(" ") ?? "";
        const repeats = (openings.get(opening) ?? 0) + 1;
        openings.set(opening, repeats);
        let advice = "";
        if (/\b(?:as an ai (?:language )?model|as a large language model|here(?: is|’s|'s) (?:a|the|your) (?:revised|rewritten|improved|polished) (?:version|draft)|let me know if you(?:’d| would) like)\b/i.test(value)) {
          advice = "This sounds like an assistant response. Check for a pasted reply, or attribute the quotation if it belongs here.";
        } else if (/\b(?:in today['’]s (?:fast[- ]paced|rapidly (?:changing|evolving))|in the ever[- ]evolving (?:world|landscape)|it is (?:important|crucial|essential) to (?:note|emphasize) that|a testament to the (?:power|importance) of|delve (?:deeper )?into the (?:intricacies|world) of|paving the way for a (?:brighter|better) future)\b/i.test(value)) {
          advice = "This stock phrase could introduce many topics. Replace it with a specific finding from your own project.";
        } else if (repeats >= 3 && !previous.has(value.replace(/\s+/g, " ").toLowerCase())) {
          advice = "At least three sentences begin with the same four words. Lead this one with its distinct observation.";
        }
        if (advice) {
          patternedWords += count;
          add("Patterns", sentence, advice);
        }
        const key = value.replace(/\s+/g, " ").toLowerCase();
        const position = previous.get(key);
        if (position) add("Repetition", sentence, `This sentence also appears in paragraph ${position}. Keep it once, or explain what this occurrence adds.`);
        else previous.set(key, paragraphs);
      }
    }
  }
  findings.sort((a,b) => a.start - b.start);
  const tone = toneFlags && claims ? "Conversational and emphatic language" : toneFlags ? "Conversational wording" :
    claims ? "Strong claims to qualify" : "No informal wording or strong claims flagged";
  return {
    words: text.match(wordPattern)?.length ?? 0, paragraphs, tone,
    sentences, averageSentence: sentences ? Math.round(sentenceWords / sentences) : 0,
    eligibleWords, patternedWords, longestSentence, counts, allFindings: findings, findings: findings.slice(0, 100), total,
  };
}

export function applyWritingFix(text: string, item: Finding) {
  if (item.replacement === undefined || text.slice(item.start, item.start + item.excerpt.length) !== item.excerpt) return text;
  return text.slice(0, item.start) + item.replacement + text.slice(item.start + item.excerpt.length);
}

export function readWordXml(xml: string) {
  if (/<!DOCTYPE|<!ENTITY|\0/i.test(xml)) throw new Error("This Word file is unsupported. Save a fresh DOCX or TXT copy.");
  // Only document body runs. Never load embedded files, formulas or remote relationships.
  const parts = xml.match(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>|<\/w:p>|<w:(?:tab|br)\b[^>]*>/gi) ?? [];
  return parts.map(part => {
    if (part.startsWith("</")) return "\n";
    if (!part.endsWith("</w:t>")) return " ";
    return part.slice(part.indexOf(">") + 1, -6)
      .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, code: string) => {
        const point = code.startsWith("x") ? parseInt(code.slice(1), 16) : Number(code);
        return Number.isInteger(point) && point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "";
      })
      .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&amp;", "&");
  }).join("").trim();
}

// Convert only validated passage offsets back into excerpts on this device.
// The server receives trimmed text. Keep offsets in sync with the editor.
export function mergeStyle(text: string, base: WritingReview, result: StyleEstimate): WritingReview {
  const source = text.trim();
  const offset = text.length - text.trimStart().length;
  const error = new Error("Kira could not verify the highlighted passages. Try again.");
  if (!Array.isArray(result.flags) || !Number.isInteger(result.words) || result.words < 100 ||
      result.words > source.length || result.flags.length > 1040) throw error;
  let end = 0, marked = 0;
  const flags: Finding[] = result.flags.map(f => {
    if (!Number.isInteger(f.start) || !Number.isInteger(f.end) || f.start < end || f.end <= f.start ||
        f.end > source.length || f.end - f.start > 520 || !Number.isInteger(f.paragraph) || f.paragraph < 1 ||
        !Number.isInteger(f.words) || f.words < 8 || f.words > f.end - f.start ||
        !Object.prototype.hasOwnProperty.call(explanations, f.reason)) throw error;
    end = f.end;
    marked += f.words;
    return { area: "Patterns", start: f.start + offset, paragraph: f.paragraph,
      excerpt: source.slice(f.start, f.end), advice: explanations[f.reason] };
  });
  if (marked !== result.marked || marked > result.words || Math.round(marked * 1000 / result.words) / 10 !== result.stylePercentage) throw error;
  const allFindings = [...flags, ...base.allFindings.filter(f => f.area !== "Patterns")];
  return { ...base, counts: { ...base.counts, Patterns: flags.length }, total: allFindings.length,
    allFindings, findings: allFindings.slice(0, 100) };
}

// Resolve page labels after all checks so Kira and local excerpts agree.
// Call only while the draft matches the original PDF extraction.
export function locatePages(review: WritingReview, pages: SourcePage[]) {
  if (!pages.length) return review;
  const allFindings = review.allFindings.map(item => {
    let low = 0, high = pages.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (pages[mid]!.start <= item.start) low = mid + 1;
      else high = mid;
    }
    return low ? { ...item, sourcePage: pages[low - 1]!.page } : item;
  });
  return { ...review, allFindings, findings: allFindings.slice(0, 100) };
}
