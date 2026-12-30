# Kira measures the hours of a timetable

## Why

A test with the real picture model on 30 December showed where timetables went wrong. The model copies every word correctly, but it cannot count how many hours a joined box covers:

| Page | Classes with the right hours before |
| --- | --- |
| Times across the top, clean picture | 9 of 12 |
| The same page, photographed at an angle | 8 of 12 |
| Days across the top | 2 of 14 |

The second look, which asked for the same thing in other words, made the same mistake, so most classes were shown as doubtful. On a page with one level nothing else checked the hours.

## What changed

The model is good at saying where words stand. So the second look now asks only for that, and code measures the rest.

1. **Where the words stand.** `placesPrompt` asks for the box around every heading, day and class (`server/src/lib/timetable-places.ts`).
2. **Where the printed lines run.** `linesAround` in `packages/contracts/src/ruled-lines.ts` walks from the words to the lines on all four sides, and follows the row when the page is tilted. It runs in the private picture service that already prepares timetables (`portal/lib/private-timetable-image.ts`, operation `lines`), because opening a picture needs more computing time than the Worker has.
3. **Hours from columns.** `placeWeek` straightens the page, takes the columns from the headings, and reads off where each box begins and ends. The strokes of letters do not count as lines: a line must be seen from most headings, or go on past the words.
4. **Both together.** The copied table gives words, days and level, the measured week gives the hours (`withMeasuredHours`). A class that only one of them saw, or that could not be measured, is named: "Look at these again: …".

On an import, a week in which every box was measured is shown at once. Otherwise the older reader decides as before, and the copied week is its fallback.

## Measured

- The three pages above, with the model's real answers: 38 of 38 classes, all sure.
- The real faculty timetable of UNIBEN Engineering as a tilted phone photo, 200 level: 20 of 20, and still 800 of 800 when the word positions are shaken by up to 5 points in 1,000.
- 450 random pages with 6,632 classes on ruled paper (screenshots, tilted photos, thin lines, up to four levels): 98.8 percent exactly right, one class wrong without a warning.
- Coloured timetables without any lines work too, less surely. Then the days are checked against the copied table.

## Pages with several levels

The first live check on the real faculty photo (five levels, 65 classes) showed two more things: listing that many places takes the model more than a minute, and its plain copy puts classes into the wrong rows. So on such a page

- the pixels tell a crowded page apart in half a second, before any model is asked. The older reader, which cuts out the rows of one level along their printed lines, then reads it alone, now also in the chat with Kira. On an import whichever reader is certain first is shown;
- the level of a class is read from the printed row it stands in, not from the copy (`withPlacedLevels`);
- the older reader also looks a few pixels beside a column for its line. On a photographed page GST 212 and CVE 211 had become one box, and for 300 level CVE 311 ended an hour late even on the clean copy. Now both copies of the page give the same boxes in all 25 rows;
- when neither reader is certain, the student is asked for a better photo instead of getting a wrong week.

## When something is missing

The picture service being away, a page without lines or a model that answers without places never stops an import. The hours then come from the middle of the words and from the copied table, and the student is asked to check them.

A timetable now costs about 60 instead of 27 units of the free daily AI allowance, and reading takes 10 to 35 seconds.

## Checks

`server/src/lib/timetable-places.test.ts`, `server/src/lib/timetable-copy.test.ts`, `server/tests/remote-timetable-image.test.ts` (the real photo, through the signed service) and `server/tests/ai-study-provider.test.ts` (a whole import). The workflow "Verify complete timetable extraction" has a new case `measuredPhoto200` that runs the real model on the real photo. It can now be started for one case alone.

No database change and no new app version is needed.

When a thin line between two classes is missed, both names stand in one box. The two names of one course always stand together, so a pair of which one also stands alone, or that nothing joins, is not called sure: the student reads which hours to look at.

The picture service runs on the dashboard's web project. A change to `ruled-lines.ts` or `timetable-pixels.ts` is live only after the next web release, not with the Worker.

On 30 December the daily limit of 100 web releases was reached. 65 of them were previews of pull requests: the rule `"*": false` in `vercel.json` stops at a slash, so branches such as `claude/noah-draws` were published all the same. `"**": false` covers them. Only `main` is published now.
