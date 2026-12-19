import test from "node:test";
import assert from "node:assert/strict";
import { plans, planTotal, currentPlan, currentAndHigherPlans, checkoutTier, monthlyCheckoutTier } from "../mobile/src/lib/plan-cards.ts";
import { reachedLimit, usageSummary, resetLabel } from "../mobile/src/lib/kira-allowances.ts";

test("all five plans retain monthly prices and annual discounts, Squad is per student", () => {
  assert.deepEqual(
    plans.map((p) => p.name),
    ["Free", "Squad", "Standard", "Pro", "Premium"],
  );
  assert.deepEqual(
    plans.map((p) => planTotal(p, false)),
    [0, 2000, 5500, 12000, 19000],
  );
  assert.deepEqual(
    plans.map((p) => planTotal(p, true)),
    [0, 24000, 59400, 122400, 152760],
  );
  assert.equal(planTotal(plans[1], true) * 4, 96000);
});
test("Standard mode alone does not indicate a paid account", () => {
  assert.equal(currentPlan({ currentTier: "standard", paidTier: null }, 0), "free");
  assert.equal(currentPlan({ currentTier: "standard", paidTier: "standard" }, 0), "standard");
  assert.equal(currentPlan({ complimentary: true, paidTier: null }, 0), "pro");
  assert.equal(currentPlan({ currentTier: "standard", currentPeriodEnd: "2026-01-01" }, 0), "standard");
  assert.equal(
    currentPlan({ currentTier: "standard", currentPeriodEnd: "2026-01-01" }, Date.parse("2026-01-02")),
    "free",
  );
});
test("checkout requires matching live monthly catalogue prices and no pending checkout", () => {
  const item = {
    active: true,
    available: true,
    checkoutEnabled: true,
    amountKobo: 1200000,
    listedAmountKobo: 1200000,
  };
  const tier = (id, o = {}) => monthlyCheckoutTier(id, false, true, false, { ...item, ...o });
  assert.equal(tier("pro"), "pro");
  assert.equal(tier("standard", { amountKobo: 550000, listedAmountKobo: 550000 }), "standard");
  for (const id of ["free", "premium", "squad", "standard"]) assert.equal(tier(id), undefined);
  for (const override of [
    { active: false },
    { available: false },
    { checkoutEnabled: false },
    { amountKobo: 600000 },
    { listedAmountKobo: 600000 },
  ])
    assert.equal(tier("pro", override), undefined);
  for (const flags of [
    [true, true, false],
    [false, false, false],
    [false, true, true],
  ])
    assert.equal(monthlyCheckoutTier("pro", ...flags, item), undefined);
});
test("only the exhausted workspace or file allowance is blocked and timed caps expire", () => {
  const u = {
    tier: "standard",
    askSession: { windowMinutes: 15, limit: 10, remaining: 0, resetsAt: new Date(10000).toISOString() },
    study: { limit: 3, remaining: 2 },
    imports: { limit: 5, remaining: 0 },
  };
  assert.match(reachedLimit(u, true, false, 0).message, /10 messages in 15 minutes/);
  assert.equal(reachedLimit(u, false, false, 0), undefined);
  assert.match(reachedLimit(u, false, true, 0).message, /5 imports/);
  assert.equal(reachedLimit(u, true, false, 10000), undefined);
  assert.match(
    reachedLimit({ ...u, study: { limit: 3, remaining: 0 } }, false, false, 0).message,
    /3 generations in your trial/,
  );
  assert.match(usageSummary(u)[1], /2 of 3 left/);
  assert.equal(
    reachedLimit({ ...u, askSession: { limit: null, remaining: null } }, true, false, 0),
    undefined,
  );
  assert.equal(resetLabel("bad", 0), "");
});

test('plan choices never show lower tiers and expired paid status is not current',()=>{
  assert.deepEqual(currentAndHigherPlans('standard').map(p=>p.id),['standard','pro','premium']);
  assert.deepEqual(currentAndHigherPlans('pro').map(p=>p.id),['pro','premium']);
  assert.deepEqual(currentAndHigherPlans('premium').map(p=>p.id),['premium']);
  assert.equal(currentPlan({paidTier:'pro',currentPeriodEnd:'2026-01-01'},Date.parse('2026-01-02')),'free');
});
test('yearly payment requires an exact live twelve-month package and supported entitlement',()=>{
  const plan={active:true,available:true,checkoutEnabled:true,amountKobo:1200000,listedAmountKobo:1200000,yearlyAmountKobo:12240000};
  assert.equal(checkoutTier('pro',true,true,false,plan),'pro');
  for(const changed of [null,1200000,12240001]) assert.equal(checkoutTier('pro',true,true,false,{...plan,yearlyAmountKobo:changed}),undefined);
  for(const name of ['free','squad','premium']) assert.equal(checkoutTier(name,true,true,false,plan),undefined);
});

test('approved campus prices work only for the matching tier and calendar term',()=>{
  const plan={tier:'pro',active:true,available:true,checkoutEnabled:true,amountKobo:600000,listedAmountKobo:600000,yearlyAmountKobo:6120000};
  assert.equal(checkoutTier('pro',false,true,false,plan),'pro');
  assert.equal(checkoutTier('pro',true,true,false,plan),'pro');
  assert.equal(checkoutTier('standard',false,true,false,plan),undefined);
  assert.equal(checkoutTier('standard',false,true,false,{...plan,tier:'standard',amountKobo:0,listedAmountKobo:0}),undefined);
  assert.equal(checkoutTier('pro',true,true,false,{...plan,yearlyAmountKobo:12240000}),undefined);
});
