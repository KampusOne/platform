import test from "node:test";
import assert from "node:assert/strict";
import { inlineRuns, tableAt, parseBarChart } from "../src/lib/kira-blocks.ts";

test("table consumes full rows and preserves escaped pipes",()=>{
  const rows=tableAt(["|Unit|Purpose|","|:---|---:|","|A|I\\|J|","Next"],0);
  assert.deepEqual(rows,{rows:[["Unit","Purpose"],["A","I|J"]],end:2});
  assert.equal(tableAt(["a|b","---","x|y"],0),undefined);
});
test("math delimiters and chat emphasis are distinct",()=>{
  assert.deepEqual(inlineRuns("**Power** *is* ***P*** = \\(I_1 \\times V_1\\)"),
    ["**Power**"," ","*is*"," ","***P***"," = ","\\(I_1 \\times V_1\\)"]);
  assert.deepEqual(inlineRuns("x_1 and x_2"), ["x_1 and x_2"]);
});
test("bar charts reject unsafe or nonsensical values",()=>{
  const data=value=>JSON.stringify({title:"Meters",items:[{label:"Bus",value}]});
  assert.equal(parseBarChart(data(2))?.items[0].value,2);
  for(const bad of ["script",null,-1,Infinity,{}]) assert.equal(parseBarChart(data(bad)),undefined);
});
