import * as resultMerge from "../mobile/src/lib/result-merge.ts";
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
function photoSheet({ pdfType = "application/pdf", localText = "" } = {}) {
  let revision = 1,
    finish;
  const host = hookRenderer(),
    calls = [],
    draft = [],
    removed = [];
  const dependencies = {
    react: host.react,
    "@expo/vector-icons":{Ionicons:"Icon"},
    "expo-document-picker":{getDocumentAsync:async()=>({canceled:false,assets:[{uri:"local.pdf",name:pdfType==="application/pdf"?"result.pdf":"photo.png",mimeType:pdfType}]})},
    "@/src/lib/document-read-session":{localPdfLimit:24000000,readLocalDocument:async()=>({text:"MTH 110 | ALGEBRA | 3 | B"})},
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
    "@/src/components/responsive-input": {ResponsiveInput:"TextInput"},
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
      readDeviceText: async () => localText,
    },
    "@/src/lib/study-scan": studyScan,
    "@/src/lib/result-merge":resultMerge,
    "@/src/auth/auth-context": { useAuth: () => ({ user: { id: "student" } }) },
    "@/src/lib/uploads": {
      pickAttachment: async () => ({ uri: "local.pdf", name: "result.pdf", type: pdfType }),
      uploadAttachment: async (file, owner) => ({ ...file, mediaId: owner, sourceText: "MTH 110 | ALGEBRA | 3 | B" }),
    },
    "./product-ui": { useReducedMotionPreference: () => true },
    "@/src/lib/request-deadline": { withRequestDeadline: async (fn) => fn() },
    "@/src/lib/device-cache": { getDeviceCacheRevision: () => revision, onDeviceCacheReset: () => () => {} },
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
    finish: (row, more = {}) => finish({ row, courses: [{ course_code: "GET205", grade: "A", units: 2 }], ...more }),
    text: () => nodes(render()).flatMap((n) => [n.props.children].flat(9)).filter((value) => ["string", "number"].includes(typeof value)).join(" "),
  };
}

test("class list requires a serial before sending, ignores duplicate taps and returns only an editable draft", async () => {
  const sheet = photoSheet();
  sheet.find("Gallery").onPress();
  await settle();
  sheet.find("Class list").onPress();
  assert.equal(sheet.find("Calculate CGPA").disabled, true);
  assert.equal(sheet.calls.length, 0);
  sheet.find("Result serial number").onChangeText("No. 64");
  const send = sheet.find("Calculate CGPA");
  assert.equal(send.disabled, false);
  send.onPress();
  send.onPress();
  await settle();
  assert.equal(sheet.calls.length, 1);
  assert.equal(sheet.calls[0].path, "/v1/learning/grade-plans/scan");
  assert.equal(sheet.calls[0].input.row, 64);
  assert.equal(sheet.calls[0].input.consent, true);
  // The local grid crop and the separate resized image for the online reader are both temporary.
  assert.deepEqual(sheet.removed, ["temporary.jpg","temporary.jpg"]);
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
    sheet.find("Calculate CGPA").onPress();
    await settle();
    assert.equal(sheet.calls[0].input.row, null);
    sheet[action]();
    if (action === "close") assert.equal(sheet.calls[0].signal.aborted, true);
    sheet.finish(null);
    await settle();
    assert.equal(sheet.draft.length, 0);
  }
});

test("pasted results wait for the calculation button and produce a review draft", async () => {
  const sheet=photoSheet();
  sheet.find("Paste your results").onChangeText("MTH 110 | 3 | B");
  await settle();
  assert.equal(sheet.calls.length,0);
  sheet.find("Calculate CGPA").onPress();
  await settle();
  assert.equal(sheet.calls[0].path,"/v1/learning/grade-plans/read");
  assert.equal(sheet.calls[0].input.text,"MTH 110 | 3 | B");
  sheet.finish(null);
  await settle();
  assert.equal(sheet.draft[0].courses.length,1);
});
test("a class list cannot be parsed as a personal record", async () => {
  const sheet = photoSheet();
  sheet.find("Gallery").onPress();
  await settle();
  sheet.find("Class list").onPress();
  assert.equal(sheet.find("Read on this phone"), undefined);
});
const semesters = {
  terms: [
    { session: "2022/2023", semester: 1, level: 100, courses: [{ code: "MTH 110", title: "ALGEBRA", units: 3, grade: "B" }, { code: "AUD 100", title: "AUDIT", units: 0, grade: "A" }] },
    { session: "2022/2023", semester: 2, level: 100, courses: [{ code: "MTH 125", title: "", units: 3, grade: "C" }] },
  ],
  averages: { terms: [{ units: 3, points: 12, average: 4 }, { units: 3, points: 9, average: 3 }], total: { units: 6, points: 21, average: 3.5 }, missing: [] },
};
test("a page with two semesters shows the worked out CGPA and adds only the chosen semester", async () => {
  const sheet = photoSheet();
  sheet.find("Gallery").onPress();
  await settle();
  sheet.find("Calculate CGPA").onPress();
  await settle();
  sheet.finish(null, semesters);
  await settle();
  assert.equal(sheet.draft.length, 0);
  assert.match(sheet.text(), /CGPA\s+3\.50/);
  assert.equal(sheet.find("Calculate CGPA"), undefined);
  sheet.find("Use 2022/2023, Second semester, 100 level").onPress();
  assert.equal(sheet.draft[0].courses.length, 1);
  assert.deepEqual({ ...sheet.draft[0].courses[0] }, { course_code: "MTH 125", title: "MTH 125", units: 3, grade: "C" });
  // The other semester is still there without paying for a second look.
  sheet.find("Use 2022/2023, First semester, 100 level").onPress();
  assert.deepEqual(sheet.draft[1].courses.map((course) => course.course_code), ["MTH 110"]);
  assert.equal(sheet.calls.length, 1);
  sheet.find("Scan another page").onPress();
  assert.ok(sheet.find("Gallery"));
});
test("a PDF is read by rule from its text, and a photo is not taken for a PDF", async () => {
  const sheet = photoSheet();
  sheet.find("PDF").onPress();
  await settle();
  assert.equal(sheet.calls.length,0);
  sheet.find("Calculate CGPA").onPress();
  await settle();
  assert.equal(sheet.calls[0].path, "/v1/learning/grade-plans/read");
  assert.deepEqual({ ...sheet.calls[0].input }, { text: "MTH 110 | ALGEBRA | 3 | B", row: null });
  sheet.finish(null);
  await settle();
  assert.equal(sheet.draft[0].courses[0].course_code, "GET205");
  const photo = photoSheet({ pdfType: "image/png" });
  photo.find("PDF").onPress();
  await settle();
  assert.equal(photo.calls.length, 0);
  assert.match(photo.text(), /Choose a PDF here/);
});

test("a clear local photo goes to the editable draft without a server charge",async()=>{
  const sheet=photoSheet({localText:"EEE211 Circuits 3 B\nMTH 201 Calculus 2 A"});
  sheet.find("Gallery").onPress();
  await settle();
  sheet.find("Calculate CGPA").onPress();
  await settle();
  assert.equal(sheet.calls.length,0);
  assert.equal(sheet.draft[0].courses.length,2);
  assert.equal(sheet.draft[0].courses[1].grade,"A");
});
