import test from "node:test";
import assert from "node:assert/strict";
import { notificationData, notificationParent, notificationPath } from "../src/lib/notification-routing.ts";
import { createProjection, inboxReceipt, removedLabel, removedText, adminRemovedText } from "../src/lib/inbox-projection.ts";
import { authorStep, storyAudioFields, knownReplyThread } from "../src/lib/story-tray.ts";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

test("a cold DM tap opens the conversation over the inbox, a post over Feed, a notice over Notifications",()=>{
  for (const [source,parent] of [["/conversation","/messages"],["/post","/(tabs)/feed"],["/notice","/notifications"]]) {
    const raw=notificationData({body:JSON.stringify({path:source+"?id=42&button=Open"})});
    assert.equal(notificationParent(notificationPath(raw.path)), parent);
  }
  assert.equal(notificationParent("/post-preview?id=42"),null);
  assert.equal(notificationParent("/profile-settings?section=school"),null);
});

test("pending texts do not inherit prior read ticks and received messages never show delivery ticks",()=>{
  const row={last_sender_id:"me",last_read_at:"2026-12-31T15:30:00Z"};
  const projection=createProjection();
  assert.equal(inboxReceipt(row,"me"),"read");
  assert.equal(inboxReceipt(row,"you"),null);
  projection.stage("thread","m2","Hello","now");
  assert.equal(inboxReceipt(row,"me",projection.current("thread")),"pending");
  projection.settle("thread","m2");
  assert.equal(inboxReceipt(row,"me",projection.current("thread")),"sent");
  projection.stage("thread","delete:m2",removedText,"now");
  assert.equal(inboxReceipt(row,"me",projection.current("thread")),null);
});

test("both circle and legacy removal records show the admin label without redisplaying private text",()=>{
  assert.equal(removedLabel({body:"",by_admin:true}),adminRemovedText);
  assert.equal(removedLabel({body:adminRemovedText}),adminRemovedText);
  assert.equal(removedLabel({body:"old message",by_admin:false}),removedText);
});

test("swipe right advances to the next person, left goes back, taps and vertical drags stay put",()=>{
  assert.equal(authorStep(92,6),1);
  assert.equal(authorStep(-68,-5),-1);
  assert.equal(authorStep(9,0),0);
  assert.equal(authorStep(100,110),0);
});

test("publishing uses the licensed track ID and offset without leaking audio URLs",()=>{
  const track={id:"a",url:"private",artist:"Artist",startMs:5000};
  assert.deepEqual(storyAudioFields(track),{songId:"a",songStartMs:5000});
  assert.deepEqual(storyAudioFields({...track,legacy:true}),{musicId:"a"});
  assert.deepEqual(storyAudioFields({id:"a"}),{songId:"a"});
  assert.deepEqual(storyAudioFields("walk"),{soundtrack:"walk"});
  assert.deepEqual(storyAudioFields(null),{});
});

test("instant story reply reuses only a previously accepted thread with the exact author",()=>{
  const thread={id:"1",user_id:"peer",status:"ACCEPTED"};
  assert.equal(knownReplyThread([thread],"peer"),thread);
  assert.equal(knownReplyThread([thread],"somebody else"),undefined);
  assert.equal(knownReplyThread([{...thread,status:"REQUESTED"}],"peer"),undefined);
});

test("one live connection accepts chat, typing, direct calls and the existing Padi inbox",async()=>{
  // Native type stripping alone cannot load the constructor parameter properties.
  const code=readFileSync(new URL("../src/lib/live-connection.ts",import.meta.url),"utf8");
  const {LiveConnection}=await import("data:text/javascript,"+encodeURIComponent(stripTypeScriptTypes(code,{mode:"transform"})));
  const socket={close(){}}, changes=[], typing=[];
  const connection=new LiveConnection(async()=>({ticket:"ticket",url:"wss://example.org/live",expiresAt:Date.now()+10000}),
    ()=>socket,()=>{},paths=>changes.push(paths),()=>{});
  connection.onTyping=id=>typing.push(id);
  connection.setAvailable(true);
  await new Promise(resolve=>setTimeout(resolve,0));
  try {
    const receive=data=>socket.onmessage({data:JSON.stringify(data)});
    socket.onopen();
    receive({type:"ready",sequence:0});
    const room="abcb45d2-2042-48ce-b612-788572889278";
    const prefixes=["/v1/voice","/v1/campus/padi-messages","/v1/messages/threads/"+room];
    receive({type:"change",sequence:1,prefixes});
    receive({type:"change",sequence:2,prefixes:["/v1/admin"]});
    receive({type:"typing",room});
    receive({type:"typing",room:"invalid"});
    assert.deepEqual(changes,[prefixes]);
    assert.deepEqual(typing,[room]);
  } finally {connection.stop();}
});
