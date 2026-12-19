import test from "node:test";
import assert from "node:assert/strict";
import { fieldHint } from "../src/lib/field-hint.ts";

test("search hints account for the actual measured field and enlarged text",()=>{
  const hint="Search posts or @username";
  assert.equal(fieldHint(hint,340,15),hint);
  assert.equal(fieldHint(hint,135,15),"Search posts");
  assert.equal(fieldHint(hint,135,29),"Search");
  assert.equal(fieldHint(hint,92,25),"Find");
});
test("narrow fields preserve useful examples and never cut a surrogate pair",()=>{
  assert.equal(fieldHint("08012345678 or +2348012345678",158,16),"08012345678");
  assert.ok(!/\uFFFD/.test(fieldHint("📘📘📘📘",52,14)));
  assert.equal(fieldHint("",35,15),"");
});
