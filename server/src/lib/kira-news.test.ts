import {describe, expect, it, vi} from 'vitest';
import type {Bindings} from '../types';
import {asksForNews,newsEvidence} from './kira-news';
vi.mock('./school-list',()=>({schoolList:async()=>[{id:"benin",name:"University of Benin",slug:"uniben"}]}));
vi.mock('../noah/news',()=>({feeds:[["Example","https://example.org/education/feed"]],readAll:vi.fn(async()=>({lists:[[
  {title:"UNIBEN publishes new fees",source:"Example",published:new Date().toISOString(),url:"https://example.org/update",summary:"University of Benin fees",readable:true}
]]}))}));
import {readAll} from '../noah/news';
describe("campus news in Kira",()=>{
 it("does not treat normal homework as a news request",async()=>{
   expect(asksForNews("Explain terminal lucidity in simple terms")).toBe(false);
   expect(await newsEvidence({} as Bindings,"Summarise this chapter",null)).toBe("");
   expect(readAll).not.toHaveBeenCalled();
 });
 it("returns dated source links without sending the student's words to a newspaper",async()=>{
   const result=await newsEvidence({} as Bindings,"Is it true UNIBEN has new fees? student ID private123","benin");
   expect(result).toContain("https://example.org/update");
   expect(result).toContain("could not verify");
   expect(JSON.stringify(vi.mocked(readAll).mock.calls)).not.toContain("private123");
 });
});
