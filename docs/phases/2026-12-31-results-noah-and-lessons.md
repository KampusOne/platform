# 31 December 2026: every course on a result, a Noah who does what he says, better audio lessons

Asked for by the owner in the morning: fix Noah from the talk of the evening before, results where 15 or 16 of 19 courses were read, a smarter audio tool, a smarter rating of the CGPA, and why uploaded music does not show in the Android app.

## Results

- **Why courses were lost.** The picture model sees any picture with about 265 tokens (roughly 650,000 points), so a whole page is always blurred for it. On tilted photos it slipped into the next row.
- **What happens now.** The picture service (`portal/lib/page-strips.ts`, operation `strips`) finds the printed lines, turns and straightens the page, evens the light and cuts it into strips that overlap by one line. Nothing is stored. `server/src/services/read-result.ts` copies the whole page and the strips side by side, `server/src/lib/result-looks.ts` joins them. Printed totals and averages decide where the copies differ, semester by semester. What is still open gets one more look at exactly that place: disputed courses, empty cells, printed line numbers that were skipped, totals that are larger than what was read. What nobody could decide is told to the student.
- **More that is counted now.** Courses with two names (`EEE 211/GET 201`) once, courses that were taken again every time, codes that are also words (`AGE 111`), and signs a camera confuses (`MTH 1l0`).
- **Late answers.** When one look takes longer than 8 seconds the same question is asked once more, and the first answer counts. When the strips alone meet every printed total and average, the other copy is not awaited.
- **Without the picture service** or our own model the page is read as before.
- Scanned pages of a PDF that hold a result go through the same reader.

Measured with the real model on eleven invented sheets (`scripts/fixtures/results`): 188 of 219 lines before, 219 of 219 in the last two runs. About 50 neurons for each sheet, 3 to 15 seconds.

## What a result means

`server/src/lib/result-insight.ts` works out the class, the distance to the next one, the costliest courses, open failures and repeated courses with both ways of counting. Kira explains these lines and calculates nothing herself. The scan screen shows them, and the CGPA page (`mobile/src/lib/degree-class.ts`) rates the saved record the same way. Classes are named only for the usual five point scale of universities and the four point scale of polytechnics, always as "usual" limits.

## Noah

- He can no longer say that something is done when no tool did it (`emptyClaim` in `agent.ts`). On 30 December he "boosted" a post this way and nothing happened.
- A pasted link with "boost it to 40 views" starts a real boost at once. "How is the boost going" and "stop the boost" work without a model (`boosts.ts`). Likes are never added.
- "Drop today's report" and similar words give the report at once, compared with the day before. "Used the app" means the same number in every answer.
- "Their profile info" gives department, level, joining time, use and activity of the people he just listed.

## Audio lessons

`server/src/services/lesson-writer.ts` makes a chapter in three steps: a brief of what the pages really say (most of them were read by a phone from handwriting), a script written from the brief alone, and a strict test of every statement. Refusals, signs, wrong lengths and broken speaker turns are sent back once. A source that holds only a title is announced as a general introduction. Pages nobody can read are refused before anything is spoken. `voice-direction.ts` now says Greek letters, units, fractions and small raised signs. Without our own allowance the chapter is written in one go by the backup.

## Music

Uploaded songs reach the app through `/v1/stories/songs`. The list came into the app's code on 28 December, the newest Android version is from 19 December and knows only its three built-in tracks. A new Android build is needed. The code of the web app has the list already.

## Not changed

No migration, no new secret, no new switch. Installed apps get the same answer shapes with extra fields.
