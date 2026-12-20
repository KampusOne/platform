import test from "node:test";
import assert from "node:assert/strict";
import { consumeKiraPlayback, issueKiraPlayback, kiraPlayIntent } from "../mobile/src/lib/kira-play-intent.ts";

const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const [first, second] = ids.map((id,i)=>({ id, kind: "material", title: i ? "Digital Logic" : "Circuits", path: "/learning-preview?id=" + id }));
test("resolves playback against the latest verified material cards", ()=>{
  assert.deepEqual(kiraPlayIntent("Kira, play the second tutorial", [first, second]),{kind:"open",id:second.id,title:second.title});
  assert.deepEqual(kiraPlayIntent("Abeg play Digital Logic", [first, second]),{kind:"open",id:second.id,title:second.title});
});
test("clarifies unresolved references and ignores unreliable links and quoted or instructional text", ()=>{
  assert.deepEqual(kiraPlayIntent("play that one", [first, second]),{kind:"choose"});
  assert.deepEqual(kiraPlayIntent("play the first tutorial", [{...first,path:"https://example.invalid"}]),{kind:"choose"});
  assert.equal(kiraPlayIntent("How do I play the first tutorial?", [first]),undefined);
  assert.equal(kiraPlayIntent("Don't play the first tutorial", [first]),undefined);
  assert.equal(kiraPlayIntent("Play a tutorial on Ohm's law", []),undefined);
});

test("playback authorization is account and resource scoped, expires, and is consumed once", ()=>{
  const token = "33333333-3333-4333-8333-333333333333";
  assert.equal(consumeKiraPlayback("a",first.id,token,0),false);
  assert.equal(issueKiraPlayback("a",first.id,token,0),token);
  assert.equal(consumeKiraPlayback("b",first.id,token,1),false);
  assert.equal(consumeKiraPlayback("a",second.id,token,1),false);
  assert.equal(consumeKiraPlayback("a",first.id,token,1),true);
  assert.equal(consumeKiraPlayback("a",first.id,token,1),false);
  issueKiraPlayback("a",first.id,token,0);
  assert.equal(consumeKiraPlayback("a",first.id,token,30_000),false);
});
