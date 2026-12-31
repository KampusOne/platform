import test from "node:test";
import assert from "node:assert/strict";
import { photoCrop } from "../mobile/src/lib/photo-crop.ts";
import { resizeCrop, pinchCrop } from "../mobile/src/lib/crop-selection.ts";
import { normalizeMediaLinks, resolveMediaLink } from "../mobile/src/lib/media-links.ts";
import { requestPhotoEdit, finishPhotoEdit, subscribePhotoEdit, getPhotoEdit } from "../mobile/src/lib/photo-edit-session.ts";
import { requestVideoEdit, finishVideoEdit, subscribeVideoEdit, getVideoEdit } from "../mobile/src/lib/video-edit-session.ts";
import { formatVideoTime, initialVideoTrimRange, setVideoTrimEnd, setVideoTrimStart } from "../mobile/src/lib/video-trim-range.ts";
import { appendVideoPage, cachedVideoSource, FAST_VIDEO_BUFFER_OPTIONS, safeVideoRouteUrl } from "../mobile/src/lib/video-source.ts";
const id = "8ea652a5-7061-4b16-a0cb-609f24470de4";

test("wide photo is cropped to a square without stretching", () => {
  assert.deepEqual(photoCrop({ width: 1200, height: 800 }, 300, 1, 1, { x: 0, y: 0 }).rect, { originX: 200, originY: 0, width: 800, height: 800 });
});
test("cover uses the same wide crop on web, Android and iOS", () => {
  assert.deepEqual(photoCrop({ width: 900, height: 1200 }, 300, 3, 1, { x: 0, y: 0 }).rect, { originX: 0, originY: 450, width: 900, height: 300 });
});
test("extreme dragging and zooming never leave the image or request out-of-bounds pixels", () => {
  for (const width of [1, 123, 800, 1599]) for (const height of [1, 301, 1200]) for (const aspect of [4 / 5, 1, 16 / 9, 3]) for (const zoom of [0.25, 1, 1.4, 4, 100]) {
    for (const position of [{ x: 0, y: 0 }, { x: 1e6, y: -1e6 }, { x: -1e6, y: 1e6 }]) {
      const geometry = photoCrop({ width, height }, 311, aspect, zoom, position), r = geometry.rect;
      assert.ok(r.width >= 1 && r.height >= 1 && r.originX >= 0 && r.originY >= 0);
      assert.ok(r.originX + r.width <= width && r.originY + r.height <= height);
      assert.ok(geometry.left <= 1e-8 && geometry.top <= 1e-8);
    }
  }
});
test("invalid dimensions fail before calling a native crop operation", () => {
  for (const width of [0, -1, NaN, Infinity]) assert.throws(() => photoCrop({ width, height: 500 }, 300, 1, 1, { x: 0, y: 0 }));
});
test("crop corner motion stays proportional to the finger while preserving aspect ratio", () => {
  for (const box of [
    { x: 80, y: 80, width: 80, height: 160 },
    { x: 80, y: 80, width: 160, height: 90 },
  ]) {
    for (const corner of ["tl", "tr", "bl", "br"]) {
      const dx = corner.endsWith("l") ? -42 : 42;
      const dy = corner.startsWith("t") ? -18 : 18;
      const next = resizeCrop(box, dx, dy, corner, 420, 520);
      const beforeX = corner.endsWith("l") ? box.x : box.x + box.width;
      const beforeY = corner.startsWith("t") ? box.y : box.y + box.height;
      const afterX = corner.endsWith("l") ? next.x : next.x + next.width;
      const afterY = corner.startsWith("t") ? next.y : next.y + next.height;
      assert.ok(Math.hypot(afterX - beforeX, afterY - beforeY) <= Math.hypot(dx, dy) + 1e-9);
      assert.ok(Math.abs(next.width / next.height - box.width / box.height) < 1e-9);
    }
  }
});
test("public absolute Worker media streams direct on web while relative media keeps the proxy", () => {
  assert.equal(resolveMediaLink(`https://worker.example/v1/media/${id}`, "/api"), `https://worker.example/v1/media/${id}?v=3`);
  assert.equal(resolveMediaLink(`/api/v1/media/${id}?v=1`, "/api"), `/api/v1/media/${id}?v=3`);
});
test("nested multi-image post media URLs are normalized recursively", () => {
  const input = { media: [{ url: `https://worker.example/v1/media/${id}`, type: "image/jpeg" }] };
  const output = normalizeMediaLinks(input, "/api");
  assert.equal(output.media[0].url, `https://worker.example/v1/media/${id}?v=3`);
  assert.equal(output.media[0].type, "image/jpeg");
});

test("signed private media stays same-origin on web", () => {
  const link = resolveMediaLink(`https://worker.example/v1/media/${id}?access=signed.token`, "/api");
  assert.equal(link, `/api/v1/media/${id}?access=signed.token&v=3`);
});
test("native URLs are absolute; private access tokens and download selection survive", () => {
  const link = resolveMediaLink(`https://old.example/v1/media/${id}?access=signed.token&download=1`, "https://api.example");
  const url = new URL(link);
  assert.equal(url.origin, "https://api.example");
  assert.equal(url.searchParams.get("access"), "signed.token");
  assert.equal(url.searchParams.get("download"), "1");
});
test("unrelated content, external images and signed tokens themselves are unchanged", () => {
  const input = { profile: { profile_image_url: `https://worker.example/v1/media/${id}` }, posts: [{ image_url: "https://images.example/photo.jpg", body: `https://worker.example/v1/media/${id}` }], accessToken: "secret-token" };
  const output = normalizeMediaLinks(input, "/api");
  assert.equal(output.profile.profile_image_url, `https://worker.example/v1/media/${id}?v=3`);
  assert.equal(output.posts[0].image_url, input.posts[0].image_url);
  assert.equal(output.posts[0].body, input.posts[0].body);
  assert.equal(output.accessToken, input.accessToken);
  assert.equal(input.profile.profile_image_url, `https://worker.example/v1/media/${id}`);
});
test("cancel returns no photo; only Save returns edited pixels, and stale sessions cannot win", async () => {
  const unsubscribe = subscribePhotoEdit(() => {});
  try {
    const image = { uri: "file:///local.jpg", width: 800, height: 800 };
    const cancelled = requestPhotoEdit("avatar", image), first = getPhotoEdit().id;
    await assert.rejects(requestPhotoEdit("cover", image), /Finish editing/);
    finishPhotoEdit(first, null);
    assert.equal(await cancelled, null);
    const saved = requestPhotoEdit("post", image), second = getPhotoEdit().id;
    finishPhotoEdit(first, image);
    assert.equal(getPhotoEdit().id, second);
    const edited = { uri: "file:///cropped.jpg", width: 750, height: 250 };
    finishPhotoEdit(second, edited);
    assert.deepEqual(await saved, edited);
    assert.equal(getPhotoEdit(), null);
  } finally { unsubscribe(); }
  await assert.rejects(requestPhotoEdit("avatar", { uri: "unused", width: 1, height: 1 }), /not ready/);
});

test("video handoff reuses a cacheable source and a shallow startup buffer", () => {
  const url = "https://api.example/v1/media/8ea652a5-7061-4b16-a0cb-609f24470de4?v=3";
  assert.deepEqual(cachedVideoSource(url), { uri: url, useCaching: true });
  assert.equal(safeVideoRouteUrl(url), url);
  assert.equal(safeVideoRouteUrl("javascript:alert(1)"), "");
  assert.ok(FAST_VIDEO_BUFFER_OPTIONS.minBufferForPlayback < 1);
  assert.ok(FAST_VIDEO_BUFFER_OPTIONS.preferredForwardBufferDuration <= 3);
});

test("post trim ranges enforce five minutes by default and ninety seconds for legacy sessions", () => {
  assert.deepEqual(initialVideoTrimRange(360_000), {startMs:0,endMs:300_000});
  assert.deepEqual(setVideoTrimEnd({startMs:0,endMs:300_000},330_000,360_000), {startMs:30_000,endMs:330_000});
  assert.deepEqual(initialVideoTrimRange(180_000,90_000), { startMs: 0, endMs: 90_000 });
  const shifted = setVideoTrimEnd({ startMs: 0, endMs: 90_000 }, 150_000, 180_000, 90_000);
  assert.deepEqual(shifted, { startMs: 60_000, endMs: 150_000 });
  const shortened = setVideoTrimStart(shifted, 120_000, 180_000, 90_000);
  assert.deepEqual(shortened, { startMs: 120_000, endMs: 150_000 });
  assert.deepEqual(setVideoTrimEnd(shortened, 120_100, 180_000, 90_000), { startMs: 120_000, endMs: 121_000 });
  assert.equal(formatVideoTime(0), "0:00");
  assert.equal(formatVideoTime(65_000), "1:05");
});

test("cancel returns no video; only Save returns the edited clip", async () => {
  const unsubscribe = subscribeVideoEdit(() => {});
  try {
    const source = { uri: "file:///source.mp4", name: "source.mp4", type: "video/mp4", durationMs: 120_000 };
    const cancelled = requestVideoEdit(source), first = getVideoEdit().id;
    await assert.rejects(requestVideoEdit(source), /Finish editing/);
    finishVideoEdit(first, null);
    assert.equal(await cancelled, null);
    const saved = requestVideoEdit(source), second = getVideoEdit().id;
    const trimmed = { ...source, uri: "file:///trimmed.mp4", durationMs: 25_000 };
    finishVideoEdit(second, trimmed);
    assert.deepEqual(await saved, trimmed);
    assert.equal(getVideoEdit(), null);
  } finally {
    unsubscribe();
  }
  await assert.rejects(
    requestVideoEdit({ uri: "unused", name: "unused.mp4", type: "video/mp4", durationMs: 1_000 }),
    /not ready/,
  );
});

test("pinching preserves custom crop aspect and cannot move beyond the image", () => {
  const current = {x: 230,y: 85,width:90,height:160};
  for (const ratio of [0.001,0.5,1,2,1000,Infinity,NaN]) {
    const frame = pinchCrop(current,ratio,320,360);
    assert.ok(frame.x>=0 && frame.x + frame.width<=320);
    assert.ok(frame.y>=0 && frame.y + frame.height<=360);
    assert.ok(Math.abs(frame.width/frame.height-9/16)<0.0001);
  }
  assert.deepEqual(pinchCrop(current,2,320,360),{x:252.5,y:125,width:45,height:80});
});

test("video reel pagination keeps the active video in place and excludes photos and duplicate posts", () => {
  const first={id:"first",media_type:"video",image_url:"https://example.invalid/1.mp4"};
  const second={id:"second",media:[{type:"video/mp4",url:"https://example.invalid/2.mp4"}]};
  const still={id:"photo",media:[{type:"image/jpeg",url:"https://example.invalid/3.jpg"}]};
  const original=[first];
  assert.deepEqual(appendVideoPage(original,[second,first,still,second]),[first,second]);
  assert.deepEqual(original,[first]);
});
