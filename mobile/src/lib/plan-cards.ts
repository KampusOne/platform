export const plans = [
  {
    id: "free",
    name: "Free",
    price: 0,
    discount: 0,
    features: [
      "Timetables, alarms and exam countdown",
      "Campus map, feed and communities",
      "Materials, marketplace and Padi",
      "Kira chat, notes and practice quizzes",
      "Private notebooks with selectable sources",
      "Worked examples and revision flashcards",
      "Search and reopen your Kira conversations",
    ],
  },
  {
    id: "squad",
    name: "Squad",
    price: 2000,
    discount: 0,
    features: [
      "Four students, each with a separate account",
      "Everything in Free",
      "Individual study notebooks",
      "Personal timetables and reminders",
      "Practice questions and study notes",
      "Separate conversation histories",
    ],
  },
  {
    id: "standard",
    name: "Standard",
    price: 500,
    discount: 10,
    features: [
      "Everything in Free",
      "Document questions with selected sources",
      "Summaries, worked explanations and study notes",
      "Practice quizzes with answers to check your work",
      "Revision flashcards created from your notes",
      "Separate conversations in each notebook",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    price: 12000,
    discount: 15,
    features: [
      "Everything in Standard",
      "More recent exchanges included in a follow-up",
      "Longer worked solutions for complex problems",
      "More space for detailed notes and explanations",
      "Study allowance refreshed each month",
    ],
  },
  {
    id: "premium",
    name: "Premium",
    price: 19000,
    discount: 33,
    features: [
      "Everything in Pro",
      "Source-based study sessions",
      "Worked examples, practice quizzes and revision sets",
    ],
  },
] as const;
export type PlanCard = { id: (typeof plans)[number]["id"]; name: string; price: number; discount: number; features: readonly string[] };
/** Names and benefits are edited in the staff dashboard. The ones above show until they arrive. */
export function planCards(server?: unknown): PlanCard[] {
  const saved = server && typeof server === "object" ? (server as Record<string, unknown>) : {};
  return plans.map((plan) => {
    const own = saved[plan.id] as { name?: unknown; benefits?: unknown } | null | undefined;
    const benefits = Array.isArray(own?.benefits) ? own.benefits.filter((line): line is string => typeof line === "string" && line.trim().length > 0).slice(0, 10) : [];
    const [products,lessons,stories,funds,events] = plan.id==="pro" ? [50,24,80,20,12] : plan.id==="standard" ? [25,12,40,10,6] : [10,6,20,5,3];
    const creator = plan.id==="squad"||plan.id==="premium" ? [] : [
      `${products} products and ${lessons} teaching posts per week after verification`,
      `${stories} stories per day, ${funds} active contributions and ${events} active events`,
    ];
    return { ...plan, name: typeof own?.name === "string" && own.name.trim() ? own.name.trim() : plan.name, features: [...new Set([...(benefits.length ? benefits : plan.features),...creator])] };
  });
}
export function planTotal(p: { price: number; discount: number }, annual: boolean) {
  return annual ? Math.round((p.price * 12 * (100 - p.discount)) / 100) : p.price;
}
export type PlanId = (typeof plans)[number]["id"];
export type SubscriptionAccess = {
  complimentary?: boolean;
  currentTier?: "standard" | "pro";
  paidTier?: Exclude<PlanId,"free"> | null;
  currentPeriodEnd?: string | null;
};

export const notebookLimits: Readonly<Record<PlanId,number>> = {
  free: 100, squad: 180, standard: 250, pro: 500, premium: Infinity,
};

// A label shared between the drawer and subscription screen. Never carry
// identity, prices, checkout state or benefits into a different account.
let lastLabel: {owner:string; campus:string|null; until:number; id:PlanId} | undefined;
export function rememberPlan(owner:string,campus:string|null,access:SubscriptionAccess,now=Date.now()) {
  const id = currentPlan(access,now);
  const end=access.currentPeriodEnd ? Date.parse(access.currentPeriodEnd) : Infinity;
  lastLabel={owner,campus,id,until:Math.min(now+20000,end)};
}
export function recentPlan(owner:string,campus:string|null,now=Date.now()):PlanId|undefined {
  return lastLabel?.owner===owner && lastLabel.campus===campus && lastLabel.until>now
    ? lastLabel.id : undefined;
}

// Standard is also the model used by free accounts. Only a paid period
// or complimentary access identifies an upgraded account.
export function currentPlan(access: SubscriptionAccess, now: number) {
  if (access.complimentary) return "pro";
  if (access.currentPeriodEnd && !(Date.parse(access.currentPeriodEnd) > now)) return "free";
  if (access.paidTier !== undefined) return plans.find(p=>p.id===access.paidTier)?.id ?? "free";
  if (access.currentTier === "pro") return "pro";
  if (access.currentPeriodEnd && Date.parse(access.currentPeriodEnd) > now) return "standard";
  return "free";
}

export function checkoutTier(
  id: PlanId,
  annual: boolean,
  live: boolean,
  pending: boolean,
  catalogue:
    | {
        tier?: "standard" | "pro";
        active: boolean;
        available: boolean;
        checkoutEnabled: boolean;
        amountKobo: number;
        listedAmountKobo: number;
        yearlyAmountKobo?: number | null;
      }
    | null
    | undefined,
) {
  if (pending || !live || (id !== "standard" && id !== "pro")) return;
  if (!catalogue?.active || !catalogue.available || !catalogue.checkoutEnabled) return;
  const plan = plans.find((p) => p.id === id)!;
  const listed = catalogue.listedAmountKobo;
  if (id==="standard" && listed!==plan.price*100) return;
  if (catalogue.tier ? catalogue.tier !== id : listed !== plan.price*100) return;
  if (!Number.isSafeInteger(listed) || !Number.isSafeInteger(catalogue.amountKobo) ||
      catalogue.amountKobo<10_000 || catalogue.amountKobo>100_000_000 || catalogue.amountKobo>listed) return;
  // Untyped legacy catalogues may only confirm the published price.
  if (!catalogue.tier && catalogue.amountKobo!==listed) return;
  if (annual && (catalogue.amountKobo!==listed || catalogue.yearlyAmountKobo!==listed*12*(100-plan.discount)/100)) return;
  return id;
}

export function monthlyCheckoutTier(...args: Parameters<typeof checkoutTier>) {
  return args[1] ? undefined : checkoutTier(...args);
}

export function currentAndHigherPlans(current: PlanId | null, server?: unknown) {
  return planCards(server).slice(current ? Math.max(0, plans.findIndex(plan=>plan.id===current)) : 0);
}

type KiraBenefits = {
  historyTurns:number;historyDays:number;maxFileBytes:number;voiceMaxSeconds:number;
  studyLimit:number|null;askMessagesPerWindow:number|null;
};
// Prices, allowances and availability belong to the authenticated catalogue.
// Never infer a paid benefit from the label on a mode switch.
export function planDetails(id:PlanId, data?:{
  proBenefits?:KiraBenefits;standardBenefits?:KiraBenefits;
  voiceEnabled?:boolean;lessonJobs?:boolean;capabilities?:{documents?:boolean};
}) {
  const details:string[]=[];
  const limits=id==="pro"?data?.proBenefits:id==="standard"?data?.standardBenefits:undefined;
  if(!limits)return details;
  const valid=(n:unknown):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&n>0;
  if(valid(limits.askMessagesPerWindow))details.push(limits.askMessagesPerWindow+" chat messages every 15 minutes");
  if(valid(limits.studyLimit))details.push(limits.studyLimit+(id==="pro"?" study generations per month":" trial study generations"));
  if(valid(limits.historyTurns))details.push("Up to "+limits.historyTurns+" recent exchanges as context");
  if(valid(limits.historyDays))details.push("Searchable chat history for "+limits.historyDays+" days");
  if(data?.capabilities?.documents&&valid(limits.maxFileBytes))details.push("Documents up to "+Number((limits.maxFileBytes/1048576).toFixed(1))+" MiB");
  if(data?.voiceEnabled&&valid(limits.voiceMaxSeconds))details.push("Voice input up to "+limits.voiceMaxSeconds+" seconds");
  if(data?.lessonJobs)details.push("Generate a spoken lesson from your selected sources");
  return details;
}
