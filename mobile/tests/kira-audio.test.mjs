import test from "node:test";
import assert from "node:assert/strict";
import {
  audioDirection,
  chapterCount,
  spokenSegments,
  lessonParts,
  speechQueue,
  lessonPosition,
  chapterSources,
} from "../src/lib/kira-audio.ts";

test("a full audio course keeps its final sentence and fits each voice request", () => {
  const lesson = Array.from(
    { length: 850 },
    (_, i) => "Sentence " + i + " explains energy conversion in a machine.",
  ).join(" ");
  const parts = spokenSegments(lesson, false);
  assert.ok(parts.length > 45);
  assert.ok(parts.every((part) => part.voice === "alba" && part.text.length > 0 && part.text.length <= 780));
  assert.equal(parts.map((p) => p.text).join(" "), lesson);
});
test("podcast speaker alternation survives line breaks", () => {
  const parts = spokenSegments(
    "A: What is power?\nB: Work per unit time.\nThink of a motor.\nA: I see.",
    true,
  );
  assert.deepEqual(
    parts.map((p) => p.voice),
    ["alba", "marius", "alba"],
  );
  assert.equal(parts[1].text, "Work per unit time. Think of a motor.");
});
test("55 minute course prompts carry short excerpts instead of a whole script", () => {
  const plan = { minutes: 55, format: "podcast" };
  const prior = [];
  assert.equal(chapterCount(plan), 11);
  for (let i = 1; i <= chapterCount(plan); i++) {
    assert.ok(audioDirection(plan, i, prior).length < 3000);
    prior.push("A chapter ".repeat(600));
  }
  assert.throws(() => audioDirection(plan, 12, prior));
});

test("chapter jumps retain each boundary and speaker even when adjacent phrases are short", () => {
  const parts = lessonParts("legacy fallback", true, [
    "**Host 1:** What is energy?\nSpeaker B: The ability to do work.",
    "B: Here's an example.",
  ]);
  assert.deepEqual(
    parts.map((p) => [p.chapter, p.segment.voice]),
    [
      [0, "alba"],
      [0, "marius"],
      [1, "marius"],
    ],
  );
  assert.equal(parts[0].segment.text, "What is energy?");
  assert.equal(lessonParts("legacy", false, [])[0].segment.text, "legacy");
});

test("a long lesson covers successive source windows and retains the last section", () => {
  const plan = { minutes: 55, format: "narration", coverage: "sequential" };
  const long = Array.from({ length: 4800 }, (_, i) => "Topic " + i + " is important.").join(" ");
  const selected = { id: "notes", text: long, selected: true },
    short = { text: "Revision summary", selected: true };
  const omitted = { text: long, selected: false },
    sources = [selected, short, omitted];
  const chapters = Array.from({ length: 11 }, (_, i) => chapterSources(sources, plan, i));
  const offsets = chapters.map(([source]) => long.indexOf(source.text));
  assert.equal(offsets[0], 0);
  for (let i = 1; i < 11; i++) {
    assert.ok(offsets[i] > offsets[i - 1]);
    assert.ok(offsets[i] < offsets[i - 1] + chapters[i - 1][0].text.length, "windows overlap");
    assert.equal(chapters[i][0].id, "notes");
    assert.equal(chapters[i][1], short);
    assert.equal(chapters[i][2], omitted);
  }
  assert.ok(chapters.at(-1)[0].text.endsWith("Topic 4799 is important."));
  assert.equal(selected.text, long);
  assert.equal(
    chapterSources(sources, { minutes: 55, format: "podcast" }, 1),
    sources,
    "old reservations use the old input",
  );
});

test("a single in-flight preview is promoted and unrelated jobs are cancelled", async () => {
  const jobs = [];
  const queue = speechQueue(
    (part, signal, refresh) => new Promise((resolve) => jobs.push({ part, signal, refresh, resolve })),
  );
  const first = queue.select(0);
  jobs[0].resolve("first");
  await first;
  queue.warm(1);
  queue.warm(1);
  queue.warm(2);
  const next = queue.select(1);
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].signal.aborted, true);
  assert.equal(jobs[1].signal.aborted, false);
  jobs[1].resolve("second");
  assert.equal(await next, "second");
  queue.warm(2);
  void queue.select(7);
  assert.equal(jobs[2].signal.aborted, true);
  queue.clear();
  assert.equal(jobs[3].signal.aborted, true);
});

test("warm failures wait for explicit retry instead of a new paid request", async () => {
  let calls = 0;
  const queue = speechQueue(async (part, signal, refresh) => {
    calls++;
    if (part === 1 && !refresh) throw Error("lost connection");
    return "ok";
  });
  await queue.select(0);
  queue.warm(1);
  await assert.rejects(queue.select(1), /lost connection/);
  assert.equal(calls, 2);
  assert.equal(await queue.select(1, true), "ok");
  assert.equal(calls, 3);
  queue.clear();
});

test("corrupt and out-of-range progress cannot skip the lesson", () => {
  const start = { part: 0, seconds: 0, speed: 1 };
  assert.deepEqual(lessonPosition(null, 10), start);
  assert.deepEqual(lessonPosition({ part: 10, seconds: 90, speed: 22 }, 10), start);
  assert.deepEqual(lessonPosition({ part: 3, seconds: Infinity, speed: 2 }, 4), {
    part: 3,
    seconds: 0,
    speed: 2,
  });
  const saved = { part: 1, seconds: 9.25, speed: 1.5 };
  assert.deepEqual(lessonPosition(saved, 2), saved);
});

test("inline speaker cues and supplementary Unicode characters survive splitting", () => {
  const parts = spokenSegments("A: Why? B: Here's the answer.", true);
  assert.deepEqual(
    parts.map((part) => part.voice),
    ["alba", "marius"],
  );
  const source = "n".repeat(79) + "𝝀" + "n".repeat(79);
  const symbol = spokenSegments(source, false, 80);
  assert.equal(symbol.map((part) => part.text).join(""), source);
  for (const part of symbol) assert.ok(part.text.isWellFormed());
});
