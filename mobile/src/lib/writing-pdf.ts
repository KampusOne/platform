import type { compareSource } from "./source-comparison";
import type { Finding, ReviewArea, WritingReview, VerifiedEstimate } from "./writing-review";

function plain(value: string) {
  return value.replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[–—]/g,"-").replace(/…/g,"...")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").replace(/[^\x20-\x7e]/g,"?");
}

// Conservative Helvetica-Bold widths, in ems. Long identifiers also break.
function wrap(value: string, size: number, width = 476) {
  const lines: string[] = [];
  let line = "", units = 0;
  for (const ch of plain(value).trim()) {
    const advance = /[ilI.,'!:; ]/.test(ch) ? 0.34 : /[mwMW@%]/.test(ch) ? 1.02 : /[A-Z]/.test(ch) ? 0.8 : 0.63;
    if ((units + advance) * size > width) {
      const end = line.lastIndexOf(" ");
      if (end > 0) {
        lines.push(line.slice(0, end));
        line = line.slice(end + 1);
        units = line.length * 0.72;
      } else {
        lines.push(line); line = ""; units = 0;
      }
    }
    line += ch;
    units += advance;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

const ink = "0.12 0.10 0.10", clay = "0.68 0.20 0.10", muted = "0.38 0.34 0.32";
const paper = "0.975 0.965 0.955", rule = "0.9 0.88 0.87";
const categories: Record<ReviewArea, [string, string, string]> = {
  Patterns: ["0.54 0.22 0.09", "1 0.88 0.69", "Inspect repeated templates, generic phrasing and assistant text."],
  Clarity: ["0.68 0.22 0.11", "1 0.89 0.82", "Shorten wordy phrases and split long sentences."],
  Tone: ["0.41 0.26 0.18", "0.97 0.91 0.86", "Qualify strong claims and use precise, formal wording."],
  Evidence: ["0.58 0.38 0.06", "1 0.93 0.72", "Check quotations, support and missing references."],
  Repetition: ["0.34 0.31 0.27", "0.93 0.92 0.89", "Remove accidental duplicates and repeated reasoning."],
};

// Condense pathological inputs, e.g. thousands of identical filler words,
// without dropping any occurrence from the category totals.
function groupFindings(findings: Finding[]) {
  const grouped = findings.length > 1800;
  const rows = new Map<string, { item: Finding; count: number }>();
  for (const [index, item] of findings.entries()) {
    const key = grouped && item.area !== "Patterns" ? item.area + item.advice.replace(/\d+/g,"#") + (item.replacement || "") : String(index);
    const row = rows.get(key);
    if (row) row.count++;
    else rows.set(key,{ item, count: 1 });
  }
  return { grouped, rows: Array.from(rows.values()) };
}

// Portable base fonts, static PDF operators and byte-accurate xref offsets.
// Only labelled excerpts and feedback enter the downloaded report.
type SourceReview = { overlap: ReturnType<typeof compareSource>; draft: string; name: string; skipped: number };
export function writingPdf(
  review: WritingReview, title: string, estimate: VerifiedEstimate | null, date: string,
  comparison?: SourceReview | null,
) {
  const pages: string[] = [];
  let page = "";
  function box(x: number, y: number, w: number, h: number, color: string) {
    page += color + " rg " + [x,y,w,h].join(" ") + " re f\n";
  }
  function text(x: number, y: number, value: string, size = 11, bold = false, color = ink) {
    const safe = plain(value).replace(/[()\\]/g,"\\$&");
    page += `BT /${bold ? "F2" : "F1"} ${size} Tf ${color} rg ${x} ${y} Td (${safe}) Tj ET\n`;
  }
  function begin(section: string) {
    if (page) pages.push(page);
    page = "";
    box(0,834,595,8,clay);
    text(42,796,"KampusOne",18,true,clay);
    text(425,798,section,10,true,muted);
    box(42,54,511,1,rule);
    text(42,33,"KampusOne   /   Writing review",9,true,muted);
    text(360,33,date,9,false,muted);
    text(495,33,"Page " + (pages.length + 1),9,true,ink);
  }
  begin("WRITING REPORT");
  text(42,742,"Draft analysis",29,true);
  wrap(title || "Untitled project",12,496).slice(0,2).forEach((l,i) => text(43,715 - i*16,l,12,false,muted));
  const style = estimate?.kind === "style" ? estimate : null;
  const metric = estimate?.kind === "style" ? estimate.stylePercentage : estimate?.aiPercentage;
  const verified = estimate?.provider && estimate.reference && metric !== undefined && Number.isFinite(metric) && metric >= 0 && metric <= 100;
  const local = !verified && review.eligibleWords >= 100;
  const value = verified ? metric : local ? Math.round(1000 * review.patternedWords / review.eligibleWords) / 10 : null;
  box(42,519,511,153,paper);
  text(60,642,style ? "KIRA    /    AI-STYLE PATTERNS" : verified ? "AI WRITING ESTIMATE" : "ON-DEVICE PATTERN CHECK",10,true,clay);
  if (value !== null) {
    text(59,590,value + "%",36,true,clay);
    const scope = style ? style.marked + " of " + style.words + " prose words in passages flagged by Kira." :
      verified ? "Estimate from " + estimate!.provider : review.patternedWords + " of " + review.eligibleWords + " words in formulaic sentences.";
    wrap(scope,11,311).slice(0,2).forEach((l,i) => text(208,605 - 15*i,l,11,true));
    text(208,571,style ? "Passages with 8 or more words. References excluded." : verified ?
      "Check the provider's criteria before interpreting this figure." : "Sentences with 9 or more words. References excluded.",9,false,muted);
    box(60,551,473,5,rule);
    if (value > 0) box(60,551,473*value/100,5,clay);
    text(60,532,style || local ? "Pattern coverage cannot determine how much of a draft was written by AI." :
      "A provider estimate cannot establish authorship.",10,false,muted);
  } else {
    text(60,599,"AI writing estimate unavailable",17,true);
    text(60,567,"This draft has too little eligible prose for the local pattern measure.",11,false,muted);
    text(60,547,"The feedback below uses English writing rules.",10,false,muted);
  }
  [review.words, review.paragraphs, review.sentences, review.total].forEach((metric,index) => {
    const x = 43 + index * 129;
    text(x,475,String(metric),19,true);
    text(x,455,["Words","Body paragraphs","Sentences","Highlights"][index]!,10,false,muted);
  });
  box(42,431,511,1,rule);
  text(42,396,"Review map",18,true);
  let y = 355;
  for (const area of Object.keys(categories) as ReviewArea[]) {
    const [color, light, description] = categories[area];
    box(42,y-10,45,29,light);
    text(48,y,String(review.counts[area]),11,true,color);
    text(99,y,area,11,true,color);
    text(183,y,description,10,false,ink);
    y -= 39;
  }
  box(42,161,511,1,rule);
  text(42,136,"Tone",11,true,muted);
  text(132,136,review.tone,11,true);
  text(42,110,"Check highlighted passages against your evidence and department guidelines.",10,false,muted);
  text(42,87,"No external similarity search was performed. This report cannot certify originality.",10,true,muted);

  if (comparison) {
    const { overlap, draft, name, skipped } = comparison;
    begin("PLAGIARISM TEST");
    text(42,744,"Source comparison",25,true);
    wrap(name || "Supplied document",12,490).slice(0,2).forEach((line,i) => text(43,718-16*i,line,12,false,muted));
    box(42,536,511,142,paper);
    text(60,650,"EXACT WORDING   /   ONE SUPPLIED SOURCE",10,true,clay);
    if (overlap.percent === null) {
      text(60,606,"Too little text to compare",20,true);
      text(60,580,"Each document needs at least " + overlap.minimum + " readable words.",11);
    } else {
      const percent = overlap.covered > 0 && overlap.percent === 0 ? "<0.1%" :
        overlap.covered < overlap.total && overlap.percent === 100 ? ">99.9%" : overlap.percent + "%";
      text(59,602,percent,29,true,clay);
      text(213,620,overlap.covered + " of " + overlap.total + " draft words matched.",12,true);
      text(213,598,"Minimum sequence length of " + overlap.minimum + " words.",10,false,muted);
      text(60,576,"Each draft word counts once, including words in quotations and headings.",10,false,muted);
    }
    text(60,553,"A match cannot establish plagiarism or AI authorship.",10,true,muted);
    if (skipped) text(43,515,"Unreadable pages excluded from the comparison source (" + skipped + ").",10,true,clay);
    text(43,478,"Matched passages",16,true);
    const samples = overlap.matches.slice(0,5);
    text(43,456,!samples.length ? (overlap.percent === null ? "No score available." : "No matching passages at this length.") :
      "Showing the first " + samples.length + " of " + overlap.matches.length + " matches. Check the context and citations.",10,false,muted);
    samples.forEach((match,i) => {
      const top = 420 - 71*i;
      const excerpt = draft.slice(match.start, Math.min(match.end, match.start + 300));
      const lines = wrap(excerpt,11,482);
      text(43,top,"Match " + (i+1) + "   /   " + match.count + " words",10,true,clay);
      lines.slice(0,2).forEach((line,j) => {
        const truncated = j===1 && (lines.length>2 || match.end-match.start>300);
        text(43,top-18-15*j,line+(truncated ? "..." : ""),11);
      });
      box(43,top-49,510,1,rule);
    });
  }

  const { grouped, rows } = groupFindings(review.allFindings);
  function detailPage() {
    begin("EDITING NOTES");
    text(42,747,"Revision guide",21,true);
    text(42,725,grouped ? "Similar findings are grouped. The first example and total occurrences are shown."
      : "Highlighted excerpts identify wording to check. Paragraph numbers refer to the body of the draft.",10,false,muted);
    y = 685;
  }
  for (const [index, {item, count}] of rows.entries()) {
    const sample = wrap(item.excerpt,11,469);
    const advice = wrap(item.advice,10,480);
    const fix = item.replacement ? wrap("Suggested change: " + item.replacement,11,480) : [];
    const height = 50 + sample.length * 15 + advice.length * 14 + fix.length * 16;
    if (index === 0 || y - height < 59) detailPage();
    const [color, light] = categories[item.area];
    text(42,y,`${index + 1}. ${item.area}`,12,true,color);
    text(265,y,(item.sourcePage ? "Source p. " + item.sourcePage + "  /  " : "") + `Paragraph ${item.paragraph}${count > 1 ? "  /  " + count + " occurrences" : ""}`,10,false,muted);
    y -= 22;
    box(42,y - sample.length * 15 + 9,511,sample.length * 15 + 9,light);
    box(42,y - sample.length * 15 + 9,3,sample.length * 15 + 9,color);
    for (const line of sample) { text(54,y,line,11,true); y -= 15; }
    y -= 9;
    for (const line of advice) { text(45,y,line,10,false,muted); y -= 14; }
    for (const line of fix) { text(45,y,line,11,true,color); y -= 16; }
    y -= 19;
  }
  pages.push(page);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + 2*i} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];
  for (const [index, stream] of pages.entries()) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6+index*2} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  }
  let pdf = "%PDF-1.4\n";
  const offsets = ["0000000000 65535 f "];
  objects.forEach((object, i) => {
    offsets.push(String(pdf.length).padStart(10,"0") + " 00000 n ");
    pdf += `${i+1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n${offsets.join("\n")}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
