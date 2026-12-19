export { campusAlarm, localClock, studentZone } from "../../../packages/contracts/src/reminder";

export type CampusSearch = { kind: "products" | "lessons"; query: string; cheapest?: boolean; maxNaira?: number; vendor?: string; limit?: number };
export function campusSearch(prompt: string): CampusSearch | undefined {
  if (prompt.length > 420 || /@|https?:|\d{7}|\b(?:don't|do not|no) (?:show|find|search|suggest|recommend)\b/i.test(prompt)) return;
  // Catalogue lookups use selected terms, never the student's full prompt.
  const shopping = /\b(?:buy|purchase|marketplace|shop|store|suggest|recommend|need|want|find|show|looking for|cheap|affordable)\b/i.test(prompt);
  if (/\b(?:do not|don't|not interested in|never|avoid)\s+(?:want|need|buy|find|show|shop|recommend)\b/i.test(prompt)) return;
  const explicitCourse = /\b(?:[a-z]{2,4}[ -]?\d{3}|tutorials?|courses?|lessons?|learning|materials?|study|teach)\b/i.test(prompt);
  const productName = /\b(laptops?|notebook computers?|macbooks?|headphones?|earbuds?|power ?banks?|textbooks?|calculators?|backpacks?|sneakers?|shoes?|shirts?|hoodies?|jeans|stationer(?:y|ies)|school supplies|clothes|clothing|outfits?|fashion|apparel)\b/i.exec(prompt);
  if (shopping && productName && !explicitCourse && !/\b(?:no|not|never|don't)\b/i.test(prompt)) {
    const term=productName[1]!.toLowerCase();
    const query=/^(?:clothes|clothing|outfits?|fashion|apparel)$/.test(term) ? "clothing"
      : /^(?:stationer|school supplies)/.test(term) ? "stationery"
      : term.startsWith("notebook") ? "laptop" : term==="jeans" ? term : term.replace(/s$/,"");
    const max = /(?:\b(?:under|below|within|up to|max(?:imum)?|budget(?: of)?|less than|not more than)\s*(?:is\s*)?|<=?\s*)(?:₦|ngn|n)?\s*([0-9][\d,]*(?:\.\d+)?)\s*(k|m|million|thousand)?\b/i.exec(prompt);
    const amount = max ? Number(max[1]!.replace(/,/g,"")) * (/^k|thousand/i.test(max[2]??"")?1000:/^m/i.test(max[2]??"")?1e6:1) : 0;
    const count = /\b([1-6])\s+(?:(?:cheap|affordable|best|different)\s+)?(?:laptops?|options?|items?|products?|vendors?)\b/i.exec(prompt);
    const vendor = /\bfrom\s+(?:vendor\s+)?([a-z][\w&' -]{1,50})/i.exec(prompt)?.[1]?.split(/\s+(?:under|at|on|for|below|and|within|with|please)\b/i)[0]?.trim();
    return {kind:"products", query,
      ...(/\b(?:cheap\w*|affordable|lowest|budget|inexpensive|low price)\b/i.test(prompt)?{cheapest:true}:{}),
      ...(amount>0 && amount<=1e9 ? {maxNaira:amount,cheapest:true}:{}),
      ...(count ? {limit:Number(count[1])}:{}),
      ...(vendor && !/^(a |the |different|any|multiple|local|other|several|my |campus|marketplace|kampusone|vendors?|shops?|stores?)/i.test(vendor) ? {vendor}:{}),
    };
  }
  if (/\b(?:tutorials?|materials?|courses?|lectures?|videos?)\b/i.test(prompt) && !/\b(?:address|password|private|matric)\b/i.test(prompt)) {
    const department=/\b(computer engineering|electrical engineering|mechanical engineering|civil engineering|computer science|chemical engineering|business administration|microbiology)\b/i.exec(prompt);
    if (department && !/\b[a-z]{2,4}[ -]?\d{3}\b/i.test(prompt)) return {kind:"lessons",query:department[1]!.toLowerCase()};
  }
  if (shopping && /\b(?:stationer(?:y|ies)|school supplies)\b/i.test(prompt)) return { kind: "products", query: "stationery" };
  if (/\b(?:shop for|buy|purchase|find me|show me|looking for|need|want)\b/i.test(prompt)
      && /\b(?:clothes|clothing|outfits?|fashion|apparel)\b/i.test(prompt)
      && !/\b(?:don't|not|no|never)\b/i.test(prompt)) return {kind:"products",query:"clothing"};
  const product = prompt.match(/\b(?:buy|purchase|shop for|find in the marketplace) +(?:(?:a|an|some|me|new) +)*([a-z][a-z0-9 -]{1,50})/i);
  if (product) {
    const query = product[1]!.split(/ +(?:on|at|in|from|for|under|within|please|and|or|below)\b/i)[0]!.trim();
    if (query.length >= 2 && !/^(it|that|this|them|something|stuff|things)$/i.test(query)) return { kind: "products", query };
  }
  if (!/\b(?:struggl\w*|stuck|study(?:ing)?|learning|understand|tutors?|lessons?|tutorials?|materials?|teach me|help me with|resources?)\b/i.test(prompt)) return;
  const course = prompt.match(/\b([a-z]{2,4})[ -]?(\d{3})\b/i);
  if (course) return { kind: "lessons", query: (course[1]! + course[2]!).toUpperCase() };
  // Do not turn private struggles or unrelated help requests into external search queries.
  if (!/\b(?:stud(?:y|ying)|learning|tutors?|lessons?|tutorials?|materials?|teach me|resources?|engineering|math\w*|biology|chemistry|physics|calculus|algebra|statistics|finance|science|economics|literature|history|programming|circuits?)\b/i.test(prompt)) return;
  if (/\b(?:my|their|our|his|her|personal|private|phone|account|address|password|record|matric|health|diagnos\w*|anxiety|depression)\b/i.test(prompt)) return;
  const topic = prompt.match(/\b(?:struggl\w* with|stuck on|help me with|study(?:ing)?|learning|understand(?:ing)?|teach me|(?:tutors?|lessons?|tutorials?|materials?|resources?) (?:in|on|for|about)) +([a-z][a-z -]{1,70})/i);
  if (!topic) return;
  const query = topic[1]!.replace(/^(?:studying|learning|understanding) /i, "").split(/ +(?:what|how|can|please|and|from|on youtube)\b/i)[0]!.trim();
  if (query.length >= 3 && query.split(" ").length <= 6 && !/^(?:this|that|it|me|more|my|the|your|these|those)\b/i.test(query)) return { kind: "lessons", query };
}
