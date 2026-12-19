import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { createHash } from "node:crypto";
import ts from "typescript";
import * as padi from "../src/lib/padi.ts";
const snapshots = {};
runInNewContext(
  ts.transpileModule(readFileSync(new URL("../src/lib/secure-snapshots.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
  { exports: snapshots, TextEncoder },
);
const { SecureSnapshots, ownedRecordKey } = snapshots;

const raw = (n, size = 47976) => "/9j/" + String(n) + "a".repeat(size - 5);
const photos = Array.from({ length: 5 }, (_, i) => padi.padiJpeg(raw(i)));
const room = { area: "水".repeat(80), description: "水".repeat(700), price: "250000", free: false, photos };
const profile = {
  name: "Chika One",
  age: "19",
  hobbies: "Music",
  dislikes: "Smoking",
  religion: "private",
  tribe: "private",
  selfie: photos[0],
};

test("Padi strips Android wrapping, ignores unsafe or oversized values and rejects duplicate photos", () => {
  assert.equal(padi.padiJpeg("data:image/jpeg;base64," + raw(0).replace(/.{80}/g, "$&\r\n")), photos[0]);
  assert.equal(padi.padiJpeg(raw(0, 70000)), null);
  assert.equal(padi.padiJpeg("data:image/png;base64," + raw(0)), null);
  assert.throws(() => padi.setRoomPhoto(photos, 0, photos[1]));
  assert.throws(() => padi.setRoomPhoto(photos, 5, photos[1]));
  assert.throws(() => padi.restoreRoom({ ...room, photos: ["file:///other-account.jpg"] }));
});
test("uninterrupted and resumed listings keep order, support remove and replace, and exclude the private intro", () => {
  let partial = padi.setRoomPhoto(photos, 2, null);
  assert.deepEqual(partial, [photos[0], photos[1], photos[3], photos[4]]);
  assert.throws(() => padi.listingPayload({ ...room, photos: partial }, profile));
  const restored = padi.restoreRoom({ ...room, photos: partial });
  const next = padi.setRoomPhoto(restored.photos, 0, padi.padiJpeg(raw(7)));
  assert.deepEqual(next.slice(1), partial.slice(1));
  const completed = padi.setRoomPhoto(next, 4, photos[2]);
  const listing = padi.listingPayload({ ...room, photos: completed }, profile);
  assert.deepEqual(listing.intro, { name: "Chika", age: "19", hobbies: "Music", dislikes: "Smoking" });
  assert.equal(listing.price, 250000);
  assert.equal(listing.photos[0], padi.padiJpeg(raw(7)));
  assert.ok(Buffer.byteLength(JSON.stringify(listing)) < 800 * 1024);
  assert.equal(padi.listingPayload({ ...room, free: true }, profile).price, 0);
});
test("a full five-photo draft fits the protected snapshot and cannot cross a campus or account", async () => {
  const store = new Map();
  const cache = new SecureSnapshots({
    get: async (key) => store.get(key) ?? null,
    set: async (key, value) => store.set(key, value),
    remove: async (key) => store.delete(key),
    keys: async () => [...store.keys()],
    hash: async (value) => createHash("sha256").update(value).digest("hex"),
    seal: async (_, text) => Buffer.from(text).toString("base64"),
    open: async (_, sealed) => Buffer.from(sealed, "base64").toString(),
    destroyKey: async () => {},
  });
  const key = "padi-draft.owner.campus1";
  assert.ok(ownedRecordKey(key));
  cache.activate(JSON.stringify(["owner", "campus1"]), "owner");
  await cache.write(key, room, 60000);
  const restored = await cache.read(key, { requireIntegrity: true });
  assert.equal(restored?.protectedDraft, true);
  assert.deepEqual([...restored.data.photos], photos);
  cache.activate(JSON.stringify(["owner", "campus2"]), "owner");
  assert.equal(await cache.read(key), null);
  cache.activate(JSON.stringify(["new", "campus1"]), "new");
  assert.equal(await cache.read(key), null);
});
test("Android retries smaller sizes, frees bitmaps and deletes only its temporary JPEG files", async () => {
  const source = readFileSync(new URL("../src/lib/padi-photo.ts", import.meta.url), "utf8");
  let renders = 0,
    cleaned = 0,
    released = 0;
  const temp = [];
  const context = {
    resize() {
      return context;
    },
    async renderAsync() {
      renders++;
      return {
        async saveAsync(opts) {
          assert.equal(opts.base64, false);
          return { uri: "file://tmp-" + renders };
        },
        release() {
          released++;
        },
      };
    },
    release() {
      cleaned++;
    },
  };
  const modules = {
    "./padi": padi,
    "react-native": { Platform: { OS: "android" } },
    "expo-image-manipulator": {
      ImageManipulator: { manipulate: () => context },
      SaveFormat: { JPEG: "jpeg" },
    },
    "expo-file-system": {
      File: class {
        constructor(uri) {
          this.uri = uri;
        }
        async base64() {
          return renders === 1 ? raw(3, 120000) : raw(1).replace(/.{80}/g, "$&\n");
        }
        delete() {
          temp.push(this.uri);
        }
      },
    },
  };
  const exports = {};
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports, require: (name) => modules[name] },
  );
  assert.equal(
    await exports.preparePadiPhoto({ uri: "file://original", width: 3024, height: 4032 }),
    photos[1],
  );
  assert.equal(renders, 2);
  assert.equal(released, 2);
  assert.equal(cleaned, 1);
  assert.deepEqual(temp, ["file://tmp-1", "file://tmp-2"]);
});
