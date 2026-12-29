import { test } from 'node:test';
import assert from 'node:assert/strict';
import {availableTutorialRenditions,parseTutorialQuality,renditionKey,renditionSourceVersion,tutorialRenditionsEnabled} from '../server/src/lib/tutorial-renditions.ts';
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', object_key='resource/test/original';
test('only supported exact quality requests; explicit rollout opt-in',()=>{
  assert.equal(parseTutorialQuality('480'),480);
  for(const invalid of ['1080p','0','480.0','','-480','480&foo'])assert.equal(parseTutorialQuality(invalid),undefined);
  assert.equal(tutorialRenditionsEnabled({R2_DIRECT_UPLOADS_ENABLED:'true',PRIVATE_BUCKET:{}}),false);
  assert.equal(tutorialRenditionsEnabled({R2_DIRECT_UPLOADS_ENABLED:'true',R2_TUTORIAL_RENDITIONS_ENABLED:'true',PRIVATE_BUCKET:{}}),true);
});
test('discover real matching private renditions; reject missing, forged metadata and replaced source',async()=>{
  let etag='original-v1';
  const version=await renditionSourceVersion(object_key,etag), objects=new Map();
  const create=(quality,dimensions={width:'854',height:'480'})=>({etag:'version',size:1234,httpMetadata:{contentType:'video/mp4'},customMetadata:{sourceVersion:version,sourceId:id,quality:String(quality),...dimensions}});
  objects.set(renditionKey(id,version,480),create(480));
  objects.set(renditionKey(id,version,720),create(720)); // actual wrong short edge
  objects.set(renditionKey(id,version,1080),{...create(1080,{width:'1920',height:'1080'}),httpMetadata:{contentType:'text/html'}});
  const bucket={head:async key=>key===object_key?{size:4000,etag}:objects.get(key)??null};
  const source={id,object_key};
  assert.deepEqual(await availableTutorialRenditions(bucket,source),[{quality:480,objectKey:renditionKey(id,version,480)}]);
  objects.set(renditionKey(id,version,720),create(720,{width:'1280',height:'720'}));
  assert.deepEqual((await availableTutorialRenditions(bucket,source)).map(x=>x.quality),[480,720]);
  etag='replacement';assert.deepEqual(await availableTutorialRenditions(bucket,source),[]);
  assert.deepEqual(await availableTutorialRenditions(bucket,{id,object_key:'bunny:x'}),[]);
});
test('route checks entitlement before lookup and only signed private keys returned',async()=>{
 const {readFile}=await import('node:fs/promises');
 const code=await readFile(new URL('../server/src/routes/tutorial-storage.ts',import.meta.url),'utf8');
 const route=code.slice(code.indexOf("tutorialStorageRoutes.post('/playback/:id'"));
 assert.ok(route.indexOf('await canReadMedia') < route.indexOf('availableTutorialRenditions'));
 assert.match(route,/signedPlayback\(c.env,\{object_key:selected.objectKey,content_type:'video\/mp4',private:true\}\)/);
 assert.doesNotMatch(route,/object_key:\s*c.req/);
});
