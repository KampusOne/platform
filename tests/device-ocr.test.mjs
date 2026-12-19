import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { typescript as ts } from "./helpers/typescript.mjs";

const flush = () => new Promise(setImmediate);
const names = ["device-ocr", "document-read-session", "notebook-input", "writing-documents"];
const code = Object.fromEntries(names.map(name => {
  const source = readFileSync(new URL("../mobile/src/lib/" + name + ".ts", import.meta.url), "utf8");
  return [name, ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText];
}));
const image = "data:image/jpeg;base64,dGVzdA==";
const cache = "file:///cache/";
const uri = cache + "lecture.pdf";
const file = { name: "lecture.pdf", uri, type: "application/pdf", ownerRevision: 1 };
const photo = { ...file, name: "page.jpg", uri: cache + "page.jpg", type: "image/jpeg" };
function fixture() {
  const cancelled = [], images = [], calls = [], ranges = [], resets = new Set();
  let revision = 1;
  const native = {
    read: async (token, input) => { images.push({ token, input }); return "  local text  "; },
    cancel: token => cancelled.push(token),
  };
  const device = { Platform: { OS: "android" }, NativeModules: { KampusOcr: native } };
  const files = {
    cacheDirectory: cache, EncodingType: { Base64: "base64" },
    getInfoAsync: async () => ({ exists: true, size: 192 * 1024 + 3 }),
    readAsStringAsync: async (path, { position, length }) => {
      ranges.push({ path, position, length });
      return Buffer.alloc(length).toString("base64");
    },
  };
  const picker = { getDocumentAsync: async () => ({ canceled: false, assets: [file] }) };
  const modules = {
    "react-native": device, "expo-file-system/legacy": files, "expo-document-picker": picker,
    "expo-file-system": { File: class { size = 20; arrayBuffer() { return new ArrayBuffer(20); } } },
    "./device-cache": {
      getDeviceCacheRevision: () => revision,
      onDeviceCacheReset: callback => { resets.add(callback); return () => resets.delete(callback); },
    },
    "./api": {
      api: async path => {
        calls.push(path);
        if (path.endsWith("/access")) return { url: "https://example.test/" };
        return { text: "online text", pages: [], skipped: 0 };
      },
    },
    "./uploads": { uploadAttachment: async (source, owner, q, tier, progress, options) => {
      assert.equal(options.privateScan, true);
      calls.push("upload");
      return { ...source, mediaId: "private", sourceText: "online text" };
    } },
    "./writing-review": { maxReviewLength: 160_000 },
  };
  for (const name of names) {
    const exports = {};
    runInNewContext(code[name], { exports, require: id => modules[id], AbortController, setTimeout, clearTimeout });
    modules["./" + name] = exports;
  }
  const reader = modules["./document-read-session"];
  reader.subscribeDocumentRead(() => {});
  return {
    reader, ocr: modules["./device-ocr"], notes: modules["./notebook-input"], review: modules["./writing-documents"],
    cancelled, images, calls, ranges, resets, native, device, files, picker,
    reset() { revision++; for (const cb of resets) cb(); },
  };
}
function send(reader, request, message, receive = () => {}) {
  reader.receiveReaderMessage(request, JSON.stringify({ id: request.id, ...message }), receive);
}
test("image data, bare base64 and cached photos use only the Android module", async () => {
  const f = fixture();
  assert.equal(f.ocr.deviceOcrAvailable(), true);
  for (const source of [image, "dGVzdA==", photo.uri, "content://images/1"]) {
    assert.equal(await f.ocr.readDeviceText(source), "local text");
  }
  assert.deepEqual(f.images.map(x => x.input), ["dGVzdA==", "dGVzdA==", photo.uri, "content://images/1"]);
  for (const bad of ["", "https://example.test/image", "data:application/pdf;base64,dGVzdA==", "A".repeat(12_000_000)]) {
    assert.equal(await f.ocr.readDeviceText(bad), null);
  }
  f.native.read = async () => { throw new Error("no native support"); };
  assert.equal(await f.ocr.readDeviceText(image), null);
  f.device.NativeModules.KampusOcr = undefined;
  assert.equal(f.ocr.deviceOcrAvailable(), false);
  assert.equal(await f.ocr.readDeviceText(image), null);
  assert.equal(f.images.length, 4);
  assert.deepEqual(f.calls, []);
});
test("cancellation and account changes discard late OCR jobs and detach listeners", async () => {
  for (const reason of ["abort", "account"]) {
    const f = fixture(), ctrl = new AbortController();
    let finish;
    f.native.read = () => new Promise(resolve => { finish = resolve; });
    const job = f.ocr.readDeviceText(image, ctrl.signal);
    if (reason === "abort") ctrl.abort(); else f.reset();
    finish("late secret");
    await assert.rejects(job, { name: "AbortError" });
    assert.equal(f.resets.size, 1);
    assert.equal(f.cancelled.length, 1);
  }
});
test("local PDF chunks are bounded and sequential, with page progress, local OCR and no upload", async () => {
  const f = fixture(), replies = [], progress = [];
  const result = f.notes.importSource({ ext: "pdf", id: "1", file }, "user", "standard",
    new AbortController().signal, value => progress.push(value), false);
  await flush();
  const request = f.reader.getDocumentRead();
  assert.equal(request.maxPages, 150);
  assert.ok(!JSON.stringify(request).includes("lecture"));
  for (const offset of [0, 192 * 1024]) {
    send(f.reader, request, { type: "chunk", offset }, value => replies.push(value));
    await flush();
  }
  assert.deepEqual(f.ranges.map(x => x.length), [192 * 1024, 3]);
  assert.deepEqual(replies.map(x => x.type), ["chunk-result", "chunk-result"]);
  send(f.reader, request, { type: "progress", page: 1, total: 2 });
  send(f.reader, request, { type: "scan", scanId: 7, image, page: 1 }, value => replies.push(value));
  await flush();
  assert.equal(replies[2].text, "local text");
  assert.equal(progress.at(-1), "Reading page 1 of 2");
  send(f.reader, request, { type: "result", text: "A".repeat(120_000) });
  const source = await result;
  assert.equal(source.text.length, 120_000);
  assert.equal(source.mediaId, undefined);
  assert.deepEqual(f.calls, []);
});
test("invalid cache paths, large PDFs and reordered or stale chunks fail closed", async () => {
  const f = fixture();
  for (const path of ["file:///other/abc", cache + "%2e%2e/private"]) {
    await assert.rejects(f.reader.readLocalDocument(path, "standard"), /Choose the PDF/);
  }
  const job = f.reader.readLocalDocument(uri, "standard");
  await flush();
  const request = f.reader.getDocumentRead();
  send(f.reader, request, { type: "chunk", offset: 5 });
  await assert.rejects(job, /Could not open/);
  send(f.reader, request, { type: "chunk", offset: 0 });
  assert.equal(f.ranges.length, 0);
  f.files.getInfoAsync = async () => ({ exists: true, size: f.reader.localPdfLimit + 1 });
  await assert.rejects(f.reader.readLocalDocument(uri, "standard"), /24 MB/);
  assert.deepEqual(f.calls, []);
});
test("stopping a PDF while a chunk is being read never sends bytes to a later reader", async () => {
  const f = fixture(), ctrl = new AbortController(), sent = [];
  let finish;
  f.files.readAsStringAsync = () => new Promise(resolve => { finish = resolve; });
  const job = f.reader.readLocalDocument(uri, "standard", ctrl.signal);
  await flush();
  send(f.reader, f.reader.getDocumentRead(), { type: "chunk", offset: 0 }, data => sent.push(data));
  ctrl.abort();
  await assert.rejects(job, /stopped/);
  finish("A".repeat(256 * 1024));
  await flush();
  assert.deepEqual(sent, []);
});
test("notebook imports do not silently upload unreadable photos or cross account boundaries", async () => {
  const f = fixture();
  const pick = { ext: "jpg", id: "1", file: photo };
  const read = () => f.notes.importSource(pick, "user", "standard", new AbortController().signal, () => {}, false);
  const result = await read();
  assert.equal(result.text, "local text");
  assert.equal(result.kind, "photo");
  f.native.read = async () => null;
  await assert.rejects(read(), /clearer image/);
  f.reset();
  await assert.rejects(read(), /Sign-in/);
  assert.deepEqual(f.calls, []);
});
test("review mode returns true source page numbers and discloses missing pages", async () => {
  const f = fixture();
  const job = f.review.chooseReviewDocument(true, { upload: false });
  await flush();
  const request = f.reader.getDocumentRead();
  assert.equal(request.maxPages, 120);
  assert.equal(request.review, true);
  send(f.reader, request, { type: "result", text: "first\n\nthird", skipped: 1, scanned: 1,
    pages: [{ page: 1, start: 0 }, { page: 3, start: 7 }] });
  const result = await job;
  assert.equal(result.pages[1].page, 3);
  assert.equal(result.skipped, 1);
  assert.equal(result.scanned, 1);
  assert.deepEqual(f.calls, []);
});
test("review rejects invalid page offsets and active jobs cannot survive sign-out", async () => {
  const f = fixture();
  const job = f.review.chooseReviewDocument(true, { upload: false });
  await flush();
  send(f.reader, f.reader.getDocumentRead(), { type: "result", text: "first", skipped: 0, scanned: 0,
    pages: [{ page: 1, start: 100 }] });
  await assert.rejects(job, /invalid result/);
  const next = f.review.chooseReviewDocument(true, { upload: false });
  await flush();
  f.reset();
  await assert.rejects(next, /account changed/);
  assert.deepEqual(f.calls, []);
});
test("explicit private uploads retain platform extraction and direct Kira tries local OCR first", async () => {
  const f = fixture();
  const first = await f.review.chooseReviewDocument(true, { upload: true });
  assert.equal(first.text, "online text");
  const source = await f.notes.importSource({ ext: "pdf", id: "1", file }, "user", "standard",
    new AbortController().signal, () => {}, true);
  assert.equal(source.mediaId, "private");
  assert.deepEqual(f.calls, ["/v1/writing-review/extract?consent=extract&ocr=1", "upload"]);
  for (const privateScan of [true, false]) {
    const job = f.reader.readUploadedDocument("saved", "test", "application/pdf", "", "standard", undefined, undefined, privateScan);
    await flush();
    const request = f.reader.getDocumentRead();
    const text = await f.reader.transcribeDocumentPage(request, { page: 1, image });
    assert.equal(text, privateScan ? "online text" : "local text");
    f.reader.finishDocumentRead(request.id, text);
    assert.equal(await job, text);
  }
  assert.equal(f.calls.filter(path => path.endsWith("document-pages")).length, 1);
});
test("notebook transcript shows page coverage but hides prompt instructions in copied text", () => {
  const f = fixture();
  const content = "[Page 1]\nLecture notes";
  const preview = f.notes.pdfPreview({ kind: "pdf", text: "[Document source: 2 pages. Selected source excerpts; omitted material is not available. Do not claim to have read the entire document. No readable text on pages 2.]\n" + content });
  assert.equal(preview.text, content);
  assert.equal(preview.partial, true);
  assert.match(preview.summary, /Unreadable pages 2/);
  assert.equal(f.notes.pdfPreview({ kind: "text", text: content }), null);
});
