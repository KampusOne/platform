import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { typescript as ts } from "../../tests/helpers/typescript.mjs";
import { hookRenderer } from "../../tests/helpers/hook-renderer.mjs";
import * as audio from "../src/lib/kira-audio.ts";

function load(name, mocks) {
  const result = ts.transpileModule(readFileSync(new URL("../src/" + name, import.meta.url), "utf8"), {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const exports = {};
  runInNewContext(result.outputText, {
    exports,
    module: { exports },
    require(key) {
      assert.ok(key in mocks, "Unexpected dependency " + key);
      return mocks[key];
    },
  });
  return exports;
}

test("lesson checkpoints are numeric, tied to the owner and invalidated on sign-out", async () => {
  const records = new Map();
  let owner = "media-index.alice",
    revision = 1;
  const { lessonBookmark } = load("lib/kira-playback.ts", {
    "react-native": {},
    "expo-file-system": {},
    "expo-crypto": {},
    "./api": {},
    "./device-cache": {
      onDeviceCacheReset() {},
      getDeviceCacheRevision: () => revision,
      mediaIndexKey: () => owner,
      readCache: async (key) => records.get(key) ?? null,
      writeCache: async (key, data) => records.set(key, data),
    },
  });
  const id = "12e06590-8059-4749-bf08-9107c1303b70";
  const book = lessonBookmark(id);
  const saved = { part: 4, seconds: 5.2, speed: 1.25 };
  book.save({ ...saved, script: "Do not persist this", uri: "private" });
  assert.deepEqual({ ...(await book.read()) }, saved);
  lessonBookmark(undefined).save(saved);
  lessonBookmark("plain-text").save(saved);
  assert.equal(records.size, 1);
  owner = "media-index.bob";
  revision++;
  assert.equal(await book.read(), null);
  assert.equal(await lessonBookmark(id).read(), null);
  book.save({ part: 2, seconds: 9, speed: 2 });
  assert.equal(records.size, 1);
  assert.deepEqual({ ...records.get("media-index.alice.kira-position." + id) }, saved);
});

const flatten = (node) =>
  Array.isArray(node)
    ? node.flatMap(flatten)
    : node && typeof node === "object"
      ? [node, ...flatten(node.props.children)]
      : [];

function fixture() {
  const host = hookRenderer(),
    jobs = [],
    saved = [];
  let reset = () => {},
    tree;
  const jsx = (type, props) => ({ type, props });
  const mocks = {
    react: host.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      Text: "Text",
      View: "View",
      ScrollView: "ScrollView",
      Pressable: "Pressable",
      Platform: { OS: "android" },
    },
    "@/src/lib/browser-speech":{browserSpeaks:()=>false},
    "./browser-voice":{BrowserVoice:"BrowserVoice"},
    "./visual-system": { useReducedMotionPreference: () => true },
    "./audiobook-player": { AudiobookPlayer: "Player" },
    "./kira-design": { Wave: "Wave", KButton: "Button", useInk: () => ({ t: { font: {} } }) },
    "@/src/lib/kira-audio": audio,
    "@/src/lib/kira-playback": {
      lessonBookmark: () => ({
        read: async () => ({ part: 1, seconds: 12.25, speed: 1.5 }),
        save: (position) => saved.push(position),
      }),
      prepareSpeech: (segment, remote, signal, refresh) =>
        new Promise((resolve, reject) => jobs.push({ segment, remote, signal, refresh, resolve, reject })),
    },
    "@/src/lib/device-cache": {
      onDeviceCacheReset: (cb) => {
        reset = cb;
        return () => {
          reset = () => {};
        };
      },
    },
  };
  const { Narration } = load("components/kira-narration.tsx", mocks);
  const props = {
    text: "Text",
    chapters: ["A: First", "B: Second", "A: Last"],
    available: true,
    podcast: true,
    lessonId: "stored",
  };
  const render = () => host.render(() => (tree = Narration(props)));
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
      render();
    }
  };
  const find = (label) =>
    flatten(tree).find(
      (n) => n.type === label || n.props.accessibilityLabel === label || n.props.label === label,
    )?.props;
  render();
  return { settle, find, jobs, saved, reset: () => reset(), unmount: host.unmount };
}

test("resuming a podcast promotes the prepared part, preserves speed and clears progress at completion", async () => {
  const h = fixture();
  await h.settle();
  assert.equal(h.jobs.length, 1);
  assert.equal(h.jobs[0].segment.voice, "marius");
  h.jobs[0].resolve("second");
  await h.settle();
  const player = h.find("Player");
  assert.equal(player.initialSeconds, 12.25);
  assert.equal(player.initialSpeed, 1.5);
  assert.equal(h.jobs.length, 1, "no speculation until playback begins");
  player.onPlayback(16, 25, 2, true, false);
  await h.settle();
  assert.equal(h.jobs.length, 2);
  player.onNext();
  await h.settle();
  assert.equal(h.jobs.length, 2);
  assert.equal(h.jobs[1].signal.aborted, false);
  h.jobs[1].resolve("last");
  await h.settle();
  assert.equal(h.find("Player").initialSpeed, 2);
  assert.equal(h.find("Player").url, "last");
  h.find("Player").onPlayback(7, 7, 2, false, true);
  await h.settle();
  assert.ok(h.find("Play again"));
  h.unmount();
  assert.deepEqual({ ...h.saved.at(-1) }, { part: 0, seconds: 0, speed: 2 });
});

test("jump, pause, retry, engine fallback and account reset reject abandoned clips", async () => {
  const h = fixture();
  await h.settle();
  h.find("Play chapter 1").onPress();
  await h.settle();
  assert.ok(h.jobs[0].signal.aborted);
  h.jobs[0].resolve("stale");
  await h.settle();
  assert.equal(h.find("Player"), undefined);
  h.jobs[1].reject(Error("network"));
  await h.settle();
  assert.equal(h.find("Use device voice instead"),undefined);
  await h.settle();
  assert.equal(h.jobs[2].remote, false);
  assert.equal(h.jobs[2].segment.text, "First");
  h.jobs[2].resolve("file");
  await h.settle();
  h.find("Player").onRetry();
  await h.settle();
  assert.equal(h.jobs[3].refresh, true);
  h.jobs[3].resolve("new-file");
  await h.settle();
  h.find("Player").onPlayback(6, 12, 1, true, false);
  await h.settle();
  h.find("Player").onStop();
  await h.settle();
  assert.ok(h.jobs[4].signal.aborted);
  h.find("Resume").onPress();
  await h.settle();
  h.jobs[5].resolve("resumed");
  await h.settle();
  assert.equal(h.find("Player").initialSeconds, 6);
  h.reset();
  await h.settle();
  assert.equal(h.find("Player"), undefined);
  assert.ok(h.jobs[5].signal.aborted);
  h.unmount();
});

test("native Android speech routes both voices locally, reuses audio, and drops aborted synthesis", async () => {
  const paths = new Set(),
    hashes = new Map(),
    voices = [];
  let reset,
    pending,
    canceled = 0;
  class Directory {
    exists = true;
    list() {
      return [];
    }
    delete() {
      paths.clear();
    }
  }
  class File {
    constructor(path, name) {
      this.uri = name ?? path;
    }
    get exists() {
      return paths.has(this.uri);
    }
    get size() {
      return this.exists ? 120 : 0;
    }
    delete() {
      paths.delete(this.uri);
    }
    move(target) {
      assert.ok(this.exists);
      this.delete();
      this.uri = target.uri;
      paths.add(this.uri);
    }
  }
  const KiraStudy = {
    narrate() {
      throw Error("Unexpected legacy engine");
    },
    async narratePart(text, alternate) {
      voices.push(alternate);
      if (text === "delayed") await new Promise((resolve) => (pending = resolve));
      const uri = "native-" + voices.length + ".wav";
      paths.add(uri);
      return uri;
    },
    cancelNarration() {
      canceled++;
    },
  };
  const { prepareSpeech } = load("lib/kira-playback.ts", {
    "react-native": { NativeModules: { KiraStudy }, Platform: { OS: "android" } },
    "expo-file-system": { File, Directory, Paths: { cache: "cache" } },
    "expo-crypto": {
      randomUUID: () => "new",
      CryptoDigestAlgorithm: { SHA256: 1 },
      digestStringAsync: async (_, value) => {
        if (!hashes.has(value)) hashes.set(value, "file-" + hashes.size);
        return hashes.get(value);
      },
    },
    "./api": {
      api() {
        throw Error("Unexpected network access");
      },
    },
    "./device-cache": {
      onDeviceCacheReset(cb) {
        reset = cb;
      },
      getDeviceCacheRevision: () => 1,
      mediaIndexKey: () => "media-index.alice",
    },
  });
  const signal = new AbortController().signal;
  const second = { voice: "marius", text: "hello" };
  const a = await prepareSpeech({ voice: "alba", text: "hello" }, false, signal);
  const b = await prepareSpeech(second, false, signal);
  assert.notEqual(a, b);
  assert.equal(await prepareSpeech(second, false, signal), b);
  assert.deepEqual(voices, [false, true]);
  assert.equal(await prepareSpeech(second, false, signal, true), b);
  assert.deepEqual(voices, [false, true, true]);
  const controller = new AbortController();
  const delayed = prepareSpeech({ voice: "alba", text: "delayed" }, false, controller.signal);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  controller.abort();
  pending();
  await assert.rejects(delayed, /stopped/);
  assert.equal(canceled, 1);
  assert.deepEqual([...paths], [a, b]);
  reset();
  assert.equal(paths.size, 0);
});
