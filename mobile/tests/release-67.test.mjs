import {test} from "node:test";
import assert from "node:assert/strict";
import {courseStages} from "../src/lib/course-timeline.ts";
import {mergeResults} from "../src/lib/result-merge.ts";
const row=(course_code,grade=null,units=null)=>({course_code,title:course_code,grade,units});
const sheet=(...courses)=>({courses});
test("a past paper timeline preserves topic order and evidence",()=>{
  const stages=courseStages("TOPIC | Basics\nSTEP | Current [1] Q2\n\nTOPIC | Circuits\nSTEP | Loops [1] Q4");
  assert.equal(stages.length,2);
  assert.deepEqual(stages[0].steps,["Current [1] Q2"]);
  assert.deepEqual(courseStages("I need a clearer page."),[]);
});
test("units and grades across shuffled sheets join on course code",()=>{
  const out=mergeResults([sheet(row("MTH 110","A"),row("PHY109","B")),sheet(row("PHY 109",null,2),row("mth-110",null,3))]);
  assert.deepEqual(out.courses.map(r=>[r.grade,r.units]),[["A",3],["B",2]]);
});
test("conflicting units, grades or semesters never silently win",()=>{
  const page=sheet(row("MTH110","A",3));
  assert.throws(()=>mergeResults([page,sheet(row("MTH 110","C"))]),/disagree/);
  assert.throws(()=>mergeResults([page,sheet(row("MTH 110",null,1))]),/disagree/);
  assert.throws(()=>mergeResults([{...page,terms:[{semester:1}]},{...page,terms:[{semester:2}]}]),/different semesters/);
  assert.throws(()=>mergeResults(Array(6).fill(page)),/five sources/);
  assert.equal(mergeResults([sheet(row("MTH110","B")),sheet(row("MTH101",null,3))]).courses[0].units,null);
});
