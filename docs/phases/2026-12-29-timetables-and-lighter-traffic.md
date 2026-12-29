# Timetables read by copying, and lighter traffic, 29 December 2026

## Why
The owner says Kira is still weak at timetables. The records agree: 24 of the 39 timetable imports so far failed, mostly with "level not found" or a grid the model could not explain. He also wants the app to hold 10,000 users. A day with 7 people made about 17,000 requests, and most of them were bookkeeping: a pulse every 1.6 seconds in an open chat, one request for each half minute of use and one for each screen.

## Timetables
- `server/src/lib/timetable-copy.ts`: the model only copies the page, cell by cell. Hours, joined boxes, levels, rooms and lecturers are worked out in code. Four layouts are known: hours across, days across, a list by day, and a course list with days in it.
- `server/src/services/read-timetable.ts` takes two looks with different wording and compares them. What only one look saw is kept with a warning, so a person can check it.
- `routes/ai.ts` still starts with the careful reader. The copy reader runs beside it and is used when the careful reader fails. It becomes the first reader only after it has been measured with real pages.
- A level that is not on the page now gets an answer that names the levels that are printed there (`AI_LEVEL_NOT_FOUND`, 422).
- A question in Kira's chat with a picture of a timetable gets the worked-out week as facts.
- Fixed: a failed import kept the weekly credit, although the app says that no credit was used. The credit was held under the file and never given back. It is now returned unless a reading of the same file succeeded or is still running.

## Lighter traffic
- `POST /v1/usage/batch` and `POST /v1/student/events/batch` take up to 60 items. The app gathers use for two minutes and events for twenty seconds, and sends what is left when it goes to the background.
- Both batch routes and both old routes write with one statement. Installed apps keep using the old routes, and their answers are unchanged.
- In a direct chat the server tells the other side over the live channel when somebody starts or stops typing. An app with an open channel therefore asks every 30 to 60 seconds in a quiet chat, and not every 1.6 to 10 seconds. Without the channel nothing changes. Older apps ignore the new signal.

## Database
No migration.

## Tests
`server/src/lib/timetable-copy.test.ts`, `server/tests/academic-import-quota.test.ts`, `server/tests/october-intake-usage.test.ts`, `server/tests/operations-access.test.ts`, `tests/chat-pulse.test.mjs`, `tests/foreground-lifecycle.test.mjs`.

## Not measured yet
The copy reader has not read a real page with the real picture model: the free daily AI allowance was used up on this day.
