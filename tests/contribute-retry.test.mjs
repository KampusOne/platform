import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { typescript as ts } from './helpers/typescript.mjs';
import { hookRenderer, virtualClock } from './helpers/hook-renderer.mjs';

const code = ts.transpileModule(
  readFileSync(new URL('../mobile/app/contribute.tsx',import.meta.url), 'utf8'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}},
).outputText;

async function fixture(start) {
  const host = hookRenderer(), clock = virtualClock(), calls = [], opened = [];
  const form = {id:'admission',owner:'organiser',title:'Concert admission',event_id:'ticket',
    fields:[{label:'Name',type:'text',options:[]}],price:2300,total_kobo:241500,service_fee_kobo:11500,answers:['Chidi'],reference:'previous',
    has_checkout:true, checkout_url:'https://checkout.bachs.io/stale'};
  let status=start, onState, tree;
  const campus=async (url,body)=>{
    calls.push({url,body});
    if (url.endsWith('/verify')) {
      if(status==='paid') form.receipt_no=1;
      return {status,reference:form.reference};
    }
    if(url.endsWith('/pay')){
      if(body.replaceExpired){status='open'; form.reference='current';}
      return {url:'https://checkout.bachs.io/confirmed'};
    }
    return {form:{...form},enabled:true};
  };
  const jsx=(type,props)=>({type,props});
  const mocks={
    react:host.react,'react/jsx-runtime':{jsx,jsxs:jsx},
    'expo-router':{useLocalSearchParams:()=>({id:form.id})},'expo-crypto':{randomUUID:()=> 'test'},
    'react-native': {View:'View',Text:'Text',AppState:{currentState:'active',addEventListener:(_,fn)=>{
      onState=fn;return {remove:()=>onState=undefined};
    }},Linking:{openURL:()=>assert.fail('Checkout escaped app')}},
    '@/src/lib/collection-window':{openCollectionWindow:async(owner,url)=>{assert.equal(owner,'payer');opened.push(url);}},
    '@/src/auth/auth-context':{useAuth:()=>({user:{id:'payer',universityId:'university'}})},
    '@/src/lib/shared-links':{validSharedId:()=>true},
    '@/src/lib/contribution-file':{receiptTable:()=>[]},
    '@/src/components/campus-ui':{Action:'Action',Hint:'Hint',useCampus:()=>({}),
      campus,useAction:()=>({run:fn=>fn(),busy:false,fail:assert.fail})},
  };
  const exports={};
  runInNewContext(code,{exports,module:{exports},require:name=>mocks[name]??{},URL});
  const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...flatten(n.props?.children)]:[];
  const render=()=>host.render(()=>{const p=exports.default();tree=p.type(p.props);});
  const settle=async()=>{for(let i=0;i<5;i++){render();await clock.advance(0);}};
  const button=text=>flatten(tree).find(n=>n.type==='Action' && n.props.text?.includes(text));
  await settle();
  return {calls,opened,button,settle,unmount:host.unmount,foreground:async next=>{status=next;onState('active');await settle();}};
}

test('expired event checkout requires explicit confirmation and submits the checked reference with saved answers',async()=>{
  const h=await fixture('expired');
  assert.deepEqual(h.opened,[]);
  assert.equal(h.button('Resume checkout'),undefined);
  h.button('Start new checkout').props.onPress();
  await h.settle();
  const sent=h.calls.filter(c=>c.url.endsWith('/pay'));
  assert.equal(sent.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].body)),{price:2300,totalKobo:241500,answers:['Chidi'],replaceExpired:'previous'});
  assert.deepEqual(h.opened,['https://checkout.bachs.io/confirmed']);
  assert.equal(h.button('Start new checkout'),undefined);
  assert.ok(h.button('Resume checkout'));
  await h.foreground('paid');
  assert.ok(h.button('View event'));
  assert.equal(h.button('Resume checkout'),undefined);
  h.unmount();
});

test('checkout resume revalidates with the server and hides attempts during pending and manual review',async()=>{
  const h=await fixture('open');
  h.button('Resume checkout').props.onPress();
  await h.settle();
  assert.deepEqual(h.opened,['https://checkout.bachs.io/confirmed']);
  assert.equal(h.calls.find(c=>c.url.endsWith('/pay')).body.replaceExpired,undefined);
  for (const status of ['pending','requires_review']) {
    await h.foreground(status);
    assert.equal(h.button('Start new checkout'),undefined);
    assert.equal(h.button('Resume checkout'),undefined);
    assert.ok(h.button('Check payment'));
  }
  h.unmount();
});
