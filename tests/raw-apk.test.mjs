import test from 'node:test';
import assert from 'node:assert/strict';
import {downloadHandler} from '../distribution/download.mjs';
globalThis.FixedLengthStream=class extends TransformStream {constructor(){super()}};
const app=downloadHandler({filename:'example.apk',size:9,sha256:'signed',chunks:['abc','def','ghi'].map(key=>({key,md5:key,bytes:3}))});
const env={RELEASES:{get:async(key,{range:r})=>({size:key.length,etag:key,body:new Response(key.slice(r.offset,r.offset+r.length)).body})}};
function call(range,method='GET',path='example.apk'){
  return app.fetch(new Request('https://example.test/'+path,{method,headers:range?{Range:range}:{}}),env);
}
test('APK streams, resumes across storage boundaries and never exposes other files',async()=>{
  const all=await call();
  assert.equal(all.headers.get('content-length'),'9');
  assert.match(all.headers.get('content-disposition'),/^attachment/);
  assert.equal(await all.text(),'abcdefghi');
  assert.equal(await (await call('bytes=2-6')).text(),'cdefg');
  assert.equal(await (await call('bytes=-2')).text(),'hi');
  assert.equal((await call('bytes=1-','HEAD')).headers.get('content-range'),'bytes 1-8/9');
  assert.equal((await call('bytes=9-')).status,416);
  assert.equal((await call(null,'GET','abc')).status,404);
});
