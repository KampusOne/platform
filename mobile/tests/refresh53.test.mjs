import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import ts from "typescript";
import * as plan from "../src/lib/alarm-import-plan.ts";
import {
  introduction,
  validRoom,
  privateIntro,
  profileReady,
  stagePadi,
  readPadiDraft,
  discardPadi,
} from "../src/lib/padi.ts";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const sample = [
  { id: "first", title: "Circuits", day_of_week: 2, starts_at: "10:00", venue: "A" },
  { id: "second", title: "Statics", day_of_week: 1, starts_at: "11:00", venue: "B" },
];
test("timetable edits, not display order or reminder toggles, invalidate alarm selection", () => {
  const signature = plan.classSignature(sample);
  assert.equal(
    signature,
    plan.classSignature([...sample].reverse().map((r) => ({ ...r, reminder_enabled: true }))),
  );
  for (const key of [
    "starts_at",
    "ends_at",
    "day_of_week",
    "title",
    "venue",
    "lecturer",
    "course_code",
    "occurs_on",
  ]) {
    assert.notEqual(signature, plan.classSignature([sample[0], { ...sample[1], [key]: "changed" }]));
  }
  assert.notEqual(signature, plan.classSignature(sample.slice(1)));
  assert.notEqual(signature, plan.classSignature([...sample, { ...sample[1], id: "third" }]));
});
test("empty, stale and oversize class selections cannot clear existing alarms", () => {
  assert.deepEqual(plan.classImportIds(sample, ["first", "first"]), ["first"]);
  for (const ids of [[], ["missing"], ["first", "missing"]])
    assert.throws(() => plan.classImportIds(sample, ids));
  assert.throws(() =>
    plan.classImportIds(Array.from({ length: 101 }, (_, i) => ({ ...sample[0], id: "id" + i }))),
  );
});
test("class verification rejects missing, repeated and leftover class links", () => {
  const one = { timetable_entry_id: "first" },
    two = { timetable_entry_id: "second" };
  for (const alarms of [[], [one], [one, one], [two, two], [one, two, { timetable_entry_id: "obsolete" }]])
    assert.equal(plan.verifyClassAlarms(["first", "second"], alarms), false);
  assert.equal(
    plan.verifyClassAlarms(["first", "second"], [one, two, { id: "personal" }, { exam_id: "exam" }]),
    true,
  );
});
function exercise() {
  const records = new Map(),
    posts = [],
    synced = [],
    hardware = [{ id: "personal" }, { exam_id: "exam" }];
  const state = {
    revision: 0,
    rows: [...sample],
    alarms: hardware.concat({ timetable_entry_id: "old" }),
    partial: false,
  };
  const modules = {
    "@react-native-async-storage/async-storage": {
      __esModule: true,
      default: { getItem: async (k) => records.get(k) ?? null, setItem: async (k, v) => records.set(k, v) },
    },
    "expo-crypto": {
      CryptoDigestAlgorithm: { SHA256: "sha256" },
      digestStringAsync: async (a, b) => createHash(a).update(b).digest("hex"),
    },
    "./alarm-import-plan": plan,
    "./device-cache": { getDeviceCacheRevision: () => state.revision },
    "./alarms": {
      normalizeAlarms: (a) => a,
      syncAlarms: async (list) => {
        synced.push(list);
        return true;
      },
    },
    "./api": {
      api: async (path, options) => {
        if (path === "/v1/student/timetable") {
          assert.equal(options.cache, "no-store");
          return { entries: state.rows };
        }
        if (path === "/v1/learning/alarms") {
          assert.equal(options.cache, "no-store");
          return { alarms: state.alarms };
        }
        assert.equal(path, "/v1/notifications/alarms/import-timetable");
        assert.equal(options.method, "POST");
        const body = JSON.parse(options.body);
        posts.push(body);
        const ids = state.partial ? body.entryIds.slice(1) : body.entryIds;
        state.alarms = hardware.concat(
          [{ enabled: false, timetable_entry_id: "old" }],
          ids.map((timetable_entry_id) => ({ timetable_entry_id })),
        );
        return { imported: ids.length };
      },
    },
  };
  const code = ts.transpileModule(read("src/lib/alarm-refresh.ts"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports = {};
  runInNewContext(code, { exports, require: (name) => modules[name] });
  return { ...exports, records, posts, synced, state };
}
test("reimport twice uses the same replacement operation and syncs personal and exam alarms", async () => {
  const h = exercise();
  for (let i = 0; i < 2; i++) {
    const { alarms, imported } = await h.replaceClasses("A");
    assert.equal(alarms.length, 4);
    assert.equal(imported, 2);
    assert.ok(alarms[0].id === "personal" && alarms[1].exam_id === "exam");
    assert.deepEqual(h.posts[i], { entryIds: ["first", "second"], reminderMinutes: 15 });
    assert.equal(h.synced[i], alarms);
  }
  const result = await h.replaceClasses("A", ["second"]);
  assert.equal(result.alarms.length, 3);
  assert.equal(result.alarms[2].timetable_entry_id, "second");
});
test("prompt is per account, recognises delete, resets on success and remembers skip", async () => {
  const h = exercise();
  await h.replaceClasses("A");
  assert.equal(await h.scheduleChange("A", true), null);
  h.state.rows.pop();
  assert.equal((await h.scheduleChange("A", true)).count, 1);
  assert.equal(await h.scheduleChange("B", true), null);
  await h.replaceClasses("A");
  assert.equal(await h.scheduleChange("A", true), null);
  await h.markTimetableChanged("A");
  const prompt = await h.scheduleChange("A", false);
  assert.equal(prompt.count, 1);
  await h.rememberSchedule("A", prompt.stamp);
  assert.equal(await h.scheduleChange("A", true), null);
  for (const value of h.records.values()) assert.match(value, /^[0-9a-f]{64}$/);
});
test("no writes after an account switch, no success for a partial receipt", async () => {
  const h = exercise();
  const pending = h.replaceClasses("A");
  h.state.revision++;
  await assert.rejects(pending, /Account changed/);
  assert.equal(h.posts.length, 0);
  h.state.partial = true;
  await assert.rejects(h.replaceClasses("B"), /check which classes/);
  assert.equal(h.synced.length + h.records.size, 0);
});
test("student calendar and alarm chooser have no editor, import or automatic follow-up path", () => {
  assert.doesNotMatch(read("app/academic-calendar.tsx"), /calendar-editor|\/import|\/dates|ToolField/);
  assert.doesNotMatch(read("app/timetable-import.tsx"), /\/v1\/calendar\/import|Remove event/);
  assert.doesNotMatch(read("app/alarm-import.tsx"), /\/v1\/calendar|CalendarEntry/);
  for (const p of [
    "src/lib/alarms.ts",
    "src/components/alarm-sync.tsx",
    "app/alarm-ring.tsx",
    "plugins/kampus-alarms/KampusAlarmActivity.java",
  ])
    assert.doesNotMatch(read(p), /class-alarm-day|exam-awareness|shouldOfferClassAlarmChoice/);
});
const person = {
  name: "Amaka Eze",
  hobbies: "reading",
  age: "19",
  religion: "private-faith",
  tribe: "private-tribe",
  selfie: "data:image/jpeg;base64,dGVzdA==",
  dislikes: "smoke",
};
test("Padi validates private intro and excludes sensitive fields in message templates and posts", () => {
  assert.ok(profileReady(person));
  assert.ok(!profileReady({ ...person, selfie: "https://example.com" }));
  assert.ok(!profileReady({ ...person, age: "0" }));
  const room={area:"West gate",description:"Shared studio",price:"",free:true,photos:["1","2","3","4","5"]};
  assert.ok(validRoom(room));
  assert.ok(!validRoom({...room,free:false}));
  assert.ok(!validRoom({...room,photos:["1","2","3","4","4"]}));
  assert.doesNotMatch(JSON.stringify(introduction(person)),/Eze|private-|data:/);
  assert.doesNotMatch(privateIntro(person,true),/Eze|private-|data:|19/);
  assert.doesNotMatch(read("app/padi.tsx"),/student\/feed|\/compose|#Padi/);
});
test("Padi handoff cannot cross threads, account, or composer, and expires when consumed", () => {
  stagePadi("u", "token", "t", "hello");
  assert.equal(readPadiDraft("u", "token", "t"), "hello");
  assert.equal(readPadiDraft("x", "token", "t"), "");
  assert.equal(readPadiDraft("u", "token", "post"), "");
  assert.equal(readPadiDraft("u", "fake", "t"), "");
  discardPadi("token");
  assert.equal(readPadiDraft("u", "token", "t"), "");
});

test("a disabled, unselected database link is retired without hiding active leftovers or personal alarms", () => {
  const off = { id: "off", enabled: false };
  const enabled = { timetable_entry_id: "missed", enabled: true };
  const selected = { timetable_entry_id: "keep", enabled: false };
  const items = plan.retainedAlarms(
    [off, enabled, selected, { timetable_entry_id: "old", enabled: false }],
    ["keep"],
  );
  assert.deepEqual(items, [off, enabled, selected]);
  assert.equal(plan.verifyClassAlarms(["keep"], items), false);
});
