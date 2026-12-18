import test from 'node:test';
import assert from 'node:assert/strict';
import { MILESTONE_LADDERS, milestoneProgress, newlyReached } from '../server/src/lib/milestone-ladder.ts';

test('progress reports reached milestones and the distance to the next one', () => {
  const result = milestoneProgress(1240, MILESTONE_LADDERS.users);
  assert.deepEqual(result.reached, [10, 25, 50, 100, 250, 500, 1000]);
  assert.equal(result.next, 2500);
  assert.equal(result.remaining, 1260);
  assert.equal(Math.round(result.progress * 100), 16);
});

test('zero, invalid and beyond-ladder values stay well formed', () => {
  assert.deepEqual(milestoneProgress(0, MILESTONE_LADDERS.users).reached, []);
  assert.equal(milestoneProgress(Number.NaN, MILESTONE_LADDERS.users).value, 0);
  const top = milestoneProgress(2e6, MILESTONE_LADDERS.users);
  assert.equal(top.next, null);
  assert.equal(top.progress, 1);
});

test('only unrecorded thresholds are written, so a milestone is recorded once', () => {
  assert.deepEqual(newlyReached(120, MILESTONE_LADDERS.waitlist, [10, 25]), [50, 100]);
  assert.deepEqual(newlyReached(120, MILESTONE_LADDERS.waitlist, [10, 25, 50, 100]), []);
});
