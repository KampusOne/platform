import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { typescript as ts } from "./helpers/typescript.mjs";
import * as clock from "../packages/contracts/src/reminder.ts";
const source = readFileSync(new URL("../mobile/src/lib/kira-reminder.ts", import.meta.url), "utf8");
const exports = {};
runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
  {
    exports,
    require: (path) => {
      assert.match(path, /contracts\/src\/reminder$/);
      return clock;
    },
  },
);
const { quickReminder, saveReminder, isAlarmConfirmation } = exports;
const now = Date.parse("2026-12-19T19:41:00+01:00");
const ask = "I'm cooking spaghetti. Remind me when it's like 8:51.";
test("a spoken cooking reminder gets a local time and a useful default label", () => {
  const alarm = quickReminder(ask, now, "Africa/Lagos");
  assert.equal(alarm.label, "Cooking spaghetti");
  assert.equal(alarm.firesAt, "2026-12-19T20:51:00+01:00");
  assert.equal(alarm.time, "20:51");
  assert.equal(alarm.enabled, true);
  assert.equal(quickReminder("Remind me in ten minutes", now, "Asia/Kolkata").time, "00:21");
  assert.equal(
    quickReminder("Remind me at 3:30 pm", now, "America/New_York").firesAt,
    "2026-12-19T15:30:00-05:00",
  );
  for (const q of [
    "Don’t remind me at 9",
    "Tell me how to set an alarm for 3 pm",
    "Translate remind me in 10 minutes",
    "Remind me at 8am every Friday",
  ])
    assert.equal(quickReminder(q, now, "Africa/Lagos"), undefined);
  assert.equal(isAlarmConfirmation("Yes, set it."), true);
  for (const reply of ["yes", "do not set it", "set it for 12", "how do I add the alarm?"])
    assert.equal(isAlarmConfirmation(reply), false);
});
const next = () => quickReminder("Remind me in 15 minutes", Date.now(), "Africa/Lagos");
const row = (alarm) => ({
  id: "saved",
  enabled: true,
  label: alarm.label,
  days: [],
  fires_at: alarm.firesAt,
});
test("a missing receipt is checked against account alarms instead of posting twice", async () => {
  const alarm = next();
  const attempts = new Set();
  let writes = 0;
  const confirm = () =>
    saveReminder(
      alarm,
      async () => (writes ? [row(alarm)] : []),
      async () => {
        writes++;
        throw Error("lost response");
      },
      () => true,
      attempts,
      "first",
    );
  assert.equal((await confirm()).id, "saved");
  assert.equal((await confirm()).preexisting, true);
  assert.equal(writes, 1);
});
test("stale sessions, expired cards, and double taps cannot schedule duplicate reminders", async () => {
  const alarm = next(),
    attempts = new Set();
  let writes = 0;
  const submit = async () => {
    writes++;
    return { id: "one" };
  };
  const confirm = () =>
    saveReminder(
      alarm,
      async () => [],
      submit,
      () => true,
      attempts,
      "same",
    );
  const results = await Promise.allSettled([confirm(), confirm()]);
  assert.equal(writes, 1);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  let current = true;
  await assert.rejects(
    saveReminder(
      alarm,
      async () => {
        current = false;
        return [];
      },
      submit,
      () => current,
      attempts,
      "old",
    ),
    /session/,
  );
  await assert.rejects(
    saveReminder(
      { ...alarm, firesAt: "2020-10-21T20:51:00Z" },
      async () => [],
      submit,
      () => true,
      attempts,
      "expired",
    ),
    /passed/,
  );
  assert.equal(writes, 1);
});
test("a rejected creation can be corrected and retried, an ambiguous one can only be checked", async () => {
  const alarm = next(),
    attempts = new Set();
  let writes = 0;
  const confirm = () =>
    saveReminder(
      alarm,
      async () => [],
      async () => {
        writes++;
        if (writes === 1) throw { status: 409 };
        return {};
      },
      () => true,
      attempts,
      "same",
    );
  await assert.rejects(confirm());
  await assert.rejects(confirm());
  await assert.rejects(confirm(), /No confirmation/);
  assert.equal(writes, 2);
});
