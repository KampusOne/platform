import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { typescript as ts } from "../../tests/helpers/typescript.mjs";
import { nativeTransport } from "../../tests/helpers/native-transport.mjs";
import { initialVideoTrimRange, setVideoTrimEnd } from "../src/lib/video-trim-range.ts";

function harness(send, disk = {}) {
  let revision = 1,
    now = 200;
  const transfers = [],
    calls = [];
  const exports = {};
  const mocks = {
    "./api": {
      api: async (path, init) => {
        const body = JSON.parse(init.body);
        calls.push({ path, body });
        return send ? send(path, body, calls.length) : { id: "published" };
      },
      invalidateApiReads() {},
    },
    "./device-cache": {
      getDeviceCacheRevision: () => revision, isDeviceCacheOwner: (owner) => owner === "user",
      readOwnedDraft: async key => disk[key],
      saveOwnedDraft: async (key,value) => { disk[key] = structuredClone(value); },
      onDeviceCacheReset: () => {},
    },
    "./feed-draft-files": {stageFeedDraft:async()=>"file:///private/copy",discardFeedDraft:async()=>{}},
    "./uploads": {
      uploadPostMedia: (file, progress) =>
        new Promise((resolve, reject) => transfers.push({ file, progress, resolve, reject })),
    },
  };
  const source = readFileSync(new URL("../src/lib/feed-outbox.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  runInNewContext(compiled.outputText, {
    exports,
    require: (key) => mocks[key],
    setTimeout: () => {},
    Date: { now: () => now },
  });
  const file = { uri: "file:///selected.jpg", type: "image/jpeg", width: 720, height: 1080 };
  const post = {
    media: [file],
    requestId: "request-1",
    owner: "user",
    revision,
    body: "Posting now",
    quotedPostId: "quote-1",
    campusOnly: true,
  };
  return {
    ...exports,
    transfers,
    calls,
    file,
    post,
    advance: () => {
      now += 3000;
    },
    logout: () => {
      revision++;
    },
  };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("the feed adopts an active composer upload, displays measured progress and publishes only once", async () => {
  const h = harness();
  const upload = h.startPostUpload(h.file);
  h.queuePost(h.post);
  h.queuePost(h.post);
  assert.equal(h.transfers.length, 1);
  h.advance();
  h.transfers[0].progress(0.25);
  assert.equal(h.getPostOutbox()[0].percent, 25);
  assert.equal(h.getPostOutbox()[0].eta, 9);
  assert.equal(h.calls.length, 0);
  h.transfers[0].resolve({ id: "photo" });
  await upload;
  await tick();
  assert.equal(h.getPostOutbox()[0].state, "published");
  assert.deepEqual(h.calls, [
    {
      path: "/v1/student/feed/campus-post",
      body: {
        body: h.post.body,
        media: [{ mediaId: "photo", width: 720, height: 1080 }],
        language: "und",
        quotedPostId: "quote-1",
        requestId: "request-1",
      },
    },
  ]);
});

test("an uncertain post response retries with identical request ID and attachment without a second upload", async () => {
  const h = harness((_path, _body, n) => {
    if (n === 1) throw Error("Lost response");
    return { id: "published" };
  });
  h.queuePost(h.post);
  h.transfers[0].resolve({ id: "photo" });
  await tick();
  assert.equal(h.getPostOutbox()[0].state, "failed");
  h.retryPost("request-1");
  h.retryPost("request-1");
  await tick();
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.calls[0], h.calls[1]);
  assert.equal(h.transfers.length, 1);
  assert.equal(h.getPostOutbox()[0].state, "published");
});

test("failed attachments can retry without reordering or repeating completed uploads", async () => {
  const h = harness();
  h.queuePost({ ...h.post, media: [h.file, { ...h.file }, { ...h.file }] });
  assert.equal(h.transfers.length, 2);
  h.transfers[0].resolve({ id: "1" });
  h.transfers[1].reject(Error("Network interrupted"));
  await tick();
  h.transfers[2].resolve({ id: "3" });
  await tick();
  assert.equal(h.getPostOutbox()[0].state, "failed");
  h.retryPost("request-1");
  assert.equal(h.transfers.length, 4);
  h.transfers[3].resolve({ id: "2" });
  await tick();
  assert.deepEqual(
    h.calls[0].body.media.map((m) => m.mediaId),
    ["1", "2", "3"],
  );
});

test("account changes discard pending media before submission and prevent a stale retry", async () => {
  const h = harness();
  h.queuePost(h.post);
  h.logout();
  h.transfers[0].resolve({ id: "A" });
  await tick();
  assert.equal(h.calls.length, 0);
  assert.equal(h.getPostOutbox().length, 0);
  assert.throws(() => h.queuePost(h.post), /account changed/);
});

test("photo upload progress stays inside authenticated transport and doesn't replay an ambiguous failure", async () => {
  const sent = [],
    progress = [];
  let requestCount = 0;
  class MockXHR {
    headers = new Headers();
    upload = {};
    open(method, url) {
      this.url = url;
      this.method = method;
    }
    setRequestHeader(name, val) {
      this.headers.set(name, val);
    }
    getResponseHeader() {
      return null;
    }
    send(body) {
      sent.push(this);
      this.upload.onprogress({ loaded: body.byteLength / 2, total: body.byteLength });
      if (++requestCount === 2) {
        this.onerror();
        return;
      }
      this.status = 201;
      this.responseText = JSON.stringify({ id: "photo" });
      this.onload();
    }
  }
  const client = nativeTransport(() => assert.fail("Duplicated upload"), Date, {}, MockXHR);
  client.setAccessToken("session", "user");
  const upload = () =>
    client.api("/v1/media?kind=post&name=post.jpg", {
      method: "POST",
      body: new ArrayBuffer(20),
      headers: { "Content-Type": "image/jpeg" },
      onUploadProgress: (p) => progress.push(p),
    });
  assert.equal((await upload()).id, "photo");
  assert.equal(sent[0].headers.get("Authorization"), "Bearer session");
  assert.equal(sent[0].withCredentials, true);
  assert.deepEqual(progress, [0.5]);
  await assert.rejects(upload(), (error) => error.code === "NETWORK_UNAVAILABLE");
  assert.equal(sent.length, 2);
});

test("stories use a one-minute trim window while regular videos retain their own limit", () => {
  const range = initialVideoTrimRange(140000, 60000);
  assert.equal(range.endMs, 60000);
  assert.deepEqual(setVideoTrimEnd(range, 90000, 140000, 60000), { startMs: 30000, endMs: 90000 });
  assert.equal(initialVideoTrimRange(301000).endMs, 300000);
});

test("large clips use the native encoder once, preserve a compatible original on failure and never silently truncate", async () => {
  let attempts = 0,
    fail = false;
  const exports = {};
  const modules = {
    "expo-file-system": {
      File: class {
        constructor(uri) {
          this.exists = true;
          this.size = (uri.endsWith("small") ? 6 : uri.endsWith("large") ? 60 : 30) * 1024 * 1024;
        }
      },
    },
    "./request-deadline": { withRequestDeadline: (operation) => operation() },
    "react-native-video-trim": {
      isValidFile: async () => ({ isValid: true, fileType: "video", duration: 41000 }),
      compress: async (uri, options) => {
        attempts++;
        assert.equal(options.removeAudio, false);
        assert.equal(options.height, 1280);
        if (fail) throw Error("No hardware encoder");
        return { outputPath: "/small" };
      },
    },
  };
  const src = readFileSync(new URL("../src/lib/post-video-processing.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  runInNewContext(compiled.outputText, { exports, require: (key) => modules[key] });
  const file = { uri: "file:///original", durationMs: 41000, height: 1920, width: 1080 };
  assert.equal(await exports.compactPostVideo(file, 60000), "file:///small");
  assert.equal(await exports.compactPostVideo(file, 60000), "file:///small");
  assert.equal(attempts, 1);
  fail = true;
  assert.equal(await exports.compactPostVideo({ ...file }, 60000), file.uri);
  await assert.rejects(exports.compactPostVideo({ ...file, uri: "file:///large" }, 60000), /50 MB/);
  await assert.rejects(exports.compactPostVideo({ ...file, durationMs: 60100 }, 60000), /60 seconds/);
});


test("a restarted account shows a paused post, keeps the media receipt and reuses its publication ID",async()=>{
  const disk={};
  const a=harness(()=>{throw Error("Network unavailable");},disk);
  a.queuePost(a.post);
  a.transfers[0].resolve({id:"accepted"});
  await tick();
  const b=harness(undefined,disk);
  await b.restorePostOutbox("other");
  assert.equal(b.getPostOutbox().length,0);
  await b.restorePostOutbox("user");
  assert.equal(b.getPostOutbox()[0].state,"failed");
  assert.equal(b.calls.length,0);
  b.retryPost("request-1");
  await tick();
  assert.equal(b.transfers.length,0);
  assert.equal(b.calls[0].body.media[0].mediaId,"accepted");
  assert.equal(b.calls[0].body.requestId,"request-1");
  assert.equal(b.getPostOutbox()[0].state,"published");
  assert.equal(Object.values(disk)[0],null);
});
