# Your year, and a livelier voice, 29 December 2026

## Why
The owner wants a summary at the end of the year ("this is what you like, your longest streak, your most asked questions to Kira"), made from data that is kept during the year. He also wants the audio to sound like a person, with expression.

## Your year
- `mobile/app/your-year.tsx`: pages like a story. Days here and the longest run, time and the busiest hour, questions to Kira with subjects, posts and who saw them, the person somebody kept coming back to, a title, and one picture to share. A page appears only when it has something to tell, so a quiet year never shows zeros.
- On Today from 15 December until 31 January, Nigerian time. Closing the entry hides it for that year. `/your-year` works all year.
- `GET /v1/account/year` reads one database function, `app_private.year_summary`, about 15 ms for a person. Nothing is copied into a second store: days, posts, likes and questions are counted where they already are.
- Kira's conversations are deleted after ninety days, so subjects could not be counted at the end of the year. `year.topics` (once an hour) reads each new question once and keeps the name of the subject and a number, never the question.
- `POST /v1/account/year/card`: a 1080 by 1920 picture drawn by the portal from numbers alone (signed call, own audience). It is a private file of its owner, made again only when the numbers changed. No other person is named on it.

## Privacy
- Only the student sees the summary. Settings, Privacy and safety, "Summary of your year" switches it off: the counts are deleted at once and nothing more is counted.
- A deleted account takes its counts and picture along (trigger on `public.users`).
- The privacy text names what is counted.
- Nobody was told about it by notification. APK 0.3.61 has no such page, so a notification with that path must wait for the next APK, and sending one to everybody is the owner's decision.

## Voice
- `services/voice-direction.ts` prepares a script for the speech model: short pauses between thoughts, a breath before a long turn, a small laugh where the text itself laughs, and one line on how the speaker feels (question, warning, good news, explanation). Numbers, naira, times and course codes are written the way they are said.
- The Gemini voice gets the marks. The standard voice knows no marks, so it gets the same words with punctuation for the pauses. The transcript on the screen never changes.
- Made audio from before is not touched; new audio has a new key.

## Database
`20261229180000_year_summary`: three small tables, two functions and one trigger. Nothing existing changes.

## Tests
`server/src/lib/year.test.ts`, `server/src/services/voice-direction.test.ts`, `tests/your-year.test.mjs`.
