import { SkeletonBlock } from "@/src/components/skeleton";
import { KiraMark } from "@/src/components/kira-mark";
import { useReducedMotionPreference } from "@/src/components/visual-system";
import { planCards, plans, notebookLimits, recentPlan, rememberPlan, planDetails, planTotal, currentPlan, currentAndHigherPlans, checkoutTier, type PlanId } from "@/src/lib/plan-cards";
import { Tabs, Action, Hint, row } from "@/src/components/campus-ui";
import { LinearGradient } from "expo-linear-gradient";
import { openHostedPayment } from "@/src/lib/hosted-payment";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, AppState, Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { randomUUID } from "expo-crypto";
import { router, useFocusEffect } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { readCache, writeCache } from "@/src/lib/device-cache";

import { ToolButton, ToolField, ToolPage } from "@/src/components/toolkit";
import { useAuth } from "@/src/auth/auth-context";
import { useAppearance } from "@/src/lib/appearance";
import { api, ApiError } from "@/src/lib/api";
import { isPlayDistribution } from "@/src/lib/digital-billing-policy";
import { cacheScopeForUser } from "@/src/lib/request-policy";
import { readKiraCheckoutQuote, type KiraPricingQuote } from "@/src/lib/kira-checkout-quote";
import { RetryIconButton } from "@/src/components/retry-icon-button";

type Tier = "standard" | "pro";
type Checkout = {
  term_months?: 1 | 12;
  tier?: Tier;
  pricing_quote_id?: string | null;
  quote_id?: string | null;
  reference: string;
  status: string;
  expires_at: string;
  amount_kobo: number;
  listed_amount_kobo: number;
  discount_amount_kobo?: number;
  offer_discount_percent: number;
  coupon_discount_percent?: number;
  request_id: string;
  discount_code: string | null;
};

type CatalogPlan = {
  yearlyAmountKobo?: number | null;
  tier: Tier;
  planId: string | null;
  version: string | null;
  amountKobo: number;
  listedAmountKobo: number;
  discountPercent: number;
  discountAmountKobo: number;
  active: boolean;
  available: boolean;
  checkoutEnabled: boolean;
  offer: { active: boolean; startsAt: string | null; endsAt: string | null; percent: number };
};

type PricingQuote = KiraPricingQuote;

type Plan = {
  cadence?: "monthly" | "yearly";
  canManage?: boolean;
  cancelAtExpiry?: boolean;
  amountKobo: number;
  listedAmountKobo: number;
  discountPercent: number;
  available: boolean;
  checkoutEnabled: boolean;
  complimentary?: boolean;
  currentTier?: Tier;
  paidTier?: Tier | null;
  selectedTier?: Tier;
  catalog?: Partial<Record<Tier, CatalogPlan | null>>;
  currentPeriodEnd: string | null;
  checkout: Checkout | null;
};

type Benefits = {
  historyTurns: number;
  historyDays: number;
  maxFileBytes: number;
  voiceMaxSeconds: number;
  studyLimit: number | null;
  askMessagesPerWindow: number | null;
};

type TokenUsage={weeklyLimit:number;weeklyRemaining:number;dailyLimit:number;dailyRemaining:number;lifetimeUsed?:number;trackingStarted?:string};
function TokenMeter({data,plan}:{data:TokenUsage;plan:string}){
  const {theme}=useAppearance();
  const percent=Math.min(100,Math.max(0,Math.round(100*(1-data.weeklyRemaining/Math.max(1,data.weeklyLimit)))));
  const small={fontFamily:theme.font.body,color:"#FFE3D6",fontSize:13};
  return <View style={{padding:20,borderRadius:24,gap:12,backgroundColor:"#6B2D1D"}}>
    <View style={{flexDirection:"row",justifyContent:"space-between",alignItems:"center"}}>
      <Text style={{...small,fontFamily:theme.font.bold}}>{plan} · This week</Text>
      <Text style={small}>{percent}% used</Text>
    </View>
    <Text style={{color:"white",fontSize:27,fontFamily:theme.font.displayStrong}}>{data.weeklyRemaining.toLocaleString()} <Text style={{...small,fontSize:15}}>of {data.weeklyLimit.toLocaleString()} tokens left</Text></Text>
    <View accessibilityRole="progressbar" accessibilityValue={{min:0,max:100,now:percent}} style={{height:7,backgroundColor:"#FFFFFF33",borderRadius:9}}>
      <View style={{width:(percent+"%") as `${number}%`,backgroundColor:"#FFBA82",height:7,borderRadius:9}}/>
    </View>
    <Text style={small}>Daily chat  ·  {data.dailyRemaining.toLocaleString()} of {data.dailyLimit.toLocaleString()} tokens left</Text>
    {data.lifetimeUsed!=null&&<Text style={small}>Lifetime usage  ·  {data.lifetimeUsed.toLocaleString()} tokens{data.trackingStarted?" since "+new Date(data.trackingStarted).toLocaleDateString("en-NG"):""}</Text>}
    <Text style={small}>Weekly tokens renew on Monday at midnight in Lagos.</Text>
  </View>
}
type StatusResponse = {
  credits?:TokenUsage;
  planBenefits?:Partial<Record<PlanId,{lines:string[]}>>;
  weeklyTokens?:Record<PlanId,number>;
  voiceEnabled?:boolean;
  lessonJobs?:boolean;
  tier: Tier;
  imports?: { limit: number; used: number; remaining: number };
  subscription: Plan;
  benefits: Benefits;
  proBenefits: Benefits;
  standardBenefits?: Benefits;
  plans?: unknown;
  capabilities?: {
    text?: boolean;
    images?: boolean;
    documents?: boolean;
  };
};

type CachedKiraView = {
  savedAt: number;
  tier: Tier;
  subscription: Plan;
  benefits: Benefits;
  proBenefits: Benefits;
  standardBenefits?: Benefits;
  plans?: unknown;
  capabilities?: StatusResponse["capabilities"];
  imports?: StatusResponse["imports"];
};

const KIRA_CACHE_PREFIX = "kampusone.kira-plans.v1.";
const planSeed = (): Plan => ({
  amountKobo: 1200000,
  listedAmountKobo: 1200000,
  discountPercent: 0,
  available: true,
  checkoutEnabled: false,
  complimentary: false,
  currentTier: "standard",
  selectedTier: "standard",
  currentPeriodEnd: null,
  checkout: null,
  catalog: {
    standard: {
      tier: "standard",
      planId: null,
      version: null,
      amountKobo: 0,
      listedAmountKobo: 0,
      discountPercent: 0,
      discountAmountKobo: 0,
      active: true,
      available: true,
      checkoutEnabled: false,
      offer: { active: false, startsAt: null, endsAt: null, percent: 0 },
    },
    pro: {
      tier: "pro",
      planId: null,
      version: null,
      amountKobo: 1200000,
      listedAmountKobo: 1200000,
      discountPercent: 0,
      discountAmountKobo: 0,
      active: true,
      available: true,
      checkoutEnabled: false,
      offer: { active: false, startsAt: null, endsAt: null, percent: 0 },
    },
  },
});

function cacheableSubscription(subscription: Plan): Plan {
  return {
    ...subscription,
    checkout: null,
    checkoutEnabled: false,
    catalog: Object.fromEntries(
      Object.entries(subscription.catalog ?? {}).map(([tier, plan]) => [
        tier,
        plan ? { ...plan, checkoutEnabled: false } : plan,
      ]),
    ),
  };
}

function validCachedPlan(value: unknown): value is CachedKiraView {
  if (!value || typeof value !== "object") return false;
  const cached = value as Partial<CachedKiraView>;
  const standard = cached.subscription?.catalog?.standard;
  const pro = cached.subscription?.catalog?.pro;
  return (
    Number.isFinite(cached.savedAt) &&
    (cached.tier === "standard" || cached.tier === "pro") &&
    Boolean(standard && Number.isSafeInteger(standard.amountKobo)) &&
    Boolean(!pro || Number.isSafeInteger(pro.amountKobo)) &&
    Boolean(cached.benefits && cached.proBenefits)
  );
}

async function readKiraCache(userId: string) {
  try {
    // Scrub the old unencrypted subscription snapshot; private views stay in RAM.
    void AsyncStorage.removeItem(KIRA_CACHE_PREFIX + userId).catch(() => undefined);
    const parsed = await readCache<CachedKiraView>("kira-plans." + userId);
    return validCachedPlan(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function writeKiraCache(userId: string, result: StatusResponse) {
  const cached: CachedKiraView = {
    savedAt: Date.now(),
    tier: result.tier,
    subscription: cacheableSubscription(result.subscription),
    benefits: result.benefits,
    proBenefits: result.proBenefits,
    ...(result.standardBenefits ? { standardBenefits: result.standardBenefits } : {}),
    ...(result.capabilities ? { capabilities: result.capabilities } : {}),
    ...(result.imports ? { imports: result.imports } : {}),
    ...(result.plans ? { plans: result.plans } : {}),
  };
  try {
    await writeCache("kira-plans." + userId, cached, 60_000);
  } catch {
    // Pricing remains available from the live response even if device cache is full.
  }
}

const money = (value: number | undefined) =>
  value === undefined
    ? "Pricing unavailable"
    : new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN",
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(value / 100);

export default function KiraSubscription() {
  const { user } = useAuth();
  return isPlayDistribution(Platform.OS, process.env.EXPO_PUBLIC_ANDROID_DISTRIBUTION) ? (
    <PlayPlanAccess key={user ? cacheScopeForUser(user) : "anonymous"} />
  ) : (
    <AccountSubscription key={user ? cacheScopeForUser(user) : "anonymous"} />
  );
}

function ManagePlan({plan,plans,live,reload}:{plan:Plan;plans?:unknown;live:boolean;reload:()=>Promise<void>}) {
  const {theme}=useAppearance();
  const [expanded,setExpanded]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const paidUntil=plan.currentPeriodEnd && Date.parse(plan.currentPeriodEnd)>Date.now() ?
    new Date(plan.currentPeriodEnd).toLocaleDateString("en-NG",{day:"numeric",month:"long",year:"numeric"}) : null;
  const change=async()=>{
    if(!live || busy || !plan.canManage || !paidUntil || plan.checkout) return;
    setBusy(true);setError("");
    try{
      await api("/v1/ai/subscription-expiry",{method:"PUT",body:JSON.stringify({
        currentPeriodEnd:plan.currentPeriodEnd,cancelAtExpiry:!plan.cancelAtExpiry,
      })});
      await reload();
    } catch(e){setError(e instanceof Error?e.message:"Refresh your plan and try again.");}
    finally{setBusy(false);}
  };
  const copy={fontFamily:theme.font.body,color:theme.textMuted,fontSize:13,lineHeight:20};
  const current=planCards(plans).find(item=>item.id===currentPlan(plan,Date.now()));
  return <View style={{paddingHorizontal:15,borderWidth:1,borderColor:theme.border,borderRadius:17,backgroundColor:theme.surface}}>
    <Pressable accessibilityRole="button" accessibilityLabel="Manage subscription" accessibilityState={{expanded}}
      onPress={()=>setExpanded(!expanded)} style={{...row,minHeight:56}}>
      <Ionicons name="options-outline" color={theme.brandPressed} size={19}/>
      <Text style={{fontFamily:theme.font.semibold,color:theme.text,flex:1}}>Manage subscription</Text>
      <Ionicons name={expanded?"chevron-up":"chevron-down"} color={theme.textMuted} size={17}/>
    </Pressable>
    {expanded && <View style={{paddingBottom:15,gap:10}}>
      <Text style={{fontFamily:theme.font.displayStrong,color:theme.text,fontSize:17}}>{current?.name} plan</Text>
      <Text style={copy}>{paidUntil ? (plan.cancelAtExpiry ? "Cancelled. Your access ends on " : "Your prepaid access ends on ") + paidUntil + ". There is no automatic renewal." :
        plan.complimentary ? "You have complimentary access. There are no recurring payments." : "The Free plan has no recurring payments or expiry date."}</Text>
      {paidUntil && !plan.cancelAtExpiry && <Text style={copy}>You can buy another period in the last seven days. Cancelling keeps your access and switches off early renewal.</Text>}
      {paidUntil && plan.canManage && !plan.checkout && <ToolButton secondary disabled={!live||busy}
        label={busy?"Saving…":plan.cancelAtExpiry?"Allow early renewal":"Cancel at expiry"} onPress={()=>void change()}/>}
      {!!plan.checkout && <Text style={copy}>Check your pending payment before changing your subscription.</Text>}
      {!!error && <Text accessibilityRole="alert" style={{...copy,color:theme.error}}>{error}</Text>}
    </View>}
  </View>;
}

function PlayPlanAccess() {
  const { theme } = useAppearance();
  const [status, setStatus] = useState<StatusResponse | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const alive = useRef(true),
    request = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current++;
    };
  }, []);
  const load = useCallback(async () => {
    const turn = ++request.current;
    setLoading(true);
    setError("");
    try {
      const result = await api<StatusResponse>("/v1/ai/status", { cache: "no-store" });
      if (alive.current && turn === request.current) setStatus(result);
    } catch (caught) {
      if (alive.current && turn === request.current)
        setError(caught instanceof Error ? caught.message : "Your plan could not load. Try again.");
    } finally {
      if (alive.current && turn === request.current) setLoading(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  const plan = status
    ? planCards(status.plans).find(
        (item) => item.id === currentPlan({ ...status.subscription, currentTier: status.tier }, Date.now()),
      )
    : null;
  return (
    <ToolPage title="Kira access" refreshing={loading} onRefresh={() => void load()}>
      <View style={{ padding: 20, gap: 12 }}>
        <Text style={{ fontFamily: theme.font.semibold, fontSize: 22, color: theme.text }}>
          {plan ? plan.name + " plan" : loading ? "Loading your access…" : "Your access could not load"}
        </Text>
        <Text style={{ fontFamily: theme.font.body, fontSize: 14, lineHeight: 22, color: theme.textMuted }}>
          Your existing KampusOne access works here. Plan purchases are unavailable in this version.
        </Text>
        {status?.subscription.currentPeriodEnd ? (
          <Text style={{ color: theme.textMuted }}>
            Current access ends {new Date(status.subscription.currentPeriodEnd).toLocaleDateString("en-NG")}.
          </Text>
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" style={{ color: theme.error }}>
            {error}
          </Text>
        ) : null}
        {status?.credits&&<TokenMeter data={status.credits} plan={plan?.name??"Kira"}/>}
        {status && <ManagePlan plan={status.subscription} plans={status.plans} live={!loading && !error} reload={load}/>}
        <ToolButton label="Open Kira" onPress={() => router.push("/ai")} />
        {error ? (
          <RetryIconButton label="Refresh Kira plan" busy={loading} onPress={() => void load()} />
        ) : null}
      </View>
    </ToolPage>
  );
}

function AccountSubscription() {
  const { user, profile } = useAuth();
  const { theme } = useAppearance();
  const [annual, billYearly] = useState(false);
  const [chosen, choose] = useState<PlanId>();
  const reduced=useReducedMotionPreference();
  const reveal=useRef(new Animated.Value(1)).current;
  const animateChange=()=>{
    if(reduced)return;
    reveal.stopAnimation();
    reveal.setValue(0);
    Animated.timing(reveal,{toValue:1,duration:230,useNativeDriver:true}).start();
  };
  const [termMonths,setTermMonths]=useState<1|12>(1);
  const { width, fontScale, height } = useWindowDimensions();
  const compact = height < 660;
  const [details,setDetails]=useState<StatusResponse>();
  const [plan, setPlan] = useState<Plan>(() => planSeed());
  const [saved, setSaved] = useState<unknown>();
  const [planSource, setPlanSource] = useState<"seed" | "cache" | "server">("seed");

  const [selectedTier, setSelectedTier] = useState<Tier>("pro");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [checkoutScreen, setCheckoutScreen] = useState(false);
  const [coupon, setCoupon] = useState("");
  const [quote, setQuote] = useState<PricingQuote | null>(null);
  const [now, setNow] = useState(Date.now());
  const key = useRef(randomUUID());
  const alive = useRef(true);
  const opening = useRef(false);
  const request = useRef(0);
  const lock = useRef(false);
  const planSourceRef = useRef<"seed" | "cache" | "server">("seed");

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current += 1;
    };
  }, []);

  useEffect(() => {
    const current = Date.now();
    const deadlines = Object.values(plan.catalog ?? {}).flatMap((catalogPlan) =>
      catalogPlan?.offer.endsAt ? [Date.parse(catalogPlan.offer.endsAt)] : [],
    );
    if (checkoutScreen && quote) deadlines.push(Date.parse(quote.expiresAt));
    if (plan.currentPeriodEnd) deadlines.push(Date.parse(plan.currentPeriodEnd));
    if (plan.checkout) deadlines.push(Date.parse(plan.checkout.expires_at));
    const future = deadlines.filter((deadline) => Number.isFinite(deadline) && deadline > current);
    if (!future.length) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(Math.min(...future) - current + 25, 2_147_483_647),
    );
    return () => clearTimeout(timer);
  }, [plan, quote, checkoutScreen, now]);

  const applySubscription = useCallback(
    (subscription: Plan, tier?: Tier, source: "cache" | "server" = "server") => {
      if (!alive.current) return;
      if(source==="server" && user)rememberPlan(user.id,user.universityId,subscription);
      setPlan({ ...subscription, currentTier: subscription.currentTier ?? tier ?? "standard" });
      planSourceRef.current = source;
      setPlanSource(source);
      setNow(Date.now());

      if (subscription.checkout) {
        key.current = subscription.checkout.request_id;
        setCoupon(subscription.checkout.discount_code ?? "");
        setTermMonths(subscription.checkout.term_months===12 ? 12 : 1);
        setQuote(null);
        setSelectedTier(subscription.checkout.tier ?? "pro");
        setCheckoutScreen(true);
      }
    },
    [user?.id,user?.universityId],
  );

  const load = useCallback(
    async (showRefresh = false) => {
      const turn = ++request.current;
      setLoading(true);
      if (showRefresh) setRefreshing(true);
      setError("");

      if (user?.id) {
        void readKiraCache(user.id).then((cached) => {
          if (!cached || !alive.current || turn !== request.current || planSourceRef.current === "server")
            return;
          if (cached.plans) setSaved(cached.plans);
          const label = currentPlan(cached.subscription,Date.now());
          const hint=recentPlan(user.id,user.universityId);
          if(label!=="free" && (!hint || hint===label)) applySubscription(cached.subscription, cached.tier, "cache");
        });
      }

      let fullPlanApplied = false;
      const fastPlan = api<{ subscription: Plan }>("/v1/ai/subscription", {
        cache: "reload",
        timeoutMs: 8000,
      })
        .then((result) => {
          if (!alive.current || turn !== request.current) return true;
          if (!fullPlanApplied)
            applySubscription(result.subscription, result.subscription.currentTier, "server");
          setLoading(false);
          setRefreshing(false);
          return true;
        })
        .catch(() => false);

      const fullStatus = (async () => {
        const result = await api<StatusResponse>("/v1/ai/status", { cache: "reload", timeoutMs: 8000 });
        if (!alive.current || turn !== request.current) return true;
        fullPlanApplied = true;
        setDetails(result);
        if (result.plans) setSaved(result.plans);
        applySubscription(result.subscription, result.tier, "server");
        if (user?.id) void writeKiraCache(user.id, result);
        return true;
      })().catch(() => false);

      const [fastOk, statusOk] = await Promise.all([fastPlan, fullStatus]);
      if (alive.current && turn === request.current) {
        if (!fastOk && !statusOk) {
          if (planSourceRef.current === "server") {
            planSourceRef.current = "cache";
            setPlanSource("cache");
          }
          setError("We couldn't refresh Kira pricing. Check your connection and retry before checkout.");
        }
        setLoading(false);
        setRefreshing(false);
      }
    },
    [applySubscription, user?.id],
  );

  useFocusEffect(
    useCallback(() => {
      void load(false);
    }, [load]),
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && opening.current) {
        opening.current = false;
        void load(false);
      }
    });
    return () => sub.remove();
  }, [load]);

  const selected = plan.catalog?.[selectedTier];
  const selectedName = selectedTier === "standard" ? "Standard" : "Pro";
  const checkout = plan.checkout;
  const offerLive = Boolean(
    selected?.active &&
    selected.available &&
    selected.offer.active &&
    selected.discountPercent > 0 &&
    selected.discountAmountKobo > 0 &&
    (!selected.offer.startsAt || Date.parse(selected.offer.startsAt) <= now) &&
    (!selected.offer.endsAt || Date.parse(selected.offer.endsAt) > now),
  );
  const listPrice = checkout?.listed_amount_kobo ?? quote?.listedAmountKobo ?? selected?.listedAmountKobo;
  const offerPercent =
    checkout?.offer_discount_percent ??
    quote?.offerDiscountPercent ??
    (offerLive ? (selected?.discountPercent ?? 0) : 0);
  const amount = checkout?.amount_kobo ?? quote?.amountKobo ?? selected?.amountKobo;
  const discountAmount =
    checkout?.discount_amount_kobo ?? quote?.discountAmountKobo ?? selected?.discountAmountKobo ?? 0;
  const couponPercent = checkout?.coupon_discount_percent ?? quote?.couponDiscountPercent ?? 0;
  const quoteValid = Boolean(quote && (quote.termMonths??1) === termMonths && quote.tier === selectedTier && Date.parse(quote.expiresAt) > now);
  // A saved reference can always be checked. New checkouts require an eligible,
  // fresh price for this tier and term. Never reuse an expired or mismatched quote.
  const purchaseAllowed = !!checkoutTier(selectedTier, termMonths===12, planSource==="server", false, selected);
  const checkoutEnabled = checkout
    ? planSource==="server" && !!selected?.active && !!selected.available && selected.checkoutEnabled &&
      ["CREATED","INITIALIZED"].includes(checkout.status) && Date.parse(checkout.expires_at)>now
    : purchaseAllowed;
  const payable = checkoutEnabled && Number.isSafeInteger(amount) && Number(amount)>=10_000 &&
    Number(amount)<=100_000_000 && (!!checkout || quoteValid);

  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        setQuote(null);
        setNotice("Review the refreshed total before paying.");
        await load();
      }
      if (alive.current)
        setError(caught instanceof Error ? caught.message : "This could not finish. Your checkout is kept.");
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }

  async function applyCoupon() {
    await run(async () => {
      key.current = randomUUID();
      const result = await fetchQuote(coupon);
      if (result && alive.current)
        setNotice(
          result.couponDiscountPercent > 0
            ? `${result.couponDiscountPercent}% discount applied. Review your server total.`
            : "Your total is ready to review.",
        );
    });
  }

  async function fetchQuote(discountCode = "", tier: Tier = selectedTier, months:1|12=termMonths) {
    const result = await api<{ quote: PricingQuote }>("/v1/ai/subscription-quote", {
      method: "POST",
      timeoutMs: 20000,
      body: JSON.stringify({ tier, termMonths:months, discountCode: discountCode.trim(), requestId: key.current }),
    });
    const next = readKiraCheckoutQuote(result?.quote, tier, months);
    if (!alive.current) return null;
    const entry = plan.catalog?.[tier];
    const shown = months===12 ? entry?.yearlyAmountKobo : entry?.amountKobo;
    const listed = months===12 ? shown : entry?.listedAmountKobo;
    if (!shown || next.listedAmountKobo !== listed || next.amountKobo < 10_000 || next.amountKobo > shown ||
        (next.amountKobo !== shown && (!discountCode.trim() || !next.couponDiscountPercent || months===12)))
      throw Error("The available price has changed. Please refresh the plans.");
    setQuote(next);
    setNow(Date.now());
    return next;
  }

  async function enterCheckout(tier: Tier = selectedTier) {
    if (!checkoutTier(tier, annual, planSource === "server", !!checkout, plan.catalog?.[tier]) || busy)
      return;
    await run(async () => {
      if (!checkout) {
        key.current = randomUUID();
        const months = annual ? 12 : 1;
        setTermMonths(months);
        await fetchQuote("", tier, months);
      }
      if (alive.current) {
        setNotice("");
        setCheckoutScreen(true);
      }
    });
  }

  async function refreshQuote() {
    await run(async () => {
      key.current = randomUUID();
      await fetchQuote(coupon);
      if (alive.current) setNotice("The server total has been refreshed. Review it before paying.");
    });
  }

  async function check() {
    if (!plan.checkout) return;
    await run(async () => {
      const reference = plan.checkout!.reference;
      const result = await api<{ payment: { status: string; provider_reference: string; resource_type: string } }>(
        "/v1/payments/status/" + encodeURIComponent(reference),
        { cache: "no-store", timeoutMs: 8000 },
      );
      if (!alive.current) return;
      if (result.payment?.provider_reference!==reference || result.payment.resource_type!=="KIRA_SUBSCRIPTION")
        throw Error("We couldn’t match this payment to your subscription. Check the saved reference.");
      const confirmed=result.payment.status==="SUCCEEDED";
      const ended=["CANCELLED","FAILED","EXPIRED"].includes(result.payment.status);
      setNotice(confirmed ? "Payment confirmed. Your receipt is saved."
        : ended ? "This checkout has ended. Check your receipt before making another payment."
        : result.payment.status === "REQUIRES_REVIEW" ? "This payment needs review. Please do not pay again."
        : "Payment is still awaiting confirmation.");
      await load();
      if (confirmed || ended) { setQuote(null);setCheckoutScreen(false);choose(undefined); }
    });
  }

  async function pay() {
    if (!payable || amount === undefined || (checkout && !(Date.parse(checkout.expires_at)>Date.now())) ||
        (!checkout && (!quote || !(Date.parse(quote.expiresAt)>Date.now())))) return;
    await run(async () => {
      const result = await api<{
        authorizationUrl: string;
        reference: string;
        amountKobo: number;
      }>("/v1/ai/subscription-checkout", {
        method: "POST",
        timeoutMs: 12000,
        body: JSON.stringify({
          requestId: key.current,
          consent: true,
          tier: selectedTier,
          termMonths,
          quoteId: checkout?.pricing_quote_id ?? checkout?.quote_id ?? quote?.quoteId,
          expectedAmountKobo: amount,
        }),
      });
      if (!alive.current) return;
      if (result.amountKobo !== amount || (checkout && result.reference!==checkout.reference))
        throw new Error("Your checkout total changed. Reopen checkout and try again.");
      opening.current = true;
      if (!user) throw new Error("Sign in before checkout.");
      await openHostedPayment(user.id, result);
    });
  }

  const heading = {
    color: theme.text,
    fontFamily: theme.font.display,
  };
  const text = {
    color: theme.text,
    fontFamily: theme.font.body,
    lineHeight: 22,
  };
  const muted = {
    ...text,
    color: theme.textMuted,
    fontSize: 12.5,
    lineHeight: 19,
  };

  if (checkoutScreen) {
    return (
      <ToolPage title="Kira checkout" refreshing={refreshing} onRefresh={() => void load(true)}>
        <View style={{ gap: 18, paddingVertical: 14 }}>
          {plan ? (
            <View
              accessibilityRole="text"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                padding: 14,
                backgroundColor: theme.surfaceMuted,
                borderRadius: 12,
              }}
            >
              <Ionicons name="checkmark-circle" size={18} color={theme.brand} />
              <Text style={{ color: theme.text, fontFamily: theme.font.semibold }}>
                Current plan · {planCards(saved).find((p) => p.id === currentPlan(plan, now))?.name}
              </Text>
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Kira plan benefits"
            disabled={busy}
            onPress={() => setCheckoutScreen(false)}
            style={{ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 5 }}
          >
            <Ionicons name="arrow-back" size={18} color={theme.deepBrand} />
            <Text style={{ ...text, color: theme.deepBrand, fontFamily: theme.font.semibold }}>Benefits</Text>
          </Pressable>

          <View
            style={{
              borderRadius: 26,
              backgroundColor: theme.surfaceSoft,
              borderWidth: 1,
              borderColor: theme.border,
              padding: 20,
              gap: 7,
            }}
          >
            <View
              style={{
                width: 46,
                height: 46,
                borderRadius: 23,
                backgroundColor: theme.surface,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 4,
              }}
            >
              <KiraMark size={22} color={theme.deepBrand} />
            </View>
            <Text style={{ ...heading, fontSize: 28, lineHeight: 34 }}>Kira {selectedName}</Text>
            <Text style={muted}>{termMonths===12?"One year":"One month"} of {selectedName} access. No automatic renewal.</Text>
          </View>

          <View
            style={{
              borderRadius: 22,
              borderWidth: 1,
              borderColor: theme.border,
              backgroundColor: theme.surface,
              padding: 18,
              gap: 13,
            }}
          >
            <Text style={{ ...text, fontFamily: theme.font.semibold, fontSize: 15 }}>Checkout details</Text>
            <View>
              <Text style={{ ...text, fontFamily: theme.font.semibold }}>
                {profile?.display_name ?? "Your KampusOne account"}
              </Text>
              <Text style={muted}>{user?.email}</Text>
            </View>
            <ToolButton
              secondary
              label="Edit account details"
              disabled={busy || !!plan.checkout}
              onPress={() => router.push("/account")}
            />

            {!plan.checkout && termMonths===1 && offerPercent === 0 ? (
              <>
                <ToolField
                  label="Discount code"
                  value={coupon}
                  autoCapitalize="characters"
                  maxLength={32}
                  editable={!busy}
                  onChangeText={(value) => {
                    setCoupon(value);
                    setQuote(null);
                    setNotice("");
                    key.current = randomUUID();
                  }}
                />
                <ToolButton
                  secondary
                  label="Apply code"
                  disabled={busy || coupon.trim().length < 3}
                  onPress={() => void applyCoupon()}
                />
              </>
            ) : null}

            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: theme.border,
                paddingTop: 13,
                gap: 9,
              }}
            >
              <View
                style={{ flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}
              >
                <Text style={muted}>Kira {selectedName} · {termMonths===12?"1 year":"1 month"}</Text>
                <Text style={text}>{money(listPrice)}</Text>
              </View>
              {discountAmount > 0 ? (
                <View
                  style={{ flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}
                >
                  <Text style={muted}>
                    {offerPercent
                      ? `${offerPercent}% offer`
                      : couponPercent
                        ? `${couponPercent}% discount`
                        : "Discount"}
                  </Text>
                  <Text style={{ ...text, color: theme.deepBrand }}>−{money(discountAmount)}</Text>
                </View>
              ) : null}
              <View
                style={{ flexDirection: "row", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}
              >
                <Text style={{ ...text, fontFamily: theme.font.semibold, fontSize: 15 }}>Total</Text>
                <Text style={{ ...text, fontFamily: theme.font.bold, fontSize: 18 }}>{money(amount)}</Text>
              </View>
              <Text style={muted}>Processing is included. A receipt goes to your account email after verification.</Text>
              {quote && !checkout ? (
                <Text style={muted}>
                  Total valid until{" "}
                  {new Date(quote.expiresAt).toLocaleTimeString("en-NG", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  .
                </Text>
              ) : null}
            </View>
          </View>

          {error ? (
            <Text accessibilityRole="alert" style={{ ...text, color: theme.error }}>
              {error}
            </Text>
          ) : null}
          {notice ? <Text style={{ ...text, color: theme.deepBrand }}>{notice}</Text> : null}
          {!checkout && !quoteValid ? (
            <View style={{ gap: 9 }}>
              <Text style={muted}>
                {quote
                  ? "This quote has expired. Refresh the total before paying."
                  : "Refresh the server total to review your checkout."}
              </Text>
              <RetryIconButton
                label="Refresh checkout total"
                busy={busy}
                disabled={!checkoutEnabled}
                onPress={() => void refreshQuote()}
              />
            </View>
          ) : null}
          {error ? (
            <ToolButton
              secondary
              label="Reload plan and payment"
              disabled={busy || loading}
              onPress={() => void load(true)}
            />
          ) : null}

          {payable ? <ToolButton
            label={busy ? "Please wait…" : plan.checkout ? `Continue payment · ${money(amount)}` : `Pay ${money(amount)}`}
            disabled={busy}
            onPress={() => void pay()}
          /> : checkout ? (
            <Text style={muted}>{checkout.status==="REQUIRES_REVIEW" ? "This payment needs review. Please do not pay again." : "Check this saved payment before starting a new one."}</Text>
          ) : null}

          {plan.checkout ? (
            <View style={{ gap: 9 }}>
              <Text selectable style={muted}>
                Reference: {plan.checkout.reference}
              </Text>
              <ToolButton
                secondary
                label="I have paid — check payment"
                disabled={busy}
                onPress={() => void check()}
              />
            </View>
          ) : null}

          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Ionicons name="shield-checkmark-outline" size={18} color={theme.textMuted} />
            <Text style={{ ...muted, flex: 1 }}>KampusOne does not store your card details.</Text>
          </View>
        </View>
      </ToolPage>
    );
  }

  const hint=user ? recentPlan(user.id,user.universityId) : undefined;
  const warmLabel=hint && hint!=="free" ? hint : null;
  const current = planSource === "seed" ? warmLabel : currentPlan(plan, now);
  if(!current) return (
    <ToolPage title="My subscription" refreshing={refreshing} onRefresh={()=>void load(true)}>
      {error ? <View style={{gap:16}}>
        <Text accessibilityRole="alert" style={{color:theme.text,fontFamily:theme.font.body}}>{error}</Text>
        <RetryIconButton label="Refresh plan" busy={loading} onPress={()=>void load()}/>
      </View> : <View accessibilityLabel="Checking your subscription" accessibilityState={{busy:true}} style={{gap:14}}>
        {[46,198,56,56].map((height,i)=><SkeletonBlock key={i} height={height} radius={18}/>)}
      </View>}
    </ToolPage>
  );
  const visible = currentAndHigherPlans(current, saved).filter(card => card.id===current || (card.id!=="premium" && card.id!=="squad"));
  const p = visible.find(item=>item.id===chosen) ?? visible[0]!;
  const verified=planSource==="server"?details:undefined;
  const copy=verified?.planBenefits?.[p.id]?.lines;
  const weekly=verified?.weeklyTokens?.[p.id];
  const limits=planDetails(p.id,verified).filter(line=>!weekly||!line.includes("study generations"));
  const benefits=[...new Set([
    (Number.isFinite(notebookLimits[p.id])?notebookLimits[p.id]:"Unlimited")+" notebooks on this device",
    ...(verified?.lessonJobs?["Up to 180 minutes of audio per notebook, subject to your Kira allowance"]:[]),
    ...(weekly?[weekly.toLocaleString()+" tokens every week",(weekly/5).toLocaleString()+" daily chat tokens from your weekly balance",
      ...(p.id==="pro"?["10 original plagiarism reports each month"]:[]),
      ...(verified?.lessonJobs?["Private lessons and podcasts at 250 tokens per minute"]:[]),
      "Flashcards and summaries at 200 tokens each","Studio reports at 150 tokens each"]:[]),
    ...limits,...(copy?.length?copy:[]),...p.features.filter(x=>!weekly||!x.startsWith("Study allowance"))
  ])];
  const availablePlans=visible.filter(item=>item.id==="pro"||item.id==="standard").filter(item=>
    checkoutTier(item.id,annual,planSource==="server",!!checkout,plan.catalog?.[item.id as Tier]));
  const tier = checkoutTier(
    p.id,
    annual,
    planSource === "server",
    !!checkout,
    p.id === "standard" || p.id === "pro" ? plan.catalog?.[p.id] : null,
  );
  const priceEntry = p.id==="standard" || p.id==="pro" ? plan.catalog?.[p.id] : null;
  const freeStandard = p.id==="standard" && !!priceEntry?.planId && priceEntry.active && priceEntry.available &&
    priceEntry.listedAmountKobo===0 && priceEntry.amountKobo===0 && planSource!=="seed";
  const unpublished = p.id==="squad" || p.id==="premium";
  const missingPrice = p.id==="standard" && !freeStandard && priceEntry?.listedAmountKobo!==p.price*100;
  const paidCard = p.id==="standard" || p.id==="pro";
  const displayedPrice = unpublished || missingPrice ? undefined : paidCard
    ? planSource==="seed" || !priceEntry ? undefined : annual && !freeStandard ? priceEntry.yearlyAmountKobo ?? undefined : priceEntry.amountKobo
    : planTotal(p,annual)*100;
  const on = current === p.id,
    hero = p.id === "pro",
    tone = hero ? "#fff7ee" : theme.text,
    accent = hero ? "#ffceaf" : theme.accentText;
  const period = annual ? "year" : "month";
  const caption =
    freeStandard ? "No payment required" : p.price === 0 ? "Free forever" : p.id === "squad" ? "per student, per " + period : "per " + period;
  const status = planSource==="seed" && !error ? "Checking your current plan…" :
    freeStandard ? "Your campus currently includes Standard study access. Paid benefits require an active subscription." :
    on ? plan.complimentary ? "Current plan · Complimentary" : plan.cancelAtExpiry ? "Ends at expiry" : "Current plan" :
    unpublished ? "This plan is not available to buy." :
    missingPrice ? "Standard checkout is unavailable at your campus." :
    plan.cancelAtExpiry ? "Allow early renewal in Manage subscription to buy another period." :
    plan.currentPeriodEnd && Date.parse(plan.currentPeriodEnd)>now+7*86400000 ? "Purchases open in the final seven days of your current period." :
    annual ? "Yearly billing is unavailable for this plan." : loading ? "" : "Checkout unavailable";
  return (
    <ToolPage title={current==="free"?"KampusOne plans":"Manage subscription"} refreshing={refreshing} onRefresh={() => void load(true)}>
      <View style={{ gap: compact ? 9 : 15 }}>
        {verified?.credits&&<TokenMeter data={verified.credits} plan={plans.find(x=>x.id===current)?.name??"Kira"}/>}
        <View
          accessibilityRole="tablist"
          style={{ ...row, gap: 3, justifyContent: "space-between", flexWrap: "wrap" }}
        >
          {visible.map((item) => {
            const active = item.id === p.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityLabel={item.name}
                accessibilityState={{ selected: active }}
                disabled={busy}
                onPress={() => { if(!active){animateChange();choose(item.id);} }}
                style={({ pressed }) => ({
                  alignItems: "center",
                  justifyContent: "center",
                  minHeight: 44,
                  paddingHorizontal: width < 360 ? 3 : 6,
                  flexGrow: 1,
                  borderRadius: 11,
                  backgroundColor: active ? "#a54329" : pressed ? theme.surfaceMuted : "transparent",
                })}
              >
                <Text
                  style={{
                    fontFamily: theme.font.semibold,
                    color: active ? "white" : theme.text,
                    fontSize: width < 360 ? 12 : 13,
                  }}
                >
                  {item.name}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {error ? <Hint retry={() => void load(true)}>{error}</Hint> : null}
        {!!checkout && (
          <Action
            text="Review pending payment"
            icon="receipt-outline"
            variant="soft"
            onPress={() => setCheckoutScreen(true)}
          />
        )}
        <Animated.View style={{opacity:reveal.interpolate({inputRange:[0,1],outputRange:[0.45,1]}),
          transform:[{translateY:reveal.interpolate({inputRange:[0,1],outputRange:[8,0]})}]}}>
        <LinearGradient
          colors={
            hero
              ? ["#a9472a", "#59271d"]
              : [theme.surface, p.id === "premium" ? theme.surfaceSoft : theme.surface]
          }
          style={{
            padding: compact ? 14 : 19,
            borderRadius: 22,
            borderWidth: 1,
            borderColor: hero ? "transparent" : theme.border,
            gap: compact ? 10 : 16,
          }}
        >
          <View style={{ ...row, justifyContent: "space-between", flexWrap: "wrap" }}>
            <Text
              accessibilityRole="header"
              style={{
                ...heading,
                fontFamily: theme.font.displayStrong,
                fontSize: 24,
                lineHeight: 32,
                color: tone,
              }}
            >
              {p.name}
            </Text>
            {!!p.discount && annual && !!displayedPrice && (
              <Text style={{ fontFamily: theme.font.bold, color: accent, fontSize: 13 }}>
                Save {p.discount}%
              </Text>
            )}
          </View>
          {paidCard && !freeStandard && !missingPrice && (!!priceEntry?.yearlyAmountKobo || annual) && (
            <Tabs options={["Monthly", "Yearly"]} value={annual ? 1 : 0} choose={i=>{if(!busy && !!i!==annual){animateChange();billYearly(!!i);}}} />
          )}
          <View accessibilityLiveRegion="polite" style={{ gap: 2 }}>
            <Text
              style={{
                color: tone,
                fontSize: width < 360 || fontScale > 1.25 ? 32 : 38,
                lineHeight: width < 360 || fontScale > 1.25 ? 44 : 50,
                fontFamily: theme.font.displayStrong,
                fontVariant: ["tabular-nums"],
              }}
            >
              {freeStandard ? "Included" : p.id==="free" ? "Free" :
                displayedPrice===undefined || displayedPrice<=0 ? loading ? "Checking price" : on ? "Active" : "Pricing paused" : money(displayedPrice)}
            </Text>
            <Text style={{ ...text, color: accent, fontSize: 14, fontFamily: theme.font.medium }}>
              {displayedPrice!==undefined ? caption : ""}
            </Text>
            {p.id === "squad" && displayedPrice!==undefined && (
              <Text style={{ ...muted, color: tone }}>
                ₦{(planTotal(p, annual) * 4).toLocaleString("en-US")} per {period} for all four students
              </Text>
            )}
          </View>
          <View style={{ height: 1, backgroundColor: hero ? "#ffffff36" : theme.border }} />
          <View style={{ gap: compact ? 6 : 11 }}>
            {(freeStandard && !on ? ["Ask Kira","Standard study tools","Academic imports"] : benefits).map((v) => (
              <View style={{ ...row, alignItems: "flex-start", gap: 8 }} key={v}>
                <Ionicons name="checkmark" color={accent} size={17} />
                <Text style={{ ...text, fontSize: 13, lineHeight: 19, flex: 1, color: tone }}>{v}</Text>
              </View>
            ))}
          </View>
          {on && plan.currentPeriodEnd && (
            <Text style={{ ...muted, color: accent }}>
              Active until {new Date(plan.currentPeriodEnd).toLocaleDateString("en-NG")}
            </Text>
          )}
          {tier && (!on || plan.currentPeriodEnd && !plan.complimentary) ? (
            <Action
              text={busy ? "Preparing checkout…" : (on?"Renew ":"Choose ") + p.name + (annual?" yearly":" monthly")}
              disabled={busy}
              variant={hero ? "soft" : "solid"}
              onPress={() => {
                setSelectedTier(tier);
                setQuote(null);
                setCoupon("");
                setNotice("");
                void enterCheckout(tier);
              }}
            />
          ) : (
            !!status && (
              <View
                style={{
                  ...row,
                  paddingTop: compact ? 6 : 11,
                  borderTopWidth: 1,
                  borderColor: hero ? "#ffffff36" : theme.border,
                }}
              >
                <Ionicons
                  name={on && (!annual || !p.price) ? "checkmark-circle" : "information-circle-outline"}
                  color={accent}
                  size={18}
                />
                <Text style={{ ...muted, flex: 1, fontFamily: theme.font.semibold, color: accent }}>
                  {status}
                </Text>
              </View>
            )
          )}
        </LinearGradient>
        </Animated.View>
        {!tier&&(!missingPrice || p.id==="pro")&&!!availablePlans.length&&<View style={{gap:8}}>
          <Text style={{...muted,fontFamily:theme.font.medium}}>Available upgrades</Text>
          {availablePlans.map(item=><Action key={item.id} text={"Review "+item.name+" and pricing"} icon="arrow-forward" variant="soft"
            onPress={()=>{animateChange();choose(item.id);}}/>)}
        </View>}
        {notice && <Text accessibilityLiveRegion="polite" style={muted}>{notice}</Text>}
        {planSource!=="seed" && <ManagePlan plan={plan} plans={saved} live={planSource==="server" && !busy} reload={load}/>}
      </View>
    </ToolPage>
  );
}
