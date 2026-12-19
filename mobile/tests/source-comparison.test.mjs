import {test} from "node:test";
import assert from "node:assert/strict";
import {compareSource} from "../src/lib/source-comparison.ts";
const sentence = "Check the oil level before starting the car and testing the brakes.";
test("overlapping shingles are a single source span, with traceable offsets", () => {
  const draft = "Step one. " + sentence;
  const example = "Workshop notes. " + sentence.toUpperCase();
  const result = compareSource(draft,example);
  assert.equal(result.covered,12);
  assert.equal(result.total,14);
  assert.equal(result.matches.length,1);
  const [m] = result.matches;
  assert.equal(draft.slice(m.start,m.end).toUpperCase(),example.slice(m.sourceStart,m.sourceEnd));
  assert.equal(compareSource(sentence,sentence).percent,100);
});
test("strict comparison matches eight words, no invented score on short documents", () => {
  assert.equal(compareSource("one",sentence).percent,null);
  assert.equal(compareSource("Check the oil level before starting the car each day after breakfast.",sentence).covered,8);
  assert.equal(compareSource("Check the oil level before starting the car each day after breakfast.",sentence,false).covered,0);
});
