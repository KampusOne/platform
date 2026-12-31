import type { compareSource } from "./source-comparison";
import type { Finding, ReviewArea, WritingReview, VerifiedEstimate } from "./writing-review";

function plain(value: string) {
  return value.replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[–—]/g,"-").replace(/…/g,"...")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/\s+/g," ").replace(/[^\x20-\x7e]/g,"?");
}

// Maximum advance of each printable ASCII character across the two standard
// base-font metrics (thousandths of an em). Re-measure a word after it wraps.
const advances = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 1015, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
function wrap(value: string, size: number, width = 476) {
  const source = plain(value).trim();
  const lines: string[] = [];
  for(let start=0; start<source.length;) {
    let end=start, units=0, space=-1;
    while(end<source.length) {
      units+=advances[source.charCodeAt(end)-32]??1020;
      if(units*size>width*1000)break;
      if(source[end]===" ")space=end;
      end++;
    }
    if(end<source.length && space>start && source[end]!==" ")end=space;
    end=Math.max(start+1,end);
    lines.push(source.slice(start,end).trimEnd());
    start=end+(source[end]===" "?1:0);
  }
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
  const midnight = "0.24 0.105 0.083", rust = "0.65 0.235 0.135";
  const peach = "1 0.76 0.55", light = "1 0.946 0.886", white = "1 1 1";
  const dateLabel = plain(date).slice(0,24);
  function disk(x:number,y:number,r:number,color:string) {
    const d=r*0.552285;
    page += `${color} rg ${x+r} ${y} m ${x+r} ${y+d} ${x+d} ${y+r} ${x} ${y+r} c ${x-d} ${y+r} ${x-r} ${y+d} ${x-r} ${y} c ${x-r} ${y-d} ${x-d} ${y-r} ${x} ${y-r} c ${x+d} ${y-r} ${x+r} ${y-d} ${x+r} ${y} c f\n`;
  }
  function line(x:number,y:number,x2:number,y2:number,width:number,color:string) {
    page += `q ${color} RG ${width} w 1 J ${x} ${y} m ${x2} ${y2} l S Q\n`;
  }
  function footer() {
    box(42,54,511,0.75,rule);
    text(42,32,"KampusOne   /   Plagiarism Test",9,true,muted);
    text(282,32,wrap(dateLabel,9,156)[0]??"",9,false,muted);
  }
  function begin(section: string) {
    if (page) pages.push(page);
    page = "";
    box(42,834,511,8,light);
    box(42,834,64,8,rust);
    box(42,782,511,0.75,rule);
    box(42,782,64,2.5,rust);
    text(42,798,"KampusOne",17,true,rust);
    text(423,800,section,10,true,muted);
    footer();
  }

  // A print-safe, local illustration. No network request or document text
  // leaves the export process, and thin details remain sharp when zoomed.
  box(0,0,595,842,"1 0.993 0.983");
  box(42,810,511,7,peach);
  box(42,810,128,7,rust);
  text(42,763,"KampusOne",22,true,rust);
  text(431,768,"PLAGIARISM TEST",11,true,midnight);
  line(42,742,553,742,0.8,rule);
  text(42,687,"KIRA   /   ACADEMIC WRITING",10,true,rust);
  text(39,614,"Writing",63,true,midnight);
  text(39,550,"review",63,true,rust);

  // Ring-bound document with a magnified passage.
  disk(452,614,93,light);
  page += "q 0.98 0.18 -0.18 0.98 403 531 cm\n";
  box(4,-4,118,143,peach);
  box(0,0,118,143,white);
  box(0,0,7,143,midnight);
  for(let i=0;i<7;i++) line(-4,11+i*20,5,11+i*20,2.5,rust);
  box(21,118,48,7,rust);
  for(let i=0;i<7;i++)box(21,97-i*11,i===6?51:78,3,"0.79 0.73 0.67");
  page += "Q\n";
  line(483,593,521,555,12,midnight);
  disk(459,617,37,midnight);disk(459,617,32,light);
  line(442,618,454,606,6,rust);line(454,606,477,630,6,rust);

  const subtitle=wrap(title.trim()||"Untitled project",17,486);
  subtitle.slice(0,4).forEach((l,i)=>text(43,474-i*22,l+(i===3&&subtitle.length>4?"...":""),17,true,ink));
  line(43,377,553,377,0.7,rule);
  text(43,345,"DOCUMENT OVERVIEW",10,true,rust);
  [review.words,review.paragraphs,review.sentences,review.total].forEach((n,i)=>{
    const x=43+129*i;
    if(i)box(x-12,260,0.6,52,rule);
    text(x,286,String(n),24,true,midnight);
    text(x,264,["Words","Body paragraphs","Sentences","Highlights"][i]!,11,false,muted);
  });
  box(42,99,511,111,paper);box(42,99,3,111,rust);
  text(59,179,"How to use this report",14,true,midnight);
  text(59,155,"Check the highlighted passages against your draft and sources.",11,false,ink);
  text(59,137,"Use the revision plan on the last page to decide where to start.",11,false,ink);
  text(59,116,comparison?"Exact wording was checked against one supplied source.":"No comparison source was supplied.",10,true,rust);
  footer();

  begin("REVIEW MAP");
  text(42,742,"Draft analysis",29,true,midnight);
  wrap(title || "Untitled project",12,496).slice(0,2).forEach((l,i) => text(43,715 - i*16,l,12,false,muted));
  const style = estimate?.kind === "style" ? estimate : null;
  const metric = estimate?.kind === "style" ? estimate.stylePercentage : estimate?.aiPercentage;
  const verified = !!estimate && typeof estimate.provider==="string" && !!estimate.provider.trim() &&
    typeof estimate.reference==="string" && !!estimate.reference.trim() &&
    (estimate.kind==="style" || estimate.kind==="signed" || estimate.kind===undefined) &&
    metric !== undefined && Number.isFinite(metric) && metric >= 0 && metric <= 100;
  const local = !verified && review.eligibleWords >= 100;
  const value = verified ? metric : local ? Math.round(1000 * review.patternedWords / review.eligibleWords) / 10 : null;
  box(42,519,511,153,paper);
  text(60,642,style && verified ? "KIRA    /    STYLE PATTERNS" : verified ? "AI WRITING ESTIMATE" : "ON-DEVICE PATTERN CHECK",10,true,clay);
  if (value !== null) {
    text(59,590,Number(value.toFixed(2)) + "%",32,true,clay);
    const scope = style && verified ? style.marked + " of " + style.words + " prose words in passages flagged by Kira." :
      verified ? "Estimate from " + estimate!.provider : review.patternedWords + " of " + review.eligibleWords + " words in formulaic sentences.";
    wrap(scope,11,311).slice(0,2).forEach((l,i) => text(208,605 - 15*i,l,11,true));
    text(208,571,style && verified ? "Passages with 8 or more words. References excluded." : verified ?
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
  text(42,396,"What we checked",18,true,midnight);
  let y = 355;
  for (const area of Object.keys(categories) as ReviewArea[]) {
    const [color, light, description] = categories[area];
    box(42,y-10,45,29,light);
    text(48,y,String(review.counts[area]),review.counts[area]>=100000?9:11,true,color);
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
    if(samples.length<=3) {
      box(42,80,511,86,light);
      text(58,140,"How to review a match",12,true,rust);
      text(58,119,"If you copied the passage, use quotation marks and add a reference. For a",11);
      text(58,102,"paraphrase, explain the idea in your own words and credit the original author.",11);
    }
  }

  const { grouped, rows } = groupFindings(review.allFindings);
  function detailPage() {
    begin("EDITING NOTES");
    text(42,747,"Revision guide",23,true,midnight);
    text(42,725,grouped ? "Similar findings are grouped. The first example and total occurrences are shown."
      : "Highlighted excerpts identify wording to check. Paragraph numbers refer to the body of the draft.",10,false,muted);
    y = 685;
  }
  for (const [index, {item, count}] of rows.entries()) {
    const sample = wrap(item.excerpt,11,469);
    const advice = wrap(item.advice,10,480);
    const fix = item.replacement ? wrap("Try \"" + item.replacement + "\"",11,480) : [];
    const [color, tint] = categories[item.area];
    const lines=[
      ...sample.map(value=>({value,kind:"excerpt",height:17})),
      ...advice.map(value=>({value,kind:"advice",height:15})),
      ...fix.map(value=>({value,kind:"fix",height:17})),
    ];
    const height = 53 + lines.reduce((sum,current)=>sum+current.height,0);
    if (index===0 || y < 138 || (y-height<66 && height<=619)) detailPage();
    const header=(continued:boolean)=>{
      text(42,y,(index+1)+". "+item.area+(continued?" (continued)":""),12,true,color);
      const location=(item.sourcePage ? "Source p. " + item.sourcePage + "  /  " : "") +
        "Paragraph "+item.paragraph+(count>1?"  /  "+count+" occurrences":"");
      text(265,y,location,10,false,muted);
      y-=23;
    };
    header(false);
    for(const [n,entry] of lines.entries()){
      if(n && entry.kind!==lines[n-1]?.kind)y-=7;
      if(y<76){detailPage();header(true);}
      if(entry.kind==="excerpt"){
        box(42,y-5,511,17,tint);box(42,y-5,3,17,color);
        text(54,y,entry.value,11,true);
      }else if(entry.kind==="advice"){
        text(54,y,entry.value,10,false,ink);
      }else{
        text(54,y,entry.value,11,true,color);
      }
      y-=entry.height;
    }
    y-=21;
  }
  if (rows.length && y >= 198) {
    box(42,80,511,87,light);
    text(58,140,"Before you apply changes",12,true,rust);
    text(58,119,"Check the quoted wording in the original document. Keep names, measurements",11);
    text(58,102,"and direct quotations intact. Check that each new claim has a source.",11);
  }

  // The final page stays at the end even when a source comparison is attached
  // and no writing notes are present. Keep authorship, style and overlap apart.
  begin("SUMMARY");
  text(42,739,"Your revision plan",29,true,midnight);
  text(43,711,review.total===0 ? "No writing flags surfaced in this check." :
    `${review.total} ${review.total===1?"highlight":"highlights"} to check across ${review.paragraphs} body ${review.paragraphs===1?"paragraph":"paragraphs"}.`,12,false,muted);
  const ai = verified && !style ? Number(metric.toFixed(2)) : null;
  const coverage = style && verified && value!==null ? Number(value.toFixed(2)) :
    review.eligibleWords>=100 ? Math.round(1000 * review.patternedWords / review.eligibleWords) / 10 : null;
  const source = comparison?.overlap;
  const exact = !source || source.percent===null ? null :
    source.covered>0 && source.percent===0 ? "<0.1%" :
    source.covered<source.total && source.percent===100 ? ">99.9%" : source.percent+"%";
  box(42,575,511,104,midnight);
  const metrics = [
    ["AI WRITING",ai===null?"Unavailable":ai+"%",ai===null?"No provider estimate":"Provider estimate"],
    ["STYLE PATTERNS",coverage===null?"Unavailable":coverage+"%",style&&verified?"Kira pattern coverage":"Local rule coverage"],
    ["EXACT WORDING",exact??(source?"Too short":"Unchecked"),source?"One supplied source":"No source supplied"],
  ] as const;
  metrics.forEach(([label,metric,context],i)=>{
    const x=58+i*168;
    if(i>0)box(x-12,592,0.5,68,"0.52 0.35 0.28");
    text(x,651,label,9,true,peach);
    text(x,619,metric,metric.includes("%")?24:19,true,white);
    text(x,597,context,9,false,light);
  });
  const attribution=ai===null?"AI writing estimate unavailable. Style patterns cannot establish who wrote a passage.":
    "AI estimate from "+estimate!.provider+". A prediction cannot establish authorship.";
  wrap(attribution,10,504).slice(0,2).forEach((l,i)=>text(43,554-14*i,l,10,false,muted));
  function heading(number:string,label:string,y:number) {
    text(43,y,number,12,true,rust);
    text(78,y,label,16,true,midnight);
    box(43,y-11,509,0.65,rule);
  }
  function note(body:string,y:number,maxLines:number) {
    const lines=wrap(body,11,470);
    lines.slice(0,maxLines).forEach((l,i)=>text(78,y-i*15,l+(i===maxLines-1 && lines.length>maxLines?"...":""),11,false,ink));
  }
  const areas=Object.keys(categories) as ReviewArea[];
  const passed=areas.filter(area=>review.counts[area]===0);
  heading("01","Checks with no flags",499);
  note(!review.words ? "There was no readable text to check. Check the upload and run the test again." :
    passed.length ? passed.join(", ")+". Read these sections once more before submission." :
    "Every category has at least one flag. Check each passage in context before changing it.",467,3);
  heading("02","Review first",394);
  const priority=(["Evidence","Patterns","Clarity","Repetition","Tone"] as ReviewArea[])
    .filter(area=>review.counts[area]>0).slice(0,2);
  if(!priority.length) note("Read the draft aloud and check that the citations match your reference list.",360,2);
  priority.forEach((area,i)=>{
    const example=review.allFindings.find(f=>f.area===area);
    const location=example?" Start at paragraph "+example.paragraph+".":"";
    note(area+" ("+review.counts[area]+"). "+categories[area][2]+location,360-i*39,2);
  });
  heading("03","Auto fix suggestions",258);
  const edits=review.allFindings.filter(f=>f.replacement!==undefined);
  const first=edits[0];
  if(first){
    note(`${edits.length} ${edits.length===1?"suggestion is":"suggestions are"} available in the app. In paragraph ${first.paragraph}, change "${first.excerpt}" to "${first.replacement}".`,224,3);
    note("Use the suggested wording only if it preserves your meaning. Read the whole sentence after each change and run the test again.",166,3);
  } else {
    note("No automatic replacements are available. Check the claims and quotations yourself. Keep measurements, names and technical terms accurate.",224,4);
  }
  box(42,75,511,42,light);
  text(55,92,"The test does not search the web or certify academic originality.",11,true,midnight);
  pages.push(page);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + 2*i} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];
  for (const [index, body] of pages.entries()) {
    page="";
    text(465,32,"Page "+(index+1)+" of "+pages.length,9,true,ink);
    const stream=body+page;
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
