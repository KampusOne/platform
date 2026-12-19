import { encodeBase64 } from "../src/lib/encode-bytes.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { inboxGroupsFromSources, groupThreads, inboxDay, isUpwardDrag } from "../src/lib/inbox-groups.ts";
import { noteDocument, noteLines, plainNote } from "../src/lib/notebook-document.ts";
import { gifNames, reactionGif } from "../src/lib/chat-gifs.ts";

test("Only joined chats, study and info groups are included in the inbox", () => {
  const items = groupThreads([
    {id:"a",kind:"info",name:"Class",state:"joined",author:"other",created_at:"2026-10-09"},
    {id:"b",kind:"study",name:"Study",state:"joined"},
    {id:"c",kind:"chat",name:"Chat",state:"pending"},
    {id:"d",kind:"CLASS",name:"Cohort",joined_at:"2026-10-09"},
    {id:"e",kind:"chat",name:"Team",state:"joined",author:"me",created_at:"2026-10-09"},
    {id:"f",kind:"STUDY_GROUP",name:"Unjoined"}
  ],"me");
  assert.deepEqual(items.map(i=>i.display_name),["Class","Study","Cohort","Team"]);
  assert.deepEqual(items.map(i=>i.unread_count), [1,0,0,0]);
});

test("Inbox greeting uses campus midnight and an upward gesture independent of list height", () => {
  assert.equal(inboxDay(Date.parse("2026-01-03T22:59:59Z")), "2026-01-03");
  assert.equal(inboxDay(Date.parse("2026-01-03T23:00:00Z")), "2026-01-04");
  assert.equal(isUpwardDrag(-5,-20),true);
  assert.equal(isUpwardDrag(40,-20),false);
  assert.equal(isUpwardDrag(0,40),false);
});

test("Saved notes render rich headings, bold, italic and escaped literal syntax", () => {
  const body = "## **Bold** and *italic*\n***both*** and 2 \\* 3";
  assert.equal(plainNote(body),"Bold and italic\nboth and 2 * 3");
  assert.deepEqual(noteLines(body)[1].spans[0],{text:"both",bold:true,italic:true});
  assert.match(noteDocument(body,false), /<h2><b>Bold<\/b> and <i>italic<\/i><\/h2>/);
  assert.doesNotMatch(noteDocument('</div><script>alert(1)</script>',false), /<script>alert/);
});

test("Reaction pack has three valid GIF89a streams with distinct images and loop metadata", () => {
  assert.equal(gifNames.length,3);
  const files = gifNames.map(name=>Buffer.from(reactionGif(name)).toString("latin1"));
  assert.equal(new Set(files).size,3);
  files.forEach(file=>{
    assert.match(file,/^GIF89a/);
    assert.match(file,/NETSCAPE2.0/);
    assert.equal(file.split("\x21\xf9\x04").length-1,12);
    assert.equal(file.at(-1),";");
  });
});

test("Android GIF and report encoding preserves exact bytes across buffer boundaries", () => {
  for (const length of [0,1,2,3,4,8190,8191,8192,200001]) {
    const bytes = Uint8Array.from({length}, (_,i) => (i*211) % 256);
    assert.equal(encodeBase64(bytes),Buffer.from(bytes).toString("base64"));
  }
});


test("The inbox keeps valid groups when another source is incomplete", () => {
  const group = {id:"a", kind:"study", name:"Design", state:"joined"};
  const result = inboxGroupsFromSources([
    {status:"fulfilled", value:undefined},
    {status:"fulfilled", value:[null, group, {}]},
    {status:"rejected", reason:new Error("Offline")},
  ]);
  assert.equal(result.error, true);
  assert.deepEqual(groupThreads(result.groups, "me").map(row => row.display_name), ["Design"]);
  assert.deepEqual(inboxGroupsFromSources([{status:"fulfilled", value:[]}]), {groups:[], error:false});
});
