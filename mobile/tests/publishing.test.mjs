import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { typescript as ts } from '../../tests/helpers/typescript.mjs';
const source=readFileSync(new URL('../src/lib/publishing.ts',import.meta.url),'utf8');
const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
function setup(){
  const queue={};
  let revision=1, reset;
  const clock=[];
  runInNewContext(code,{exports:queue,require:()=>({
    hasDeviceCacheSession:()=>true,getDeviceCacheRevision:()=>revision,onDeviceCacheReset:f=>{reset=f},
  }),AbortController,Error,setTimeout:fn=>clock.push(fn)});
  return {...queue,clear:()=>{revision++;reset()},expire:()=>clock.forEach(f=>f())};
}
const flush=()=>new Promise(r=>setImmediate(r));
test("only two jobs run concurrently and a transfer waits for server acknowledgement",async()=>{
  const q=setup(), releases=[];
  let succeeded=0;
  for(let i=0;i<3;i++)q.queuePublication({title:'Event',run:async progress=>{
    progress(.5);progress(.22);progress(NaN);progress(1);await new Promise(r=>releases.push(r));
  },onSuccess:()=>{succeeded++;}});
  assert.equal(releases.length,2);
  assert.equal(q.publicationSnapshot()[0].percent,99);
  assert.equal(q.publicationSnapshot()[2].state,'waiting');
  releases.shift()();await flush();
  assert.equal(releases.length,2);assert.equal(succeeded,1);
  for(const ok of releases)ok();await flush();q.expire();assert.equal(q.publicationSnapshot().length,0);
});
test("account reset cancels waiting work and ignores late successful receipts",async()=>{
  const q=setup(), finish=[];let success=0;
  for(let i=0;i<3;i++)q.queuePublication({title:'Story',run:async (_,signal)=>{
    await new Promise(r=>finish.push(r));assert.equal(signal.aborted,true);
  },onSuccess:()=>{success++}});
  q.clear();for(const done of finish)done();await flush();
  assert.equal(finish.length,2);assert.equal(success,0);assert.equal(q.publicationSnapshot().length,0);
});
test("retry is exclusive, keeps the original request and ignores failed UI refresh after success",async()=>{
  const q=setup();let calls=0;
  const id=q.queuePublication({title:'Reply',run:async()=>{if(!calls++)throw Error('offline')},onSuccess:()=>{throw Error('screen closed')}});
  await flush();assert.equal(q.publicationSnapshot()[0].error,'offline');
  q.retryPublication(id);q.retryPublication(id);await flush();
  assert.equal(calls,2);assert.equal(q.publicationSnapshot()[0].state,'published');
});
