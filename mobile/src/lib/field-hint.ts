// Estimate glyph widths in ems. The actual/native input gets the unmodified
// font, value, cursor and scaling. Only its empty, single-line hint can change.
function ems(text: string) {
  let width=0;
  for (const c of text) {
    if (/^[ilI.!' ,:;|]$/.test(c)) width+=.34;
    else if (/^[mwMW@%#&]$/.test(c)) width+=.99;
    else if (/^[A-Z0-9]$/.test(c)) width+=.72;
    else if ((c.codePointAt(0) ?? 0)>255) width+=1.06;
    else width+=.61;
  }
  return width;
}

export function fieldHint(hint:string, width:number, fontSize:number) {
  const space = Math.max(0, width-6)/Math.max(1,fontSize);
  if (!hint || ems(hint)<=space) return hint;
  const search = /^(Search|Find|Look up)\b/i.test(hint);
  const reduced = hint.split(/,|\s+(?:or|and|·|\()\s*/i)[0]?.trim();
  if (reduced && ems(reduced)<=space) return reduced;
  if (search && space>=4.15) return "Search";
  if (search && space>=2.55) return "Find";
  const chars = Array.from(hint);
  let used=1.06, end=0;
  while (end<chars.length && used+ems(chars[end]!)<=space) used+=ems(chars[end++]!);
  return (end ? chars.slice(0,end).join("").trimEnd() : "")+"…";
}
