import {test} from "node:test";
import assert from "node:assert/strict";
import {classPhase,occursOn,shiftDate,weekOf} from "../mobile/src/lib/timetable-dates.ts";
import {campusNow} from "../mobile/src/lib/home-day.ts";
import {initialSearch,searchAcross,discoveryPath,searchTerm,emptySearchFilters} from "../mobile/src/lib/discovery.ts";
import {followingPage,followedAccounts,followedPosts} from "../mobile/src/lib/following-feed.ts";

test("only the current class is live, with an exclusive end at the exact WAT minute",()=>{
  const now=campusNow(new Date("2026-12-16T14:00:00Z"));
  const block={starts_at:"15:00",ends_at:"17:00"};
  assert.equal(classPhase(block,now.date,now),"live");
  assert.equal(classPhase(block,now.date,{...now,time:"17:00"}),"past");
  assert.equal(classPhase(block,now.date,{...now,time:"14:59"}),"upcoming");
  assert.equal(classPhase(block,"2026-12-09",now),"past");
  assert.equal(classPhase(block,"2026-12-23",now),"upcoming");
});

test("weeks and months cross year and leap boundaries without repeating one-time classes",()=>{
  assert.equal(weekOf("2027-01-02")[0],"2026-12-27");
  assert.equal(shiftDate("2028-01-31",0,1),"2028-02-29");
  assert.equal(shiftDate("2026-12-31",1),"2027-01-01");
  assert.ok(occursOn({day_of_week:3},"2026-12-23"));
  assert.ok(!occursOn({day_of_week:3,occurs_on:"2026-12-16"},"2026-12-23"));
});

test("All keeps the @ prefix for profile search and includes posts, replies and media",async()=>{
  const paths=[];
  const page=await searchAcross(initialSearch("ALL"),async({source})=>{
    const path=new URL(discoveryPath(searchTerm("@ade",source),source,emptySearchFilters),"https://example.org");
    paths.push(path.searchParams.get("tab")+":"+path.searchParams.get("q"));
    if(source==="PEOPLE")return {ready:true,results:[{kind:"PERSON",id:"1"}],nextCursor:"people-next"};
    return {ready:true,results:[{kind:"POST",id:"2",post:{media:[{}]}},{kind:"REPLY",id:"3"}],nextCursor:null};
  });
  assert.deepEqual(paths,["PEOPLE:@ade","TOP:ade"]);
  assert.deepEqual(page.results.map(row=>row.kind),["PERSON","POST","REPLY"]);
  assert.deepEqual(page.next,[{source:"PEOPLE",cursor:"people-next"}]);
});

test("partial search results keep the failed source available to retry",async()=>{
  const page=await searchAcross(initialSearch("ALL"),async({source})=>{
    if(source==="TOP")throw new Error("Offline");
    return {ready:true,results:[{kind:"PERSON",id:"1"}],nextCursor:null};
  });
  assert.equal(page.results.length,1);
  assert.match(page.warning,/posts/);
  assert.deepEqual(page.next,[{source:"TOP"}]);
  await assert.rejects(searchAcross(initialSearch("ALL"),async()=>{throw new Error("Offline")}),/Offline/);
});

test("Following checks later pages, matches both authors and reposts and preserves the feed cursor",async()=>{
  const users=await followedAccounts("me",async path=>path.includes("cursor")?{people:[{user_id:"b"}]}:{people:[{user_id:"a"}],nextCursor:"two"});
  let calls=0;
  const page=await followingPage("/feed?limit=40",users,null,async()=>{
    calls++;
    return {posts:calls===2?[{id:"2",source_user_id:"b"},{id:"3",repost_by:{user_id:"a"}}]:[{id:"1",source_user_id:"c"}],nextCursor:String(calls)};
  });
  assert.deepEqual(page.posts.map(post=>post.id),["2","3"]);
  assert.equal(page.nextCursor,"3");
});

test("Following takes one request where the server filters, and says when it does not",async()=>{
  const asked=[];
  const page=await followedPosts("/feed?limit=40",null,async path=>{asked.push(path);return {posts:[{id:"1"}],nextCursor:"a|b",following:true};});
  assert.deepEqual(page.posts.map(post=>post.id),["1"]);
  await followedPosts("/feed?limit=40",page.nextCursor,async path=>{asked.push(path);return {posts:[],nextCursor:null,following:true};});
  assert.deepEqual(asked,["/feed?limit=40&following=1","/feed?limit=40&following=1&cursor=a%7Cb"]);
  assert.equal(await followedPosts("/feed?limit=40",null,async()=>({posts:[{id:"everybody"}],nextCursor:null})),null);
});
