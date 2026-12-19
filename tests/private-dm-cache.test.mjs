import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { typescript as ts } from "./helpers/typescript.mjs";

const source = readFileSync(new URL("../mobile/src/lib/private-media-cache.ts", import.meta.url), "utf8");
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const flush = () => new Promise(setImmediate);
function fixture(persistent = false) {
  let index;
  let sequence = 0,
    epoch = 1,
    clock = 1,
    reset,
    downloads = 0,
    grants = 0;
  const files = new Set();
  const fs = {
    cacheDirectory: "file:///private/",
    deleteAsync: async (uri) => {
      for (const path of files) if (path.startsWith(uri)) files.delete(path);
    },
    makeDirectoryAsync: async () => {},
    downloadAsync: async (_url, path) => {
      downloads++;
      files.add(path);
      return { status: 200 };
    },
    getInfoAsync: async (uri) => ({ exists: files.has(uri), isDirectory: false, size: 64 * 1024 * 1024 }),
  };
  const modules = {
    "react-native": { Platform: { OS: "android" } },
    "expo-crypto": { randomUUID: () => persistent ? "dd33bb11-375b-4cc2-9043-" + String(++sequence).padStart(12, "0") : "opaque-" + ++sequence },
    "expo-file-system/legacy": fs,
    "./device-cache": {
      mediaIndexKey: () => persistent ? "media-index.test" : "",
      readCache: async () => structuredClone(index),
      writeCache: async (_key, data) => { index = structuredClone(data); },
      getDeviceCacheRevision: () => epoch,
      hasDeviceCacheSession: () => true,
      onDeviceCacheReset: (listener) => {
        reset = listener;
      },
    },
  };
  let exports;
  function restart() {
    exports = {};
    runInNewContext(code, { exports, require: (id) => modules[id], Date: { now: () => clock } });
  }
  restart();
  const grant = async () => {
    grants++;
    return "https://file.invalid/private?token=private";
  };
  return {
    files,
    fs,
    load: (id, access = grant, stream = false) => exports.privateMediaUri(id, "m4a", access, stream),
    reset: () => {
      epoch++;
      reset();
    },
    tick: (ms) => {
      clock += ms;
    },
    restart,
    index: () => index,
    counts: () => ({ downloads, grants }),
  };
}
test("duplicate taps and replay use one private file, renew permission without downloading bytes", async () => {
  const h = fixture();
  const [a, b] = await Promise.all([h.load("voice"), h.load("voice")]);
  assert.equal(a, b);
  assert.match(a, /^file:.*opaque-\d+\.m4a$/);
  assert.equal(await h.load("voice"), a);
  assert.deepEqual(h.counts(), { downloads: 1, grants: 1 });
  h.tick(61_000);
  assert.equal(await h.load("voice"), a);
  assert.deepEqual(h.counts(), { downloads: 1, grants: 2 });
  h.tick(61_000);
  await assert.rejects(
    h.load("voice", async () => {
      throw Error("Revoked");
    }),
    /Revoked/,
  );
  await flush();
  assert.equal(h.files.size, 0);
});
test("least recently used files are removed and OS eviction is recoverable", async () => {
  const h = fixture();
  const a = await h.load("a"),
    b = await h.load("b");
  await h.load("c");
  await h.load("a");
  await h.load("d");
  await flush();
  assert.ok(h.files.has(a));
  assert.ok(!h.files.has(b));
  assert.equal(h.files.size, 3);
  h.files.delete(a);
  assert.notEqual(await h.load("a"), a);
});
test("changing account discards cached and in-flight private bytes", async () => {
  const h = fixture();
  const first = await h.load("same-id");
  let finish;
  const download = h.fs.downloadAsync;
  h.fs.downloadAsync = async (url, path) => {
    await new Promise((done) => {
      finish = done;
    });
    return download(url, path);
  };
  const late = h.load("other");
  await flush();
  h.reset();
  finish();
  await assert.rejects(late, /account changed/);
  await flush();
  assert.equal(h.files.size, 0);
  h.fs.downloadAsync = download;
  assert.notEqual(await h.load("same-id"), first);
});
test("storage pressure can fall back to signed playback, never a broken shared file", async () => {
  const h = fixture();
  h.fs.downloadAsync = async () => {
    throw Error("Out of storage");
  };
  assert.match(await h.load("voice", undefined, true), /^https:/);
  await assert.rejects(h.load("document"), /Out of storage/);
  assert.equal(h.files.size, 0);
});

test("temporary network loss allows bounded playback only, revocation still purges", async () => {
  const h = fixture();
  const uri = await h.load("rec");
  const offline = async () => { throw Object.assign(Error("offline"), { code: "NETWORK_UNAVAILABLE" }); };
  h.tick(65000);
  assert.equal(await h.load("rec", offline, true), uri);
  await assert.rejects(h.load("rec", offline), /offline/);
  assert.equal(h.counts().downloads, 1);
  h.tick(7*86400000);
  await assert.rejects(h.load("rec", offline, true), /offline/);
  await flush();
  assert.equal(h.files.size, 0);
});

test("a cold start reopens a verified local file with no stored URLs or repeated transfer", async () => {
  const h = fixture(true);
  const id = "abcd1234-aabb-4aa0-8477-1153db50beee";
  const uri = await h.load(id);
  assert.equal(h.index().files[0][0], id);
  assert.doesNotMatch(JSON.stringify(h.index()), /https|token=/);
  h.restart();
  h.tick(70000);
  const offline = async () => { throw Object.assign(Error("offline"), { code: "NETWORK_UNAVAILABLE" }); };
  assert.equal(await h.load(id, offline, true), uri);
  assert.equal(h.counts().downloads, 1);
  h.files.delete(uri);
  assert.notEqual(await h.load(id), uri);
  assert.equal(h.counts().downloads, 2);
});
