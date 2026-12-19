// Exercises the bundled native reader in Chromium. Only the final device OCR
// response is simulated here. No uploads, account, or private documents needed.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
require("../mobile/scripts/native-study-reader.cjs")();
const bundle = readFileSync(new URL("../mobile/src/lib/study-reader.generated.js", import.meta.url), "utf8");
const html = JSON.parse(bundle.slice(bundle.indexOf("=") + 1).trim().slice(0, -1));

function pdfFixture(count) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [" + Array.from({ length: count }, (_, i) => (3 + i * 2) + " 0 R").join(" ") + "] /Count " + count + " >>",
  ];
  for (let page = 1; page <= count; page++) {
    const drawing = page === 2 ? "" : "0 0 0 rg 10 20 80 35 re f";
    objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 420] /Contents " + (4 + (page - 1) * 2) + " 0 R >>",
      "<< /Length " + drawing.length + " >>\nstream\n" + drawing + "\nendstream");
  }
  let data = "%PDF-1.4\n";
  const offsets = [];
  for (const [i, object] of objects.entries()) {
    offsets.push(data.length);
    data += i + 1 + " 0 obj\n" + object + "\nendobj\n";
  }
  data += "%" + " ".repeat(420_000) + "\n";
  const xref = data.length;
  data += "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n" +
    offsets.map(n => String(n).padStart(10, "0") + " 00000 n \n").join("") +
    "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF";
  return Buffer.from(data);
}
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage(), requests = [], errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const origin = "https://mobile.kampusone.app/documents/";
  await page.route("**/*", route => {
    if (route.request().url() === origin) return route.fulfill({ contentType: "text/html", body: html });
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto(origin);
  let bytes = pdfFixture(3);
  await page.exposeFunction("readRange", start => bytes.subarray(start, start + 192 * 1024).toString("base64"));
  const run = (id, params) => page.evaluate(async ({ id, size, params }) => {
    const trace = { offsets: [], lengths: [], progress: [], result: null };
    window.ReactNativeWebView = { postMessage: async raw => {
      const msg = JSON.parse(raw);
      if (msg.type === "chunk") {
        trace.offsets.push(msg.offset);
        window.completeCampusChunk({ id, offset: msg.offset, bytes: await window.readRange(msg.offset) });
      }
      if (msg.type === "progress") trace.progress.push(msg.page);
      if (msg.type === "scan") {
        trace.lengths.push(msg.image.startsWith("data:image/jpeg;base64,") ? msg.image.length : 0);
        window.completeCampusScan({ scanId: msg.scanId, text: msg.page === 2 ? "" : "Page " + msg.page });
      }
      if (msg.type === "error" || msg.type === "result") trace.result = msg;
    } };
    await window.readCampusDocument({ id, localSize: size, type: "application/pdf", query: "", maxPages: 120,
      url: "", mediaId: "", ...params });
    return trace;
  }, { id, size: bytes.length, params });
  const review = await run(1, { review: true });
  assert.deepEqual(review.offsets, [0, 196608, 393216]);
  assert.deepEqual(review.progress, [1, 2, 3]);
  assert.equal(review.lengths.length, 3);
  assert.ok(review.lengths.every(n => n > 500 && n <= 2_500_000));
  assert.equal(review.result.skipped, 1);
  assert.equal(review.result.scanned, 2);
  assert.equal(review.result.text, "Page 1\n\nPage 3");
  assert.deepEqual(review.result.pages, [{ page: 1, start: 0 }, { page: 3, start: 8 }]);
  const notebook = await run(2, {});
  assert.match(notebook.result.text, /Selected source excerpts/);
  assert.match(notebook.result.text, /No readable text on pages 2/);
  assert.match(notebook.result.text, /\[Page 3\]/);
  bytes = pdfFixture(121);
  const oversized = await run(3, { review: true });
  assert.match(oversized.result.message, /120 pages/);
  assert.deepEqual(oversized.progress, []);
  const unsafe = await run(4, { url: "https://example.test/invalid", localSize: undefined });
  assert.match(unsafe.result.message, /invalid/);
  assert.deepEqual(unsafe.offsets, []);
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log("Local PDF chunks, rendered scans, missing pages, mapped offsets and limits passed without network requests.");
} finally {
  await browser.close();
}
