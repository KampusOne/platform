export { campusAlarm, localClock, studentZone } from "../../../packages/contracts/src/reminder";

export type CampusSearch = { kind: "products" | "lessons"; query: string };
export function campusSearch(prompt: string): CampusSearch | undefined {
  if (prompt.length > 420 || /@|https?:|\d{7}|\b(?:don't|do not|no) (?:show|find|search|suggest|recommend)\b/i.test(prompt)) return;
  const shopping = /\b(?:buy|purchase|marketplace|shop|store|suggest|recommend|need|want)\b/i.test(prompt);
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
