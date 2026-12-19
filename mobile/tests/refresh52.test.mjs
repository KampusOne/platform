import { test } from "node:test";
import assert from "node:assert/strict";
import { bendPoints, campusDay, trailFocus } from "../src/lib/academic-trail.ts";
import { guide, transcript, supportTopic } from "../src/lib/support-guide.ts";
import { supportRequests } from "../src/lib/support-requests.ts";

const period = (starts_on, ends_on) => ({ starts_on, ends_on });
test("Nigerian academic dates change at midnight in Lagos even when the device is abroad", () => {
  assert.equal(campusDay(Date.parse("2026-12-31T22:59:59Z")), "2026-12-31");
  assert.equal(campusDay(Date.parse("2026-12-31T23:00:00Z")), "2027-01-01");
});
test("The shortest inclusive period wins even when embedded in a semester", () => {
  const dates = [
    period("2026-10-01", "2027-02-12"),
    period("2026-12-18", "2027-01-04"),
    period("2026-12-25", "2026-12-25"),
  ];
  for (const [day, index] of [
    ["2026-12-17", 0],
    ["2026-12-18", 1],
    ["2026-12-25", 2],
    ["2027-01-04", 1],
    ["2027-01-05", 0],
  ]) {
    assert.deepEqual(trailFocus(dates, day), { index, status: "Now" });
  }
});
test("An unscheduled day points to the nearest upcoming or last date without claiming it is current", () => {
  const dates = [period("2027-03-01", "2027-05-15"), period("2026-08-18", "2026-12-01")];
  assert.deepEqual(trailFocus(dates, "2026-01-01"), { status: "Up next", index: 1 });
  assert.deepEqual(trailFocus(dates, "2026-12-17"), { status: "Up next", index: 0 });
  assert.deepEqual(trailFocus(dates, "2027-06-01"), { status: "Last date", index: 0 });
  assert.deepEqual(trailFocus([], "2027-02-01"), { status: "No dates", index: -1 });
});
test("The runner follows the entire lane across the bends at small and large widths", () => {
  for (const span of [162, 234, 305, 474]) {
    const radius = Math.min(50, span * 0.24),
      path = bendPoints(span, radius);
    assert.deepEqual(path[0], { x: 0, y: 0 });
    assert.deepEqual(path.at(-1), { x: span, y: 2 * radius });
    for (let i = 1; i < path.length; i++) {
      assert.ok(path[i].x >= path[i - 1].x && path[i].y >= path[i - 1].y);
      assert.ok(Math.abs(path[i].x + path.at(-i - 1).x - span) < 0.001);
    }
  }
});
test("Support keeps unrelated requests out of Kira and routes complaints and human requests to review", () => {
  assert.match(guide("Explain quantum gravity").answer, /only help with KampusOne/);
  assert.equal(guide("My payment was debited twice").topic, "PAYMENT");
  assert.equal(guide("Alarm stopped working").escalate, false);
  assert.equal(guide("I need a person").escalate, true);
  assert.equal(guide("I was threatened in a message").escalate, true);
  assert.equal(guide("Please review my suspension appeal").escalate, true);
  assert.equal(supportTopic("ROOT"), undefined);
  assert.equal(supportTopic("APPEAL"), "APPEAL");
});
test("A ticket displays the full submitted conversation in order, preserving optional replies", () => {
  const body = transcript([
    { who: "You", text: "My order is late" },
    { who: "Guide", text: "Which order?" },
    { who: "You", text: "Order 15" },
  ]);
  assert.equal(body, "You: My order is late\n\nGuide: Which order?\n\nYou: Order 15");
  const ticket = { id: "9", subject: "Delivery", body, reply: "Checking", status: "OPEN", messages: [] };
  assert.deepEqual(supportRequests({ requests: [ticket, null] }), [ticket]);
});
