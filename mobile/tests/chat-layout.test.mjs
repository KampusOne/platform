import { test } from "node:test";
import assert from "node:assert/strict";
import { chatVideoRatio, confirmedGroupPost, confirmedVoiceNote, canEditMessage, inputHeight, reconcileRows, richMessage } from "../src/lib/chat-layout.ts";

test("edit option expires exactly five minutes after the original send, even across a date boundary", () => {
  const sent = "2026-12-19T23:59:30+01:00";
  const now = Date.parse(sent);
  assert.equal(canEditMessage(sent, now + 299999), true);
  assert.equal(canEditMessage(sent, now + 300000), false);
  assert.equal(canEditMessage(sent, now - 1), false);
  assert.equal(canEditMessage("invalid", now), false);
});

test("multiline drafts grow from one row then scroll and shrink again", () => {
  assert.deepEqual([0, 23, 56.5, 130, 144, 222, 52, NaN].map(inputHeight), [44, 44, 57, 130, 132, 132, 52, 44]);
});

test("a presence refresh keeps identities while an edit, reaction and deletion replace only affected rows", () => {
  const before = [
    { id: "one", body: "Hi" },
    { id: "two", body: "WIP" },
    { id: "three", reactions: [{ count: 1 }] },
    { id: "gone" },
  ];
  assert.equal(reconcileRows(before, structuredClone(before)), before);
  const after = reconcileRows(before, [
    { id: "one", body: "Hi" },
    { id: "two", body: "Done" },
    { id: "three", reactions: [{ count: 2 }] },
  ]);
  assert.equal(after[0], before[0]);
  assert.notEqual(after[1], before[1]);
  assert.equal(after[1].body, "Done");
  assert.equal(after[2].reactions[0].count, 2);
  assert.equal(after.length, 3);
});

test("formatted answers and equations use the rich renderer, ordinary prose keeps plain text", () => {
  for (const text of ["**Hello**", "_italic_", "\\(x^2\\)", "$x+y$", "|x|y|", "- answer", "\\frac{1}{2}"])
    assert.equal(richMessage(text), true, text);
  assert.equal(richMessage("Meet at 8.15"), false);
});

test("voice sends must get a receipt for the correct client ID before releasing a draft", () => {
  for (const receipt of [null, {}, { message: {} }, { message: { id: "someone-else" } }])
    assert.throws(() => confirmedVoiceNote(receipt, "this-recording"), /confirm/);
  assert.doesNotThrow(() => confirmedVoiceNote({ message: { id: "this-recording" } }, "this-recording"));
});

test("circle and legacy group receipts are both accepted, but a missing receipt keeps the composer", () => {
  for (const receipt of [null, {}, { post: null }, { post: { id: " " } }, { id: 1 }])
    assert.throws(() => confirmedGroupPost(receipt), /confirm/);
  assert.equal(confirmedGroupPost({ id: "circle" }), "circle");
  assert.equal(confirmedGroupPost({ post: { id: "student-group" } }), "student-group");
});

test("inline video framing preserves square and landscape clips, bounding extra tall media", () => {
  assert.equal(chatVideoRatio(1080, 1920), 0.8);
  assert.equal(chatVideoRatio(1024, 1024), 1);
  assert.equal(chatVideoRatio(1920, 1080), 16 / 9);
  assert.equal(chatVideoRatio(4096, 800), 1.9);
  assert.equal(chatVideoRatio(0, 0), 16 / 9);
});
