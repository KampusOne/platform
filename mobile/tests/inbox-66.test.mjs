import test from "node:test";
import assert from "node:assert/strict";
import { groupThreads, joinedSources } from "../src/lib/inbox-groups.ts";
import { createProjection, groupPreviewId, removedText, saveNotificationPreference } from "../src/lib/inbox-projection.ts";
import { adjustTags,selectTag,mentionSpans } from "../src/lib/mention-ranges.ts";
import { insertTag } from "../src/lib/group-study.ts";
import { viewedSegments,orderedStories } from "../src/lib/story-tray.ts";

const old={id:"thread",display_name:"Fola",status:"ACTIVE",last_message:"old",updated_at:"2026-01-01",unread_count:5};
test("old inbox fetch and out-of-order receipts cannot replace my second message",()=>{
  const session=createProjection();
  session.stage(old.id,"a","hello","2026-01-02",old);
  assert.equal(session.seeds()[0].last_message,"hello");
  const earlier=session.revision();
  session.stage(old.id,"b","how far?","2026-01-03",old);
  session.settle(old.id,"b");
  session.settle(old.id,"a");
  session.reconcile(earlier,()=>true);
  assert.deepEqual(session.apply(old),{...old,updated_at:"2026-01-03",last_message:"how far?",unread_count:0});
  session.reconcile(session.revision(),()=>true);
  assert.equal(session.apply(old),old);
});
test("rejecting a second message restores the first while deleting masks a preview",()=>{
  const session=createProjection();
  session.stage(old.id,"a","hello","2026-01-02",old);
  session.stage(old.id,"b","how far?","2026-01-03",old);
  session.settle(old.id,"a");
  session.settle(old.id,"b",true);
  assert.equal(session.apply(old).last_message,"hello");
  session.stage(old.id,"c",removedText,"2026-01-02",old);
  session.settle(old.id,"c");
  assert.equal(session.apply(old).last_message,removedText);
  session.clear();
  assert.deepEqual(session.seeds(),[]);
});
test("failed source retains only previous memberships, denied and empty sources remove them",()=>{
  const prior=["chat","info","study","COMMUNITY"].map(kind=>({name:"chat",kind,id:kind,state:"joined"}));
  const empty={status:"fulfilled",value:[]};
  const offline={status:"rejected",reason:{status:0}};
  const denied={status:"rejected",reason:{status:403}};
  assert.deepEqual(joinedSources([offline,empty,denied],prior).groups.map(x=>x.kind),["info","study"]);
  const rows=groupThreads(prior.map(row=>({...row,body:removedText,tag_body:"old private body"})),"self");
  for(const item of rows)assert.equal(item.last_message,removedText);
  assert.equal(rows.at(-1).id,groupPreviewId("COMMUNITY","info",true));
});
test("only a chosen occurrence is bold, editing it removes the style",()=>{
  const before="Hi @Kira and @Ki later",cursor=before.indexOf(" later");
  const after=insertTag(before,cursor,"Kira");
  const tags=selectTag(before,after,[],cursor,"Kira");
  assert.deepEqual(mentionSpans(after,tags),[
    {text:"Hi @Kira and ",bold:false},{text:"@Kira",bold:true},{text:" later",bold:false},
  ]);
  const withEmoji="🍊 "+after;
  const moved=adjustTags(after,withEmoji,tags);
  assert.equal(moved[0].start,tags[0].start+3);
  assert.deepEqual(adjustTags(withEmoji,withEmoji.replace("and @Kira","and @Ki"),moved),[]);
  assert.equal(mentionSpans(withEmoji,moved).map(x=>x.text).join(""),withEmoji);
  assert.deepEqual(adjustTags(withEmoji,"",moved),[]);
});
test("own seen state is segment-specific and new segments restore the unread position",()=>{
  const story=(id,author_id,i)=>({id,author_id,seen:false,created_at:new Date(i).toISOString()});
  const input=[story("a","me",4),story("b","Jo",2),story("c","Abel",1)];
  const receipts=new Set(["a","b"]);
  const viewed=orderedStories(viewedSegments(input,receipts),"me");
  assert.deepEqual(viewed.map(g=>g[0].author_id),["me","Abel","Jo"]);
  assert.equal(viewed[0][0].seen,true);
  const refresh=orderedStories(viewedSegments([...input,story("d","me",5),story("e","Jo",6)],receipts),"me");
  assert.deepEqual(refresh.map(g=>g[0].author_id),["me","Jo","Abel"]);
  assert.deepEqual(refresh[0].map(s=>s.seen),[true,false]);
  assert.deepEqual(refresh[1].map(s=>s.seen),[true,false]);
});
test("lost mute response retries the requested value once and never retries after logout or 403",async()=>{
  const attempts=[];
  const save=async(enabled)=>{attempts.push(enabled);if(attempts.length===1)throw {status:504};return {enabled}};
  assert.equal(await saveNotificationPreference(false,save,()=>true),false);
  assert.deepEqual(attempts,[false,false]);
  attempts.length=0;
  await assert.rejects(()=>saveNotificationPreference(true,save,()=>false));
  assert.deepEqual(attempts,[true]);
  await assert.rejects(()=>saveNotificationPreference(false,async()=>({enabled:true}),()=>true));
  await assert.rejects(()=>saveNotificationPreference(false,async()=>{attempts.push(false);throw {status:403}},()=>true));
  assert.deepEqual(attempts,[true,false]);
});
