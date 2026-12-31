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
      "Two audio overviews every three days",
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
      "Try Standard study tools with lower limits",
      "Turn notes into flashcards and audio lessons",
    ],
  },
  {
    id: "standard",
    name: "Standard",
    price: 500,
    discount: 10,
    features: [
      "Everything in Free",
      "More document imports and study sessions",
      "Audio lessons and flashcards from notes",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    price: 12000,
    discount: 15,
    features: [
      "Everything in Standard",
      "Longer conversations and larger sources",
      "In-depth practice quizzes and explanations",
      "Two-voice podcast overviews",
    ],
  },
  {
    id: "premium",
    name: "Premium",
    price: 19000,
    discount: 33,
    features: [
      "Everything in Pro",
      "Higher audio and video limits",
      "Extended research across notebooks",
      "Priority help from the support team",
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
  paidTier?: "standard" | "pro" | null;
  currentPeriodEnd?: string | null;
};

// Existing device notebook limits from the 0.3.65 candidate; subscription remains server-authoritative.
export const notebookLimits: Readonly<Record<PlanId,number>> = { free:100,squad:180,standard:250,pro:500,premium:Infinity };

// Standard is also the model used by free accounts. Only a paid period
// or complimentary access identifies an upgraded account.
export function currentPlan(access: SubscriptionAccess, now: number) {
  if (access.complimentary) return "pro";
  if (access.currentPeriodEnd && Date.parse(access.currentPeriodEnd) <= now) return "free";
  if (access.paidTier !== undefined) return access.paidTier ?? "free";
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
      catalogue.amountKobo<=0 || catalogue.amountKobo>listed) return;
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
