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

const signedAddress = {
  url: "https://" + "a".repeat(32) + ".r2.cloudflarestorage.com/private/part?signature=example",
  headers: { "Content-Type": "application/octet-stream" },
};
test("signed storage parts omit credentials, track real bytes and cancel promptly", async () => {
  let active;
  class Request {
    upload = {};
    headers = {};
    constructor(){ active = this; }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(key, value) { this.headers[key]=value; }
    send(bytes) { this.size = bytes.byteLength; }
    abort(){ this.cancelled = true; this.onabort(); }
  }
  const client = load("message-upload", {"./api":{ApiError}}, {URL, XMLHttpRequest: Request});
  const run = (address, signal, onProgress = () => {}) => client.putSignedPart(address, new ArrayBuffer(1000), onProgress, signal);
  const controller = new AbortController(), progress=[];
  const pending = run(signedAddress,controller.signal, ratio => progress.push(ratio));
  assert.equal(active.withCredentials,false);
  assert.equal(active.method,"PUT");
  assert.deepEqual(active.headers,signedAddress.headers);
  active.upload.onprogress({loaded:200});
  active.upload.onprogress({loaded:700});
  assert.deepEqual(progress,[.2,.7]);
  controller.abort(new Error("Stopped"));
  await assert.rejects(pending,/Stopped/);
  assert.ok(active.cancelled);
  assert.equal(active.upload.onprogress,null);
  const allowed = new AbortController().signal;
  for (const address of [
    {...signedAddress,url:"https://storage.invalid/part"},
    {...signedAddress,url:signedAddress.url.replace("https:", "http:")},
    {...signedAddress,headers:{...signedAddress.headers,Authorization:"forbidden"}}
  ]) await assert.rejects(run(address,allowed), /invalid upload address/);
  const success=run(signedAddress,allowed);
  active.status=200;active.onload();
  await success;
});

for(const parallelParts of [true,false])test(`native ${parallelParts?"parallel":"legacy sequential"} post uploads send distinct byte ranges, reuse a complete part and wait for server confirmation`, async () => {
  const unit = 1024 * 1024;
  const reads=[], progress=[], parts=[];
  let closed=false, maxPending=0,pending=0,confirmed=false;
  class Source {
    size=9*unit;
    open() { return {offset:0,readBytes(n){reads.push([this.offset,n]);return new Uint8Array(n).fill(this.offset/unit);},close(){closed=true;}}; }
  }
  const modules={
    "react-native": {Platform:{OS:"android"}},
    "expo-file-system": { File:Source,FileMode:{ReadOnly:"r"} },
    "expo-crypto": {CryptoDigestAlgorithm:{SHA256:"sha"},digestStringAsync:async()=>"hash"},
    "@react-native-async-storage/async-storage":{__esModule:true,default:{getItem:async()=>"resume",removeItem:async()=>{}}},
    "./device-cache": { getDeviceCacheRevision:()=>12 },
    "./request-deadline": load("request-deadline", { "./request-policy":{waitForRequest} }),
    "./api":{ApiError,api:async (path,init)=>{
      if(path.endsWith("/complete")){
        assert.equal(pending,0);
        confirmed=true;
        return {id:"ready"};
      }
      if(path.includes("/parts/")){
        maxPending=Math.max(maxPending,++pending);
        const part=Number(path.split("/").at(-1));
        parts.push(part);
        assert.equal(new Uint8Array(init.body)[0],(part-1)*4);
        init.onUploadProgress(.5);
        await new Promise(resolve=>setTimeout(resolve,3));
        init.onUploadProgress(1);
        pending--;return {};
      }
      return {id:"resume",transport:"proxy",...(parallelParts?{parallelParts:true}:{}),chunkBytes:4*unit,parts:{"3":{size:unit}},status:"OPEN"};
    }},
  };
  const client=load("message-upload",modules);
  const id=await client.uploadMessageFile("owner",{uri:"file:///clip.mp4",name:"clip.mp4",mimeType:"video/mp4"},v=>{
    assert.ok(v<1 || confirmed);
    progress.push(v);
  },"post");
  assert.equal(id,"ready");
  assert.deepEqual(parts,[1,2]);
  assert.equal(maxPending,parallelParts?2:1);
  assert.ok(closed);
  assert.deepEqual(reads,[[0,4*unit],[4*unit,4*unit]]);
  assert.equal(progress.at(-1),1);
  assert.deepEqual(progress,[...progress].sort((a,b)=>a-b));
});

test("a 20-second native MP4 opens directly in the composer, then compresses once in the background", async () => {
  const asset={uri:"file:///camera.mp4",mimeType:"video/mp4",type:"video",duration:20000,
    fileSize:20*1024*1024,width:1080,height:1920};
  let edits=0, compressions=0,uploaded="";
  const modules={
    "expo-file-system":{File:class{constructor(uri){this.exists=true;this.size=uri===asset.uri?asset.fileSize:6*1024*1024;}}},
    "react-native-video-trim":{
      isValidFile:async()=>({isValid:true,fileType:"video",duration:asset.duration}),
      compress:async(_,options)=>{compressions++;assert.equal(options.height,1280);assert.ok(options.bitrate<=2100000);return {outputPath:"/compact.mp4"};},
    },
    "./request-deadline":{withRequestDeadline:operation=>operation(new AbortController().signal)},
    "./device-cache":{getDeviceCacheRevision:()=>11},
    "expo-image-picker":{launchImageLibraryAsync:async()=>({canceled:false,assets:[asset]})},
    "./video-edit-session": {requestVideoEdit: async clip=>{edits++;return clip;}},
    "./media-downloads": {videoDimensions:async()=>({width:asset.width,height:asset.height})},
    "./api":{api:async()=>({profile:{id:"owner"}}),invalidateApiReads(){},currentApiUrl:()=>"https://example.invalid"},
    "./message-upload":{uploadMessageFile:async(user,file)=>{uploaded=file.uri;return "post-video";}},
  };
  modules["./post-video-processing"]=load("post-video-processing",modules);
  const uploads=load("uploads",modules);
  const [file]=await uploads.pickPostMediaBatch();
  assert.equal(file.uri,asset.uri);
  assert.equal(edits+compressions,0);
  await uploads.uploadPostMedia(file);
  await uploads.uploadPostMedia(file);
  assert.equal(compressions,1);
  assert.equal(uploaded,"file:///compact.mp4");
  assert.equal(await uploads.editPostMedia(file),null);
  assert.equal(edits,1);
  // The current editor permits five minutes. Legacy sessions are tested separately.
  asset.duration=95_000;
  await uploads.pickPostMediaBatch();
  assert.equal(edits,1);
  asset.duration=300_000;
  await uploads.pickPostMediaBatch();
  assert.equal(edits,1);
  asset.duration=300_001;
  await uploads.pickPostMediaBatch();
  assert.equal(edits,2);
  const legacy=load("uploads",modules,{process:{env:{EXPO_PUBLIC_MEDIA_V2_ENABLED:"false"}}});
  asset.duration=95_000;
  await legacy.pickPostMediaBatch();
  assert.equal(edits,3);
});

test("a warm full-screen player uses the feed grant on first render without showing it to another account", async () => {
  const {hookRenderer}=await import("../../tests/helpers/hook-renderer.mjs");
  const feed=hookRenderer(), full=hookRenderer();
  let owner="one",requests=0,host=feed;
  const media = load("signed-media", {
    react: {useState: (...args)=>host.react.useState(...args), useEffect:(...args)=>host.react.useEffect(...args)},
    "../auth/auth-context": { useAuth:()=>({user:{id:owner}}) },
    "./api": { api:async()=>{requests++;return {url:"https://example.invalid/"+owner,expiresIn:180};} },
  },{URL});
  const source="/v1/media/12345678-1234-1234-1234-123456789abc";
  const render=()=>host.render(()=>media.useSignedMedia(source));
  try {
    assert.equal(render(),"");
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(render(),"https://example.invalid/one");
    host=full;
    assert.equal(render(),"https://example.invalid/one");
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(requests,1);
    owner="two";
    assert.equal(render(),"");
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(render(),"https://example.invalid/two");
    assert.equal(requests,2);
  } finally { full.unmount(); feed.unmount(); }
});
