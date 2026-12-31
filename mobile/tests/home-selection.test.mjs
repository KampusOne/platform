import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { hookRenderer } from "../../tests/helpers/hook-renderer.mjs";
import { typescript as ts } from "../../tests/helpers/typescript.mjs";
import { linkedAlarmIds } from "../src/lib/alarm-groups.ts";

function component(name, mocks = {}) {
  const fileName = name + ".tsx";
  const source = readFileSync(new URL("../src/components/" + fileName, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  });
  const exports = {};
  const modules = { "react-native": { StyleSheet: { create: (styles) => styles } }, ...mocks };
  runInNewContext(outputText, { exports, Error, require: (id) => modules[id] ?? {} });
  return exports;
}

function selectionHost() {
  const host = hookRenderer();
  const feedback = [];
  const { useBulkSelection } = component("bulk-selection", {
    react: host.react,
    "@/src/lib/haptics": {
      ImpactFeedbackStyle: { Medium: "medium" },
      impactAsync: (style) => feedback.push(style),
      selectionAsync: () => feedback.push("tap"),
    },
  });
  return { feedback, render: (...args) => host.render(() => useBulkSelection(...args)) };
}

test("home and profile share one dashboard link per available role", () => {
  const { dashboardLinks } = component("agent-shortcuts");
  assert.deepEqual(Array.from(dashboardLinks([]),link=>link.role),['VENDOR','TUTOR']);
  const links = dashboardLinks([
    { agent_type: "TUTOR", status: "ACTIVE" },
    { agent_type: "TUTOR", status: "ACTIVE" },
    { agent_type: "VENDOR", status: "PAUSED" },
    { agent_type: "RIDER", status: "ACTIVE" },
  ]);
  assert.deepEqual(
    Array.from(links, (link) => [link.href.pathname, link.href.params.role, link.icon]),
    [
      ["/agent", "VENDOR", "storefront-outline"],
      ["/agent", "TUTOR", "easel-outline"],
      ["/agent", "RIDER", "bicycle-outline"],
    ],
  );
  assert.match(links[0].detail, /paused/i);
  assert.equal(dashboardLinks([{ agent_type: "RIDER", status: "PENDING" }]).some(link=>link.role==="RIDER"), false);
});

test("long press starts selection, taps include linked paper reminders, select all spans groups", async () => {
  const alarms = [
    { id: "personal" },
    { id: "first", exam_id: "exam" },
    { id: "second", exam_id: "exam" },
    { id: "other", exam_id: "different" },
    { id: "class", timetable_entry_id: "class" },
    { id: "event", calendar_event_id: "event" },
  ];
  const ids = alarms.map((a) => a.id);
  const { feedback, render } = selectionHost();
  const calls = [];
  const selection = () =>
    render(
      ids,
      async (rows) => calls.push([...rows]),
      "alarms",
      (id) => linkedAlarmIds(alarms, id),
    );
  selection().start("personal");
  assert.equal(selection().active, true);
  selection().toggle("first");
  assert.deepEqual([...selection().selected], ["personal", "first", "second"]);
  selection().toggle("second");
  assert.deepEqual([...selection().selected], ["personal"]);
  selection().selectAll();
  assert.deepEqual([...selection().checked], ids);
  assert.deepEqual(feedback, ["medium", "tap", "tap", "tap"]);
  selection().selectAll();
  selection().requestDelete();
  assert.equal(selection().confirm, false);
  selection().start("second");
  await selection().deleteSelected();
  assert.deepEqual(calls, []);
  selection().requestDelete();
  const confirmed = selection();
  await Promise.all([confirmed.deleteSelected(), confirmed.deleteSelected()]);
  assert.deepEqual(calls, [["first", "second"]]);
  assert.equal(selection().active, false);
});

test("failed notebook deletion retries only remaining matches and never includes a new match", async () => {
  const { render } = selectionHost();
  let ids = ["biology", "biochemistry"];
  const calls = [];
  async function remove(rows) {
    calls.push([...rows]);
    if (calls.length === 1) {
      ids = ["biochemistry", "biophysics"];
      throw new Error("Could not delete biochemistry");
    }
  }
  const selection = () => render(ids, remove, "notebooks");
  selection().start("biology");
  selection().selectAll();
  selection().requestDelete();
  await selection().deleteSelected();
  assert.equal(selection().confirm, true);
  assert.match(selection().error, /biochemistry/);
  assert.deepEqual([...selection().selected], ["biochemistry"]);
  await selection().deleteSelected();
  assert.deepEqual(calls, [["biology", "biochemistry"], ["biochemistry"]]);
  assert.equal(selection().confirm, false);
  assert.equal(selection().active, false);
});
