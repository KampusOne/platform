import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const ts = createRequire(new URL("../server/package.json", import.meta.url))("typescript");
const code = ts.transpileModule(readFileSync(new URL("../mobile/src/lib/story-session.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;

function fixture() {
  const now = Date.parse("2026-12-19T08:00:00.000Z");
  let elapsed = 0, revision = 1, clear;
  const requests = [], downloads = [];
  const modules = {
    "./api": {
      api: (path, options) => new Promise((resolve, reject) => requests.push({path, options, resolve, reject})),
    },
    "./device-cache": {
      getDeviceCacheRevision: () => revision,
      onDeviceCacheReset: callback => { clear = callback; },
    },
    "./media-replay": {
      prefetchReplay: async (...args) => downloads.push(args),
    },
  };
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    require: key => modules[key],
    Date: { now: () => now + elapsed, parse: Date.parse },
  });
  return {
    session: exports, requests, downloads,
    tick: ms => { elapsed += ms; },
    reset: () => { revision++; clear(); },
    now,
    detail: {
      serverTime: now + 90_000, expiresAt: new Date(now + 96_000).toISOString(),
      body: "First light", photoUrl: "https://api.example.invalid/v1/stories/test/photo?access=abc",
    },
  };
}

const drain = () => new Promise(resolve => setImmediate(resolve));
const path = "/v1/stories/test";
const story = { id: "test", duration_ms: null };

test("prefetch shares the read with an immediate tap and never creates a view receipt", async () => {
  const f = fixture();
  f.session.warmStory(story, false);
  const tap = f.session.loadStory(path, true);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].path, path);
  assert.equal(f.requests[0].options.cache, "no-store");
  f.requests[0].resolve(f.detail);
  await tap;
  await drain();
  assert.equal(f.downloads.length, 1);
  assert.deepEqual(f.downloads[0], [f.detail.photoUrl, "image", f.now + 6_000]);
  f.tick(4_000);
  assert.equal(f.session.expiresLocally(f.session.peekStory(path), ""), f.now + 6_000);
  f.tick(2_000);
  assert.equal(f.session.peekStory(path), null);
});

test("sign out while a warm-up is pending discards the previous student's private photo and activity", async () => {
  const f = fixture();
  f.session.warmStory(story, true);
  f.reset();
  for (const request of f.requests) request.resolve(request.path === path ? f.detail : { people: [] });
  await drain();
  assert.equal(f.downloads.length, 0);
  assert.equal(f.session.peekStory(path), null);
  assert.equal(f.session.peekStory(path + "/viewers"), null);
});

test("video warm-up avoids background movie downloads and an access denial drops the previous entry", async () => {
  const f = fixture();
  f.session.warmStory({ ...story, duration_ms: 15_000 }, false);
  f.requests[0].resolve(f.detail);
  await drain();
  assert.equal(f.downloads.length, 0);
  const open = f.session.loadStory(path, true);
  f.requests[1].reject(new Error("No longer available"));
  await assert.rejects(open);
  assert.equal(f.session.peekStory(path), null);
});

test("a signed still starts before the caption, shares the warm-up, and expires against server time", async () => {
  const f = fixture();
  const source = f.session.prepareStory({
    ...story, photo: true, previewUrl: "https://example.invalid/preview", expires_at: f.detail.expiresAt,
  }, f.detail.serverTime, f.now);
  assert.equal(f.session.openingMedia(source), source.previewUrl);
  f.session.warmStory(source, false);
  f.session.warmStory({ ...source }, false);
  assert.equal(f.requests.length, 1);
  assert.deepEqual(f.downloads, [[source.previewUrl, "image", f.now + 6_000]]);
  f.requests[0].resolve(f.detail);
  await drain();
  assert.equal(f.downloads.length, 1);
  f.tick(6_000);
  assert.equal(f.session.openingMedia(source), null);
  f.session.warmStory(source, false);
  assert.equal(f.requests.length, 1);
});

test("video grants never download from the strip and old list grants are ignored on open", async () => {
  const f = fixture();
  const source = f.session.prepareStory({
    ...story, duration_ms: 60_000, photo: true, previewUrl: f.detail.photoUrl,
    expires_at: new Date(f.now + 86_400_000).toISOString(),
  }, f.now, f.now);
  f.session.warmStory(source, false);
  f.requests[0].resolve({ ...f.detail, video: true });
  await drain();
  assert.equal(f.downloads.length, 0);
  assert.equal(f.session.openingMedia(source), f.detail.photoUrl);
  f.tick(45_000);
  assert.equal(f.session.openingMedia(source), null);
  assert.equal(f.session.openingMedia({ ...source, previewUntil: undefined }), null);
});

test("advance and warm-up choose the same first unseen story, or restart an already viewed set", () => {
  const { session } = fixture();
  const first = { id: "1", seen: true }, second = { id: "2", seen: false };
  assert.equal(session.openingStory([first, second]), second);
  assert.equal(session.openingStory([first, { ...second, seen: true }]), first);
  assert.equal(session.openingStory([]), undefined);
  assert.equal(session.openingStory(undefined), undefined);
});

test("only a visible authorized current frame or laid-out text can trigger a view", () => {
  const f = fixture();
  const ready = f.session.storyReady;
  const frame = {
    shown: true, verified: true, detail: f.detail, expires: f.now + 5_000,
    source: "file:///current", decodedUri: "file:///current", textLaidOut: false, error: "",
  };
  assert.equal(ready(frame), true);
  for (const change of [
    { shown: false }, { verified: false }, { detail: null }, { error: "failed" },
    { source: null }, { decodedUri: "file:///previous", textLaidOut: true },
  ]) assert.equal(ready({ ...frame, ...change }), false);
  const text = { ...frame, detail: { body: "New term", photoUrl: null } };
  assert.equal(ready(text), false);
  assert.equal(ready({ ...text, textLaidOut: true }), true);
  f.tick(5_000);
  assert.equal(ready(frame), false);
});

test("a warmed photo reuses its exact URL, videos prefer a freshly granted source", () => {
  const f = fixture();
  const signed = f.session.prepareStory({
    ...story, photo: true, previewUrl: "https://example.invalid/preview", expires_at: f.detail.expiresAt,
  }, f.detail.serverTime, f.now);
  assert.equal(f.session.firstStorySource(signed, f.detail), signed.previewUrl);
  assert.equal(f.session.firstStorySource({ ...signed, duration_ms: 1000 }, f.detail), f.detail.photoUrl);
  assert.equal(f.session.firstStorySource({ ...signed, previewUrl: undefined }, f.detail), f.detail.photoUrl);
});

test("an old strict DM endpoint gets supported fields only, never a copy of the original private story", () => {
  const {session,detail}=fixture();
  const intent={id:"receipt", body:"😭😅"};
  const legacy=session.storyReplyPayload(detail,"story",intent);
  assert.equal(legacy.body,"Story reply · 😭😅");
  assert.equal(legacy.id,"receipt");
  assert.equal("storyId" in legacy,false);
  for (const data of [{...detail,palette:null},{...detail,replies:true}]) {
    const current=session.storyReplyPayload(data,"story",intent);
    assert.equal(current.storyId,"story");
    assert.equal(current.id,"receipt");
    assert.equal(current.body,intent.body);
    assert.equal("photoUrl" in current,false);
  }
});
