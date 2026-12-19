import { test } from "node:test";
import assert from "node:assert/strict";
import { extractText } from "unpdf";
import { reviewWriting, readWordXml, applyWritingFix, mergeStyle, locatePages } from "../src/lib/writing-review.ts";
import { writingPdf } from "../src/lib/writing-pdf.ts";

test("word runs, Unicode offsets, citation checks and stale fix protection", () => {
  const body = readWordXml('<w:document><w:p><w:r><w:t>In order </w:t></w:r><w:r><w:t>to compare A &amp; B,</w:t></w:r></w:p><w:p><w:r><w:t>study both.</w:t></w:r></w:p></w:document>');
  assert.equal(body, "In order to compare A & B,\nstudy both.");
  assert.throws(() => readWordXml('<!DOCTYPE fake><w:t>Bad</w:t>'));
  const text = "📚\n" + body + "\nStudies show that this is very difficult. The the result proves that it works.";
  const report = reviewWriting(text);
  assert.deepEqual(report.findings.map(x => x.area), ["Clarity", "Evidence", "Tone", "Repetition", "Tone"]);
  for (const finding of report.findings) {
    assert.equal(text.slice(finding.start, finding.start + finding.excerpt.length), finding.excerpt);
  }
  assert.equal(applyWritingFix(text, report.findings[0]), text.replace("In order to", "To"));
  assert.equal(applyWritingFix("A different draft", report.findings[0]), "A different draft");
  assert.equal(reviewWriting("Studies show that the test can be repeated [1].").total, 0);
  assert.equal("aiPercentage" in report, false);
});

test("report is a parseable multi-page PDF with bounded suggestions and no invented estimate", async () => {
  const review = reviewWriting("In order to try the the same thing.\n".repeat(65));
  assert.equal(review.total, 130);
  assert.equal(review.findings.length, 100);
  const pdf = writingPdf(review, "Final (project) \\ edition", null, "2026-12-17");
  const { totalPages, text } = await extractText(pdf, { mergePages: true });
  assert.ok(totalPages > 1);
  assert.match(text, /Final \(project\)/);
  assert.match(text, /estimate unavailable/);
  assert.match(text, /100\. Repetition/);
  assert.doesNotMatch(text, /\d+%/);
});

test("The full manuscript is checked beyond the preview and references do not hide appendices", () => {
  const draft = "In order to report 3.5 volts.\n".repeat(105) +
    "References\nIn order to remove these citations.\nAppendix A\nThe the circuit didn't work.";
  const review = reviewWriting(draft);
  assert.equal(review.findings.length, 100);
  assert.equal(review.allFindings.length, 107);
  assert.equal(review.total, 107);
  assert.equal(review.counts.Clarity, 105);
  assert.equal(review.allFindings.at(-1).replacement, "did not");
  assert.equal(review.counts.Tone, 1);
  assert.equal(review.counts.Repetition, 1);
  assert.equal(review.sentences, 107);
  assert.equal(review.allFindings.some(issue => issue.excerpt.includes("citations")), false);
});

test("A malformed or missing provider result never prints a score", async () => {
  const review = reviewWriting("Keep the report concise.");
  const pdf = writingPdf(review, "Draft", { provider: "Example", reference: "", aiPercentage: 123 }, "2026-12-18");
  const { text } = await extractText(pdf, { mergePages: true });
  assert.match(text, /estimate unavailable/);
  assert.doesNotMatch(text, /123%/);
});

test("Kira pattern coverage stays grounded in the exact passages across long drafts, including the final paragraph", async () => {
  const draft = "  \n" + "The meter indicated that the circuit voltage was low today.\n".repeat(488) +
    "This section provides an introduction to the world of circuits.";
  const base = reviewWriting(draft);
  const source = draft.trim();
  const estimate = { kind: "style", provider: "Kira", reference: "test", stylePercentage: 0.2, words: 4890, marked: 10,
    flags: [{ paragraph: 489, start: source.lastIndexOf("This section"), end: source.length, words: 10, reason: "template" }] };
  const review = mergeStyle(draft, base, estimate);
  assert.equal(review.counts.Patterns, 1);
  const first = review.allFindings[0];
  assert.equal(first.paragraph, 489);
  assert.equal(draft.slice(first.start), first.excerpt);
  assert.throws(() => mergeStyle(draft, base, { ...estimate, stylePercentage: 98 }));
  assert.throws(() => mergeStyle(draft, base, { ...estimate, flags: [{...estimate.flags[0], end: 999999}] }));
  const {text} = await extractText(writingPdf(review, "Engineering", estimate, "2026-12-18"), { mergePages: true });
  assert.match(text, /0\.2%/);
  assert.match(text, /10 of 4890 prose words/);
  assert.match(text, /Paragraph 489/);
  assert.match(text, /Kira flagged a formulaic opening/);
});

test("local review names patterns and sources without inventing authorship", () => {
  const phrase = "It is important to note that the station restored power to 85% of our area.";
  const review = reviewWriting(phrase);
  assert.equal(review.counts.Patterns, 1);
  assert.equal(review.counts.Evidence, 1);
  assert.equal(review.eligibleWords, review.patternedWords);
  assert.equal("aiPercentage" in review, false);
});

test("original PDF page labels survive skipped pages and appear beside highlighted passages", async () => {
  const a = "In order to operate the generator.\n";
  const review = locatePages(reviewWriting(a + "The the generator."), [{page: 1, start:0}, {page: 3, start:a.length}]);
  assert.deepEqual(review.allFindings.map(i => i.sourcePage), [1, 3]);
  const {text} = await extractText(writingPdf(review, "Draft", null, "2026-12-18"), { mergePages: true });
  assert.match(text, /Source p\. 3/);
});

import { compareSource } from "../src/lib/source-comparison.ts";

test("exported similarity counts cover the reviewed draft and do not include the other document's private text",async()=>{
  const draft = "The engineer drained oil from the engine before dismantling the pump.";
  const other = "PRIVATE-FOOTNOTE " + draft;
  const review = reviewWriting(draft);
  const {text} = await extractText(writingPdf(review, "Practical", null, "2026-12-19", {
    overlap:compareSource(draft,other), draft, skipped:1, name:"Workshop (notes).pdf"
  }), {mergePages:true});
  assert.match(text,/Workshop \(notes\).pdf/);
  assert.match(text,/11 of 11 draft words matched/);
  assert.match(text,/Unreadable pages excluded/);
  assert.match(text,/engineer drained oil/);
  assert.doesNotMatch(text,/PRIVATE-FOOTNOTE/);
});
test("a comparison below the phrase threshold cannot produce a percentage",async()=>{
  const draft = "A short sentence.";
  const {text} = await extractText(writingPdf(reviewWriting(draft), "Test", null, "2026-12-19", {
    overlap:compareSource(draft,draft,false), draft, skipped:0, name:"Second draft"
  }),{mergePages:true});
  assert.match(text,/at least 12 readable words/);
  assert.doesNotMatch(text,/0%/);
});

test("the dedicated final page separates verified AI estimates, pattern checks and exact wording", async () => {
  const draft="In order to test the motor, students measured the load current.";
  const review=reviewWriting(draft);
  const pdf=writingPdf(review,"Lab report",{kind:"signed",provider:"Example",reference:"test-result",aiPercentage:24},"2026-12-19");
  const {text}=await extractText(pdf,{mergePages:false});
  assert.match(text[0],/DOCUMENT OVERVIEW/);
  const summary=text.at(-1);
  for(const fragment of [/Your revision plan/,/24%/,/AI estimate from Example/,/STYLE PATTERNS/,/EXACT WORDING/,/No source supplied/,/Checks with no flags/,/Review first/,/Auto fix suggestions/,/"In order to"/])assert.match(summary,fragment);
});

test("style flags and empty provider names cannot become AI percentages on the last page", async()=>{
  const review=reviewWriting("An introductory paragraph.");
  for (const estimate of [
    {kind:"signed",provider:" ",reference:"ref",aiPercentage:43},
    {kind:"style",provider:"Kira",reference:"example",stylePercentage:10,words:300,marked:30,flags:[]},
  ]) {
    const {text}=await extractText(writingPdf(review,"Lab",estimate,"2026-12-19"),{mergePages:false});
    assert.match(text.at(-1),/AI writing estimate unavailable/);
    assert.doesNotMatch(text.at(-1),/43%/);
  }
});
