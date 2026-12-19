import { test } from "node:test";
import assert from "node:assert/strict";
import { startPulse } from "../src/lib/typing-pulse.ts";

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};
test("typing is boolean, throttled, refreshed only while writing and cleared on idle", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100000 });
  const calls = [],
    shown = [];
  let stamp = "first",
    changed = 0;
  const pulse = startPulse(
    async (action) => {
      calls.push(action);
      return { typing: [{ display_name: "A", avatar_url: null }], stamp };
    },
    (v) => shown.push(v),
    () => changed++,
  );
  await flush();
  pulse.onTyping("private draft");
  await flush();
  pulse.onTyping("private draft 2");
  await flush();
  assert.deepEqual(calls, [undefined, true]);
  stamp = "new";
  t.mock.timers.tick(1600);
  await flush();
  assert.equal(changed, 1);
  pulse.onTyping("private draft 3");
  t.mock.timers.tick(1600);
  await flush();
  assert.deepEqual(calls, [undefined, true, undefined, true]);
  t.mock.timers.tick(1100);
  await flush();
  assert.equal(calls.at(-1), false);
  assert.equal(shown.length, 1);
  pulse.stop();
  const count = calls.length;
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(count, calls.length);
});
test("an in-flight start is stopped on blur, with no overlapping requests or stale updates", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100000 });
  let finish,
    updated = 0;
  const calls = [];
  const pulse = startPulse(
    (value) => {
      calls.push(value);
      return new Promise((resolve) => (finish = resolve));
    },
    () => updated++,
    () => updated++,
  );
  pulse.onTyping("first");
  pulse.onTyping("second");
  assert.equal(calls.length, 1);
  finish({ typing: [], stamp: "1" });
  await flush();
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(calls, [undefined, true]);
  pulse.stop();
  assert.equal(calls.length, 2);
  finish({ typing: [{ display_name: "A" }], stamp: "2" });
  await flush();
  assert.deepEqual(calls, [undefined, true, false]);
  assert.equal(updated, 1);
});
test("network failure backs off and a new stamp updates an open thread", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 100000 });
  let count = 0,
    change = 0;
  const pulse = startPulse(
    async () => {
      if (++count === 2) throw Error("offline");
      return { typing: [], stamp: String(count) };
    },
    () => {},
    () => change++,
  );
  await flush();
  t.mock.timers.tick(1600);
  await flush();
  assert.equal(count, 2);
  pulse.onTyping("n");
  t.mock.timers.tick(2500);
  await flush();
  assert.equal(count, 2);
  t.mock.timers.tick(500);
  await flush();
  assert.equal(count, 3);
  assert.equal(change, 1);
  pulse.stop();
});
