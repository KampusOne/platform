import assert from "node:assert/strict";
import test from "node:test";
import { shortcuts, visibleTools } from "../portal/lib/admin-modules.ts";
import { fillDays, weeklyChange, describeDaily } from "../portal/lib/operations-trends.ts";

const emailOnly = permission => permission === "broadcasts.view";
test("tool search intersects terms, category and current permissions", () => {
  const results = visibleTools(emailOnly, " Campaigns  EMAIL ");
  assert.deepEqual(results.map(group => group.items.map(item => item.href)), [["/admin/broadcasts"]]);
  assert.deepEqual(visibleTools(emailOnly, "Campaigns", "staff"), []);
  assert.deepEqual(visibleTools(() => false), []);
  assert.equal(visibleTools(() => true, "no-such-tool").length, 0);
});
test("revoked, unknown and planned tools cannot yield a live shortcut", () => {
  assert.deepEqual(shortcuts(() => false, ["users", "campaigns"]), []);
  assert.deepEqual(shortcuts(emailOnly, ["users", "nonexistent", "campaigns"]).map(item => item.id), ["campaigns"]);
  assert.deepEqual(shortcuts(() => true, ["email-events", "campaigns"]).map(item => item.id), ["campaigns"]);
  assert.equal(shortcuts(() => true, []).length, 5);
});
test("daily buckets follow Lagos midnight, including at year boundaries", () => {
  const days = fillDays([
    { day: "2026-12-30", count: 7 }, { day: "2026-12-31", count: NaN },
    { day: "2027-01-01", count: 8 }, { day: "2027-01-02", count: 123 }
  ], 4, row => row.count, Date.parse("2026-12-31T23:01:00Z"));
  assert.deepEqual(days, [{x:"2026-12-29",y:0}, {x:"2026-12-30",y:7}, {x:"2026-12-31",y:0}, {x:"2027-01-01",y:8}]);
  assert.deepEqual(describeDaily(days), {peak:days.at(-1), total:15, average:3.8});
  assert.equal(describeDaily([]), null);
  assert.equal(describeDaily([{x:"a", y:0},{x:"b", y:0}]).peak.x,"a");
});
test("week over week excludes the unfinished day and handles an empty prior week", () => {
  const values = Array.from({length:15}, (_, i) => ({x:String(i), y:i===14 ? 8000 : i<7 ? 2 : 3}));
  assert.deepEqual(weeklyChange(values), {previous:14,current:21,change:50});
  assert.equal(weeklyChange(values.slice(1)), null);
  assert.equal(weeklyChange(values.map((v,i) => i<7 ? {...v,y:0}:v)).change, null);
});
