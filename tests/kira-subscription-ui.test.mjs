import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { typescript as ts } from "./helpers/typescript.mjs";
import { hookRenderer } from "./helpers/hook-renderer.mjs";
import * as cards from "../mobile/src/lib/plan-cards.ts";
import * as quotes from "../mobile/src/lib/kira-checkout-quote.ts";

const code = ts.transpileModule(readFileSync(new URL("../mobile/app/ai-subscription.tsx",import.meta.url),"utf8"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
}).outputText;

function fixture({paid=false,wrongTerm=false,standardPrice=null,pending=null}={}) {
  const host=hookRenderer(),calls=[],payments=[],exports={};
  const offer={active:false,startsAt:null,endsAt:null,percent:0};
  const subscription={paidTier:paid?"pro":null,currentTier:paid?"pro":"standard",checkout:pending,
    currentPeriodEnd:paid?new Date(Date.now()+28*86400000).toISOString():null,
    catalog:{
      standard:{tier:"standard",planId:standardPrice===null?null:"valid",active:true,available:true,amountKobo:standardPrice??0,
        listedAmountKobo:standardPrice??0,yearlyAmountKobo:standardPrice===50000?540000:null,checkoutEnabled:!!standardPrice,offer},
      pro:{tier:"pro",active:true,available:true,amountKobo:600000,listedAmountKobo:600000,yearlyAmountKobo:6120000,checkoutEnabled:!paid,offer},
    }};
  async function api(path,options) {
    const body=JSON.parse(options.body??"{}");
    if(!options.method) return {subscription,tier:subscription.currentTier,benefits:{},proBenefits:{}};
    calls.push([path,body]);
    const amount=body.tier==="standard"?(body.termMonths===12?540000:standardPrice):(body.termMonths===12?6120000:600000);
    if (path.endsWith("-quote")) return {quote:{
      quoteId:randomUUID(),tier:body.tier,amountKobo:amount,listedAmountKobo:amount,discountAmountKobo:0,discountPercent:0,
      paystackAmountKobo:amount,estimatedProcessingKobo:9000,feeBearer:"LEGACY_INCLUSIVE",termMonths:wrongTerm?1:body.termMonths,
      expiresAt:new Date(Date.now()+600000).toISOString(),couponDiscountPercent:0,offerDiscountPercent:0,
    }};
    return {reference:"synthetic",authorizationUrl:"https://example.invalid",amountKobo:amount};
  }
  const jsx=(type,props)=>({type,props});
  const mocks={
    "@/src/components/skeleton":{SkeletonBlock:"Skeleton"},
    "react":host.react,"react/jsx-runtime":{jsx,jsxs:jsx,Fragment:"Fragment"},
    "react-native":{Animated:{View:"View",Value:class{interpolate(){return 1}}},AppState:{addEventListener:()=>({remove(){}})},Platform:{OS:"android"},
      Text:"Text",View:"View",Pressable:"Pressable",useWindowDimensions:()=>({width:360,height:780,fontScale:1})},
    "expo-router":{useFocusEffect:cb=>host.react.useEffect(cb,[cb]),router:{}},
    "expo-crypto":{randomUUID},'@/src/components/kira-mark':{KiraMark:'KiraMark'},"@expo/vector-icons":{Ionicons:"Icon"},"expo-linear-gradient":{LinearGradient:"Gradient"},
    "@react-native-async-storage/async-storage":{default:{removeItem:async()=>{}}},
    "@/src/lib/plan-cards":cards,"@/src/lib/kira-checkout-quote":quotes,
    "@/src/components/campus-ui":{Action:"Action",Tabs:"Tabs",Hint:"Hint",row:{}},
    "@/src/components/toolkit":{ToolPage:"ToolPage",ToolButton:"Button",ToolField:"Field"},
    "@/src/components/retry-icon-button":{RetryIconButton:"Retry"},"@/src/components/visual-system":{useReducedMotionPreference:()=>true},
    "@/src/lib/api":{api,ApiError:class extends Error{}},"@/src/lib/appearance":{useAppearance:()=>({theme:{font:{}}})},
    "@/src/auth/auth-context":{useAuth:()=>({user:{id:"owner",email:"owner@example.invalid"}})},
    "@/src/lib/digital-billing-policy":{isPlayDistribution:()=>false},"@/src/lib/request-policy":{cacheScopeForUser:()=>"campus"},
    "@/src/lib/device-cache":{readCache:async()=>null,writeCache:async()=>{}},
    "@/src/lib/hosted-payment":{openHostedPayment:async(id,data)=>payments.push(data)},
  };
  runInNewContext(code,{exports,module:{exports},require:name=>{if(!(name in mocks))throw Error(name);return mocks[name];},process:{env:{}},setTimeout,clearTimeout});
  let tree;
  const render=()=>host.render(()=>{tree=exports.default();while(typeof tree.type==="function")tree=tree.type(tree.props);});
  const nodes=v=>Array.isArray(v)?v.flatMap(nodes):v&&typeof v==="object"?[v,...nodes(v.props?.children)]:[];
  const all=()=>nodes(tree);
  const by=(type,label)=>all().find(n=>n.type===type&&(!label||[n.props.accessibilityLabel,n.props.label,n.props.text].includes(label)));
  const settle=async()=>{for(let n=0;n<3;n++){render();await new Promise(setImmediate);}};
  return {all,by,render,settle,calls,payments,unmount:host.unmount};
}
for (const [index,months,amount] of [[0,1,600000],[1,12,6120000]]) {
  test("approved Pro price and term stay identical across card, review and checkout for "+months+" months",async()=>{
    const h=fixture();
    try {
      await h.settle();
      h.by("Pressable","Standard").props.onPress();h.render();
      assert.equal(h.by("Action"),undefined);
      h.by("Pressable","Pro").props.onPress();h.render();
      h.by("Tabs").props.choose(index);h.render();
      const price=new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN",minimumFractionDigits:0,maximumFractionDigits:2}).format(amount/100);
      assert.ok(h.all().some(node=>node.props?.children===price));
      h.by("Action","Choose Pro "+(index?"yearly":"monthly")).props.onPress();await h.settle();
      h.by("Button","Pay "+price).props.onPress();await h.settle();
      assert.deepEqual(h.calls.map(([,body])=>body.termMonths),[months,months]);
      assert.equal(h.calls[1][1].expectedAmountKobo,amount);
      assert.equal(h.payments[0].amountKobo,amount);
    } finally {h.unmount();}
  });
}
test("an active Pro user sees Pro without unpublished Premium, with management available",async()=>{
  const h=fixture({paid:true});
  try {
    await h.settle();
    assert.deepEqual(h.all().filter(n=>n.props?.accessibilityRole==="tab").map(n=>n.props.accessibilityLabel),["Pro"]);
    assert.ok(h.all().some(n=>n.type?.name==="ManagePlan"));
  } finally {h.unmount();}
});
test("a monthly quote cannot authorize a yearly purchase",async()=>{
  const h=fixture({wrongTerm:true});
  try {
    await h.settle();h.by("Pressable","Pro").props.onPress();h.render();h.by("Tabs").props.choose(1);h.render();
    h.by("Action","Choose Pro yearly").props.onPress();await h.settle();
    assert.ok(h.by("Hint"));assert.equal(h.calls.length,1);assert.equal(h.payments.length,0);
  } finally {h.unmount();}
});

test("cold plan access shows no Free card and a fresh drawer label shows Pro on the first frame",async()=>{
  cards.rememberPlan("other",null,{paidTier:"standard"});
  const cold=fixture({paid:true});
  try{
    cold.render();
    assert.ok(cold.by("Skeleton"));
    assert.equal(cold.by("Pressable","Free"),undefined);
    await cold.settle();
  }finally{cold.unmount();}
  const warm=fixture({paid:true});
  try{
    warm.render();
    assert.deepEqual(warm.all().filter(n=>n.props?.accessibilityRole==="tab").map(n=>n.props.accessibilityLabel),["Pro"]);
    assert.equal(warm.by("Action"),undefined,"a label must never authorize checkout");
  }finally{warm.unmount();}
});

test("stale, expired and cross-account drawer hints are ignored",()=>{
  cards.rememberPlan("a","campus",{paidTier:"pro"},100);
  assert.equal(cards.recentPlan("a","campus",100),"pro");
  assert.equal(cards.recentPlan("b","campus",100),undefined);
  assert.equal(cards.recentPlan("a","school",100),undefined);
  assert.equal(cards.recentPlan("a","campus",20200),undefined);
  cards.rememberPlan("a","campus",{paidTier:"pro",currentPeriodEnd:new Date(180).toISOString()},100);
  assert.equal(cards.recentPlan("a","campus",181),undefined);
});

for (const [index,months,amount] of [[0,1,50000],[1,12,540000]]) {
  test("approved Standard price and term stay identical across card, review and checkout for "+months+" months",async()=>{
    const h=fixture({standardPrice:50000});
    try {
      await h.settle();
      h.by("Pressable","Standard").props.onPress();h.render();


      h.by("Tabs").props.choose(index);h.render();
      const price=new Intl.NumberFormat("en-NG",{style:"currency",currency:"NGN",minimumFractionDigits:0,maximumFractionDigits:2}).format(amount/100);
      assert.ok(h.all().some(node=>node.props?.children===price));
      h.by("Action","Choose Standard "+(index?"yearly":"monthly")).props.onPress();await h.settle();
      h.by("Button","Pay "+price).props.onPress();await h.settle();
      assert.deepEqual(h.calls.map(([,body])=>body.termMonths),[months,months]);
      assert.equal(h.calls[1][1].expectedAmountKobo,amount);
      assert.equal(h.payments[0].amountKobo,amount);
    } finally {h.unmount();}
  });
}

test("live zero Standard never exposes checkout and links to actual available Pro",async()=>{
  const h=fixture({standardPrice:0});
  try {
    await h.settle();
    h.by("Pressable","Standard").props.onPress();h.render();
    assert.ok(h.all().some(node=>node.props?.children==="Included"));
    assert.equal(h.by("Action","Choose Standard monthly"), undefined);
    assert.equal(h.by("Action","Choose Standard yearly"), undefined);
    assert.ok(h.by("Action","Review Pro and pricing"));
    assert.ok(!h.by("Pressable","Premium"));
    assert.equal(h.calls.length,0);assert.equal(h.payments.length,0);
  }finally{h.unmount();}
});
test("an unapproved Standard price never creates an order",async()=>{
  const h=fixture({standardPrice:550000});
  try {
    await h.settle();h.by("Pressable","Standard").props.onPress();h.render();
    assert.equal(h.by("Action","Choose Standard monthly"),undefined);
    assert.equal(h.calls.length,0);assert.equal(h.payments.length,0);
  }finally{h.unmount();}
});
test("an existing checkout under review can be checked but never submitted twice",async()=>{
  const h=fixture({pending:{reference:"K1-B-AI-"+randomUUID(),request_id:randomUUID(),status:"REQUIRES_REVIEW",tier:"pro",
    expires_at:new Date(Date.now()+60000).toISOString(),amount_kobo:600000,listed_amount_kobo:600000}});
  try {
    await h.settle();
    assert.ok(h.by("Button","I have paid — check payment"));
    assert.ok(!h.all().some(n=>String(n.props?.label).startsWith("Continue payment")));
    assert.equal(h.calls.length,0);assert.equal(h.payments.length,0);
  }finally{h.unmount();}
});
