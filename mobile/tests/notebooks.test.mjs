import test from "node:test";
import assert from "node:assert/strict";
import { holdsQuestions, notebookInput, parseCards, speechScript } from "../src/lib/study-notebook.ts";

function sample(n = 2) {
  return {
    id: "a",
    title: "Electrical machines",
    chat: [],
    outputs: [],
    sources: Array.from({ length: n }, (_, i) => ({
      id: String(i),
      selected: true,
      kind: "note",
      name: "Lecture " + i,
      text: "Lesson " + i,
    })),
  };
}
test("deselection excludes a file, its media ID and previous mixed-source context", () => {
  const b = sample();
  Object.assign(b.sources[0], { selected: false, kind: "pdf", mediaId: "sensitive", text: "private" });
  b.chat.push({ question: "secret question", text: "secret answer", refs: ["0", "1"] });
  const request = notebookInput(b, "chat", "what next?");
  assert.ok(request.prompt.includes("Lesson 1"));
  assert.doesNotMatch(JSON.stringify(request), /secret|sensitive|private|Lecture 0/);
  assert.equal(request.mode, "study");
});
test("bounded excerpts include every checked source and prefer matching content", () => {
  const b = sample(12);
  for (const s of b.sources) s.text = "x".repeat(80000) + " impedance " + "y".repeat(15000);
  const req = notebookInput(b, "chat", "impedance");
  assert.ok(req.prompt.length <= 20000);
  for (const s of b.sources) assert.ok(req.prompt.includes(s.name + "\n"));
  assert.equal((req.prompt.match(/impedance/g) || []).length, 13);
  b.sources[2].kind = "pdf";
  b.sources[2].mediaId = "doc";
  const file = notebookInput(b, "summary", "");
  assert.equal(file.mediaId, "doc");
  assert.ok(file.extractedText.length < 50000);
  assert.equal(file.mode, "summary");
  assert.match(file.extractedText, /Selected excerpts/);
});
test("studio requires an explicit selection and bounded questions", () => {
  assert.throws(() => notebookInput(sample(0), "audio", ""));
  assert.throws(() => notebookInput(sample(13), "quiz", ""));
  assert.throws(() => notebookInput(sample(), "chat", "x".repeat(3001)));
  assert.match(notebookInput(sample(), "report", "").prompt, /structured academic report/);
});
test("cards preserve formulas and support common plain text, table and JSON responses", () => {
  assert.deepEqual(parseCards("**Q:** Voltage?\n**A:** I_1 * R\nQ: Charge?\nA: -1.6e-19 C"), [
    { front: "Voltage?", back: "I_1 * R" },
    { front: "Charge?", back: "-1.6e-19 C" },
  ]);
  assert.equal(parseCards("| Front | Back |\n| --- | --- |\n|Current|I|").length, 1);
  assert.deepEqual(parseCards('[{"question":"SI unit?","answer":"Ampere"}]'), [
    { front: "SI unit?", back: "Ampere" },
  ]);
  assert.equal(parseCards("Missing a question").length, 0);
});
test("a short lesson is speakable and a long response fits Android input limits", () => {
  assert.equal(speechScript("**Introduction** [2]\nAC and DC."), "Introduction AC and DC.");
  assert.ok(speechScript("Sentence. ".repeat(500)).length <= 3750);
});

const year = (session, words = "") => ["UNIVERSITY OF LAGOS", "PHY 101 " + session + " SESSION", ...Array.from({ length: 12 }, (_, i) => i + 1 + ". Calculate the " + (i === 6 ? words : "force") + " on body " + (i + 1) + " of session " + session + " when the mass is known and the surface is rough. (4 marks)")].join("\n");
test("an excerpt keeps whole questions and the year they belong to", () => {
  const b = sample(1);
  b.sources[0].text = Array.from({ length: 40 }, (_, i) => year(1980 + i + "/" + (1981 + i), i === 25 ? "impedance" : "force")).join("\n");
  const { prompt } = notebookInput(b, "chat", "impedance");
  assert.match(prompt, /Selected excerpts only/);
  const chunk = prompt.split("\n…\n").find((part) => part.includes("impedance on body 7"));
  assert.match(chunk, /PHY 101 2005\/2006 SESSION/);
  // Every question in an excerpt ends where it ends in the paper.
  for (const line of prompt.split("\n").filter((line) => /^\d+\. Calculate/.test(line))) assert.match(line, /\(4 marks\)$/);
});
test("one more like that finds the question that the last answer quoted", () => {
  const b = sample(1);
  b.sources[0].text = Array.from({ length: 40 }, (_, i) => year(1980 + i + "/" + (1981 + i), i === 30 ? "capacitance" : "force")).join("\n");
  b.chat.push({ question: "ask me one", text: "From your past question, question 7: Calculate the capacitance on body 7 of session 2010/2011.", refs: ["0"] });
  assert.match(notebookInput(b, "chat", "One more like it").prompt.split("[1] Lecture 0")[1], /capacitance on body 7/);
});
test("a past question is known from a note", () => {
  assert.equal(holdsQuestions(year("2018/2019")), true);
  assert.equal(holdsQuestions("LECTURE NOTE\n1. Introduction\nThe cell is the unit of life.\n2. Types\n3. Organelles"), false);
});
