import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { typescript as ts } from "../../tests/helpers/typescript.mjs";
import { waitForRequest } from "../src/lib/request-policy.ts";

const compiled = new Map();
function load(name, modules, extra = {}) {
  if (!compiled.has(name)) {
    const source = readFileSync(new URL("../src/lib/" + name + ".ts", import.meta.url), "utf8");
    compiled.set(
      name,
      ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
      }).outputText,
    );
  }
  const exports = {};
  runInNewContext(compiled.get(name), {
    exports,
    require: (key) => modules[key] ?? {},
    ArrayBuffer,
    Blob,
    FormData,
    Error,
    AbortController,
    clearTimeout,
    setTimeout,
    ...extra,
  });
  return exports;
}
class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
function harness({ size = 4000, stall = false, privatePhoto = true } = {}) {
  let revision = 11,
    opened = 0,
    released = 0;
  const calls = [];
  const deadlines = load(
    "request-deadline",
    { "./request-policy": { waitForRequest } },
    { setTimeout: (fn, ms) => setTimeout(fn, stall ? 5 : ms) },
  );
  const image = { uri: "file:///camera.jpg", width: 0, height: 0 };
  const modules = {
    "./request-deadline": deadlines,
    "./device-cache": { getDeviceCacheRevision: () => revision },
    "expo-image-picker": { launchImageLibraryAsync: async () => ({ canceled: false, assets: [image] }) },
    "react-native": {
      Platform: { OS: "android" },
      Image: {
        getSize: async () => {
          opened++;
          return { width: 2000, height: 1000 };
        },
      },
    },
    "expo-image-manipulator": {
      SaveFormat: { JPEG: "jpeg" },
      ImageManipulator: {
        manipulate: () => ({
          resize: (args) => assert.equal(args.width, 1280),
          renderAsync: async () => ({
            saveAsync: async () => ({ uri: "file:///edited.jpg", width: 1280, height: 640 }),
            release: () => released++,
          }),
          release: () => released++,
        }),
      },
    },
    "./photo-edit-session": { requestPhotoEdit: async (_kind, photo) => photo },
    "expo-file-system": {
      File: class {
        size = size;
        exists = true;
        arrayBuffer() {
          return stall ? new Promise(() => {}) : new ArrayBuffer(size);
        }
      },
    },
    "./api": {
      ApiError,
      invalidateApiReads() {},
      async api(path, init) {
        calls.push({ path, init });
        const kind = path.includes("kind=message") ? "message" : "post";
        return {
          id: "photo",
          kind,
          url: "https://example.test/image",
          private: kind === "message" && privatePhoto,
        };
      },
    },
  };
  return {
    uploads: load("uploads", modules),
    calls,
    read: () => ({ opened, released }),
    switchUser: () => revision++,
  };
}

test("post and event photos recover missing dimensions, release both references and avoid an extra preview read", async () => {
  const h = harness();
  const image = await h.uploads.pickAndUpload("post");
  assert.equal(image.id, "photo");
  assert.deepEqual(h.read(), { opened: 1, released: 2 });
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].init.headers["Content-Type"], "image/jpeg");
  assert.ok(h.calls[0].init.body instanceof ArrayBuffer);
});
test("a prepared feed batch is scoped to its original account", async () => {
  const h = harness();
  const [image] = await h.uploads.pickPostMediaBatch();
  h.switchUser();
  await assert.rejects(h.uploads.uploadPostMedia(image), /sign-in changed/);
  assert.equal(h.calls.length, 0);
});
test("story photos use the private transport with its exact 8 MiB ceiling", async () => {
  const h = harness({ size: 8 * 1024 * 1024 });
  assert.equal(await h.uploads.uploadStoryPhoto("file:///story.jpg", 11), "photo");
  assert.match(h.calls[0].path, /kind=message/);
  const large = harness({ size: 8 * 1024 * 1024 + 1 });
  await assert.rejects(large.uploads.uploadStoryPhoto("file:///story.jpg", 11), /8 MB/);
  assert.equal(large.calls.length, 0);
  const unsafe = harness({ privatePhoto: false });
  await assert.rejects(unsafe.uploads.uploadStoryPhoto("file:///story.jpg", 11), /privacy/);
});
test("a stalled native file read is bounded before any media write", async () => {
  const h = harness({ stall: true });
  await assert.rejects(h.uploads.uploadStoryPhoto("file:///story.jpg", 11), { name: "TimeoutError" });
  assert.equal(h.calls.length, 0);
});
test("an expired local upload token rotates once, but never replaces a supplied message ID", async () => {
  const calls = [];
  const modules = {
    "react-native": { Platform: { OS: "web" } },
    "expo-crypto": {
      CryptoDigestAlgorithm: { SHA256: "sha" },
      digestStringAsync: async () => "hash",
      randomUUID: () => "replacement",
    },
    "@react-native-async-storage/async-storage": {
      __esModule: true,
      default: {
        getItem: async () => "expired",
        setItem: async () => {},
        removeItem: async () => {
          throw Error("Storage full");
        },
      },
    },
    "./device-cache": { getDeviceCacheRevision: () => 11 },
    "./request-deadline": load("request-deadline", { "./request-policy": { waitForRequest } }),
    "./api": {
      ApiError,
      api: async (_path, init) => {
        const { uploadId } = JSON.parse(init.body);
        calls.push(uploadId);
        if (uploadId !== "replacement") throw new ApiError(409, "CONFLICT", "Expired");
        return { status: "COMPLETE", mediaId: "media" };
      },
    },
  };
  const client = load("message-upload", modules, { fetch: async () => new Response("bytes") });
  const file = { uri: "blob:test", name: "video.mp4", mimeType: "video/mp4" };
  assert.equal(await client.uploadMessageFile("owner", file, () => {}, "post"), "media");
  await assert.rejects(
    client.uploadMessageFile("owner", file, () => {}, "message", "caller"),
    /Expired/,
  );
  assert.deepEqual(calls, ["expired", "replacement", "caller"]);
});

test("a short private attachment uses one verified byte upload, never a multipart reservation", async () => {
  const calls = [];
  let privateResponse = true;
  let revision = 1;
  const modules = {
    "react-native": {Platform:{OS:"web"}},
    "expo-crypto": {CryptoDigestAlgorithm:{SHA256:"sha"},digestStringAsync:async()=>"hash"},
    "@react-native-async-storage/async-storage": {__esModule:true, default:{getItem:async()=>null}},
    "./device-cache": {getDeviceCacheRevision:()=>revision},
    "./request-deadline": load("request-deadline", { "./request-policy": { waitForRequest } }),
    "./api": {ApiError, api:async(path, init)=>{
      calls.push(path);
      assert.equal(init.method,"POST");
      assert.equal(init.headers["Content-Type"],"application/pdf");
      assert.equal(new TextDecoder().decode(init.body),"%PDF-example");
      return {id:"private-document",kind:"message",private:privateResponse};
    }},
  };
  const file = {uri:"blob:fixture", name:"Guide & dates.pdf", mimeType:"application/pdf"};
  const client = load("message-upload",modules,{fetch:async()=>new Response("%PDF-example")});
  let progress = 0;
  const upload = ()=>client.uploadMessageFile("owner", file, p=>{progress=p;});
  assert.equal(await upload(),"private-document");
  assert.equal(progress,1);
  assert.deepEqual(calls,["/v1/media?kind=message&name=Guide%20%26%20dates.pdf"]);
  privateResponse = false;
  await assert.rejects(upload(), /confirm private upload/);
  const stale = upload();
  revision++;
  await assert.rejects(stale,/account changed/);
  assert.equal(calls.length,2);
});
