/** Verified, contiguous phrase matches in one supplied source. Only aggregate
 * counts and offsets leave this function. Overlapping phrases count once. */
export function compareSource(draft: string, reference: string, strict = true) {
  const size = strict ? 8 : 12;
  const tokens = (s: string) => Array.from(s.matchAll(/[\p{L}\p{N}]+(?:[’'][\p{L}\p{N}]+)*/gu), hit => ({
    start: hit.index!, end: hit.index! + hit[0].length, word: hit[0].toLowerCase().replaceAll("’","'"),
  }));
  const source = tokens(reference);
  const words = tokens(draft);
  const phrase = (items: typeof words, i: number) => items.slice(i, i+size).map(t=>t.word).join(" ");
  const index = new Map<string,number>();
  for (let i=0; i<=source.length-size; i++) {
    const key = phrase(source,i);
    if (!index.has(key)) index.set(key,i);
  }
  let covered = 0, last = 0;
  const matches: {start:number; end:number; sourceStart:number; sourceEnd:number; count:number}[] = [];
  for (let i=0; i<=words.length-size; i++) {
    const other = index.get(phrase(words,i));
    if (other === undefined) continue;
    covered += Math.min(size, i + size - last);
    const current = matches[matches.length - 1];
    // Extend a highlight only when the corresponding source span is contiguous too.
    if (current && last === i+size-1 && current.sourceEnd === source[other+size-2]!.end) {
      current.end = words[i+size-1]!.end;
      current.sourceEnd = source[other+size-1]!.end;
      current.count++;
    } else {
      matches.push({ start: words[i]!.start, end: words[i+size-1]!.end,
        sourceStart: source[other]!.start, sourceEnd: source[other+size-1]!.end, count:size });
    }
    last = i+size;
  }
  return { minimum:size, covered, total:words.length, matches,
    percent:words.length < size || source.length < size ? null : Math.round(1000*covered/words.length)/10 };
}
