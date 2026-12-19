import * as studyScan from "../mobile/src/lib/study-scan.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { randomUUID } from "node:crypto";
import { typescript as ts } from "./helpers/typescript.mjs";
import { hookRenderer } from "./helpers/hook-renderer.mjs";

const code = ts.transpileModule(
  readFileSync(new URL("../mobile/src/components/result-scan.tsx", import.meta.url), "utf8"),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  },
).outputText;
const jsx = (type, props) => ({ type, props });
const settle = () => new Promise((resolve) => setImmediate(resolve));
function photoSheet() {
  let revision = 1,
    finish;
  const host = hookRenderer(),
    calls = [],
    draft = [],
    removed = [];
  const dependencies = {
    react: host.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@/src/components/responsive-input":{ResponsiveInput:"TextInput"},
    "react-native": {
      Animated: { Value: class {} },
      View: "View",
      Text: "Text",
      Image: "Image",
      Pressable: "Pressable",
      TextInput: "TextInput",
      Platform: { OS: "android" },
    },
    "expo-crypto": { randomUUID },
    "expo-file-system": {
      File: class {
        constructor(uri) {
          this.uri = uri;
        }
        delete() {
          removed.push(this.uri);
        }
      },
    },
    "expo-image-picker": {
      launchImageLibraryAsync: async () => ({
        canceled: false,
        assets: [{ uri: "local.jpg", width: 3000, height: 1600 }],
      }),
    },
    "expo-image-manipulator": {
      SaveFormat: { JPEG: "jpeg" },
      ImageManipulator: {
        manipulate: () => ({
          resize() {},
          release() {},
          renderAsync: async () => ({
            release() {},
            saveAsync: async () => ({ uri: "temporary.jpg", base64: "/9j/example" }),
          }),
        }),
      },
    },
    "./grade-book": { Action: "Action", Sheet: "Sheet", useGradeStyles: () => ({ theme: {}, styles: {} }) },
    "./skeleton": { SkeletonBlock: "SkeletonBlock" },
    "@/src/lib/device-ocr": {
      deviceOcrAvailable: () => true,
      readDeviceText: async () => "EEE211 Circuits 3 B\nMTH 201 Calculus 2 A",
    },
    "@/src/lib/study-scan": studyScan,
    "./product-ui": { useReducedMotionPreference: () => true },
    "@/src/lib/request-deadline": { withRequestDeadline: async (fn) => fn() },
    "@/src/lib/device-cache": { getDeviceCacheRevision: () => revision },
    "@/src/lib/grade-record": { termLabel: () => "2026/2027" },
    "@/src/lib/api": {
      api: (path, { body, signal }) => {
        calls.push({ path, input: JSON.parse(body), signal });
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    },
  };
  const exports = {};
  runInNewContext(code, {
    AbortController,
    exports,
    module: { exports },
    require: (name) => dependencies[name],
  });
  const render = () =>
    host.render(() =>
      exports.ResultScan({
        semester: {},
        close: host.unmount,
        onRead: (courses, row) => draft.push({ courses, row }),
      }),
    );
  const nodes = (node) =>
    Array.isArray(node)
      ? node.flatMap(nodes)
      : node && node.props
        ? [node, ...nodes(node.props.children)]
        : [];
  const find = (label) =>
    nodes(render()).find((n) =>
      [n.props.label, n.props.accessibilityLabel, n.props.children?.props?.children].includes(label),
    )?.props;
  return {
    find,
    calls,
    removed,
    draft,
    logout: () => revision++,
    close: () => render().props.close(),
    finish: (row) => finish({ row, courses: [{ course_code: "GET205", grade: "A", units: 2 }] }),
  };
}

test("class list requires a serial before sending, ignores duplicate taps and returns only an editable draft", async () => {
  const sheet = photoSheet();
  sheet.find("Gallery").onPress();
  await settle();
  sheet.find("Class list").onPress();
  assert.equal(sheet.find("Send to Kira").disabled, true);
  assert.equal(sheet.calls.length, 0);
  sheet.find("Result serial number").onChangeText("No. 64");
  const send = sheet.find("Send to Kira");
  assert.equal(send.disabled, false);
  send.onPress();
  send.onPress();
  await settle();
  assert.equal(sheet.calls.length, 1);
  assert.equal(sheet.calls[0].path, "/v1/learning/grade-plans/scan");
  assert.equal(sheet.calls[0].input.row, 64);
  assert.equal(sheet.calls[0].input.consent, true);
  assert.deepEqual(sheet.removed, ["temporary.jpg"]);
  sheet.finish(64);
  await settle();
  assert.equal(sheet.draft[0].row, 64);
  assert.equal(sheet.draft[0].courses[0].grade, "A");
  assert.equal(sheet.calls.length, 1);
});
test("a late result is ignored after cancellation or a session change", async () => {
  for (const action of ["close", "logout"]) {
    const sheet = photoSheet();
    sheet.find("Gallery").onPress();
    await settle();
    sheet.find("Send to Kira").onPress();
    await settle();
    assert.equal(sheet.calls[0].input.row, null);
    sheet[action]();
    if (action === "close") assert.equal(sheet.calls[0].signal.aborted, true);
    sheet.finish(null);
    await settle();
    assert.equal(sheet.draft.length, 0);
  }
});

test("local result review needs an explicit tap and does not silently skip unmatched grades", async () => {
  const sheet = photoSheet();
  sheet.find("Gallery").onPress();
  await settle();
  sheet.find("Read on this phone").onPress();
  await settle();
  assert.equal(sheet.draft.length, 0);
  assert.equal(sheet.find("Send to Kira"), undefined);
  const field = sheet.find("Scanned result text");
  field.onChangeText(field.value + "\nECP 281 Computing 75%");
  assert.equal(sheet.find("Review courses").disabled, true);
  field.onChangeText(field.value);
  sheet.find("Review courses").onPress();
  assert.equal(sheet.draft[0].courses.length, 2);
  assert.equal(sheet.draft[0].courses[1].course_code, "MTH201");
  assert.equal(sheet.calls.length, 0);
});
test("a class list cannot be parsed as a personal record", async () => {
  const sheet = photoSheet();
  sheet.find("Gallery").onPress();
  await settle();
  sheet.find("Class list").onPress();
  assert.equal(sheet.find("Read on this phone"), undefined);
});
