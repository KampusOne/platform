import test from "node:test";
import assert from "node:assert/strict";
import {
  runnerPath,
  bendPoints,
  trailDestination,
  trailInputs,
  trailProgress,
} from "../src/lib/academic-trail.ts";

test("short drags return gently, a flick or committed drag advances, and both ends are bounded", () => {
  assert.equal(trailDestination(250, 279, 250, 4), 1);
  assert.equal(trailDestination(250, 279, 250, 4, 0.5), 2);
  assert.equal(trailDestination(250, 186, 250, 4), 0);
  assert.equal(trailDestination(250, 611, 250, 4), 2);
  assert.equal(trailDestination(0, -120, 250, 4), 0);
  assert.equal(trailDestination(750, 830, 250, 4), 3);
});
test("the controlled travel waits for release, accelerates, eases to rest and never overshoots", () => {
  const t = (ms) => trailProgress(ms, 1);
  assert.equal(t(55), 0);
  assert.equal(t(535), 0.5);
  assert.equal(t(1015), 1);
  assert.equal(t(2500), 1);
  assert.ok(t(105) < 0.01);
  assert.ok(t(965) > 0.99);
  for (let i = 0; i < 1050; i++) assert.ok(t(i + 1) >= t(i));
  assert.equal(trailProgress(1510, 25), 1);
});
test("every section of the road receives time proportional to distance on narrow and wide screens", () => {
  for (const width of [320, 375, 560]) {
    const span = width - 86,
      r = 50,
      step = 245,
      start = step / 2 - r;
    const points = bendPoints(span, r);
    const x = [0, ...points.map((p) => p.x), span],
      y = [0, ...points.map((p) => p.y + start), step];
    const inputs = trailInputs(x, y, step, step);
    assert.equal(inputs[0], step);
    assert.equal(inputs.at(-1), step * 2);
    const speed = (i) => Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]) / (inputs[i] - inputs[i - 1]);
    for (let i = 2; i < inputs.length; i++) assert.ok(Math.abs(speed(i) - speed(1)) < 1e-8);
  }
});

test("the same runner crosses both lanes continuously, then returns to the exact anchor", () => {
  for (const width of [280, 320, 375, 560]) {
    for (const step of [245, 267, 420]) {
      const { input, horizontal, vertical } = runnerPath(width, step);
      const mid = input.indexOf(step);
      assert.equal(input[0], 0);
      assert.equal(input.at(-1), 2 * step);
      assert.equal(horizontal[0], 0);
      assert.equal(horizontal[mid], width - 86);
      assert.equal(horizontal.at(-1), 0);
      assert.equal(vertical[0], 0);
      assert.equal(vertical[mid], 0);
      assert.equal(vertical.at(-1), 0);
      assert.ok(vertical.some((v) => Math.abs(v) > 15));
      for (let i = 1; i < input.length; i++) {
        assert.ok(input[i] > input[i - 1]);
        assert.ok(horizontal[i] >= 0 && horizontal[i] <= width - 86);
        assert.ok(vertical[i] + input[i] >= vertical[i - 1] + input[i - 1] - 1e-6);
      }
    }
  }
});

import { trailPosition } from "../src/lib/academic-trail.ts";
test("the figure moves between milestones and only reaches a break on its start date", () => {
  const dates = [
    {starts_on:"2026-11-12", ends_on:"2026-12-10"},
    {starts_on:"2026-12-21", ends_on:"2027-01-03"},
    {starts_on:"2027-01-04", ends_on:"2027-03-30"},
  ];
  const at = day => trailPosition(dates,day);
  assert.equal(at("2026-11-01"),0);
  assert.ok(at("2026-12-18") > 0 && at("2026-12-18") < at("2026-12-19"));
  assert.ok(at("2026-12-20") < 1);
  assert.equal(at("2026-12-21"),1);
  assert.equal(at("2026-12-25"),1);
  assert.ok(at("2027-01-02") > 1 && at("2027-01-02") < 2);
  assert.equal(at("2027-01-04"),2);
  dates[0].ends_on="2027-05-31";
  assert.ok(at("2027-01-03") > 1);
  assert.equal(at("2027-05-31"),2);
});
