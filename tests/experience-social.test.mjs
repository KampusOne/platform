import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rankFeedPage } from "../server/src/lib/feed-rank.ts";
import { refreshVisibleFeed } from "../mobile/src/lib/feed-social.ts";
import { composerClipFrame, postPreviewAspect } from "../mobile/src/lib/video-source.ts";
import { studentAvatarId } from "../mobile/src/lib/student-avatars.ts";

const now = Date.parse("2026-12-19T08:00:00Z");
const item = (i, options = {}) => ({
  id: String(i), source_user_id: "author" + i, published_at: new Date(now - i * 60_000).toISOString(), ...options,
});

test("a recent well-received post beats a brand-new post, with bounded influence", () => {
  const rows = [
    item(1), item(2, {comment_count: 4}), item(3, {rank_followed: true}),
    item(4, {like_count: 1e20, published_at: "2025-12-18T08:00:00Z"}),
    item(5, {urgent: true}), item(6, {rank_seen: true}),
  ];
  const ranked = rankFeedPage(rows, now);
  assert.deepEqual(ranked.slice(0, 3).map(x => x.id), ["5", "2", "3"]);
  assert.equal(ranked.at(-1).id, "4");
  assert.ok(ranked.indexOf(rows[0]) < ranked.indexOf(rows[5]));
  assert.deepEqual(rows.map(x => x.id), ["1", "2", "3", "4", "5", "6"]);
  assert.deepEqual(rankFeedPage(rows, now), ranked);
});

test("ranker balances repeat exposure and discovery without synthesizing or dropping posts", () => {
  const rows = Array.from({length: 12}, (_, i) => item(i, {rank_followed: true}));
  rows[1].source_user_id = rows[0].source_user_id;
  rows.push(item(13));
  const ranked = rankFeedPage(rows, now);
  assert.notEqual(ranked[0].source_user_id, ranked[1].source_user_id);
  assert.ok(ranked.indexOf(rows.at(-1)) <= 3);
  assert.deepEqual(new Set(ranked), new Set(rows));
  assert.deepEqual(rankFeedPage([], now), []);
});

test("refocus updates counts but keeps the order of all previously loaded pages", () => {
  const old = [item(1),item(2),item(3)];
  const update = [item(2, {like_count: 8}),item(0),item(1),item(0)];
  const merged = refreshVisibleFeed(old, update);
  assert.deepEqual(merged.map(row => row.id), ["0", "1", "2", "3"]);
  assert.equal(merged[2].like_count, 8);
  assert.equal(merged[3], old[2]);
});

test("inline cards bound portrait and panorama geometry while preserving ordinary landscape ratios", () => {
  assert.equal(postPreviewAspect(9 / 16), 4 / 5);
  assert.equal(postPreviewAspect(16 / 9), 16 / 9);
  assert.equal(postPreviewAspect(3), 2);
  for (const ratio of [0, NaN, undefined, -1, Infinity]) assert.equal(postPreviewAspect(ratio), 1);
});

test("portrait preferences use the matching local collection, preserving saved choices", () => {
  const catalog = readFileSync(new URL("../mobile/src/lib/student-portraits.ts", import.meta.url), "utf8");
  const gender = new Map([...catalog.matchAll(/id: (\d+), name: "[^"]+", gender: "(\w+)"/g)].map(([, id, group]) => [+id, group]));
  for (const style of ["Male", "Female"]) {
    const selected = new Set();
    for (let i = 0; i < 150; i++) {
      const id = studentAvatarId(null, "Student " + i, style.toLowerCase());
      assert.equal(gender.get(id), style);
      selected.add(id);
    }
    assert.equal(selected.size, 15);
    assert.equal(studentAvatarId("k1:avatar:17", "Student", style), 17);
  }
});

test("full-screen handoff is scoped to the selected post and drops on expiry or account switch", async () => {
  const { createRequire } = await import("node:module");
  const { runInNewContext } = await import("node:vm");
  const ts = createRequire(new URL("../server/package.json", import.meta.url))("typescript");
  const code = ts.transpileModule(readFileSync(new URL("../mobile/src/lib/video-handoff.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const exports = {};
  let reset, elapsed = 0, revision = 1;
  runInNewContext(code, {
    exports,
    require: () => ({ getDeviceCacheRevision: () => revision, onDeviceCacheReset: callback => { reset = callback; } }),
    Date: { now: () => now + elapsed },
    setTimeout: () => 1, clearTimeout: () => {},
  });
  const post = item(1);
  exports.stageVideoPost(post);
  assert.equal(exports.stagedVideoPost("1"), post);
  assert.equal(exports.stagedVideoPost("2"), undefined);
  elapsed = 5000;
  assert.equal(exports.stagedVideoPost("1"), undefined);
  exports.stageVideoPost(post);
  revision++;
  assert.equal(exports.stagedVideoPost("1"), undefined);
  exports.stageVideoPost(post);
  reset();
  assert.equal(exports.stagedVideoPost("1"), undefined);
});

test("composer expansion reveals the original portrait or landscape ratio within a bounded frame", () => {
  for (const ratio of [9 / 16, 1, 16 / 9, 3, 0, Infinity, undefined]) {
    const frame = composerClipFrame(320, ratio);
    assert.ok(frame.compact > 0 && frame.compact < frame.full);
    assert.ok(frame.full <= 510);
  }
  assert.equal(composerClipFrame(240, 9 / 16).full, 240 / (9 / 16));
  assert.equal(composerClipFrame(320, 16 / 9).full, 180);
});
