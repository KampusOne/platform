# KampusOne 0.3.59 • Engineering handoff

This is a test candidate for Android ARM64, version code 89. The source builds on the saved 0.3.58 client and Admin V2 work. The integration patch starts at platform commit `ca74122511b13dbdbeda4f23fc933c1041df646a`. It includes those two earlier changes. Do not reapply them on top.

## What to exercise

| Area | What changed | What to check |
| --- | --- | --- |
| [Messages](2026-12-19-chat.md) | Bottom anchoring, reactions, haptics, five minute edits, multiline composition, group details, files and stickers | Send a voice note, replay it offline, change accounts and confirm that the previous recording is inaccessible. Open a PDF with an installed Android viewer. Confirm a small file uploads once and that an interrupted large transfer resumes. |
| [Calls](2026-12-19-voice-pilot.md) | One LiveKit controller for DMs and six member group rooms with server authorization, call history, ringing, minimized controls and reconnect handling | Start with consenting private testers. On two phones verify locked and unlocked ringing, decline, missed, Wi-Fi changes and call audio. Confirm group seat seven is refused and that the starter leaving does not close a populated room. Verify data and provider cost before opening enrollment. |
| [Feed, stories and profiles](2026-12-19-social.md) | Ranked All pages, bounded media, a continuous video timeline, story replies, music, activity and collapsing headers | Test a portrait video and an image on slow data. Verify the author sees likes and that opening a story reply takes the recipient to the correct thread. |
| [Study and Kira](2026-12-19-kira-inference.md) | Local time for one-off reminders, editable voice input, rich text, formulas, tables, bar charts, shopping search, notebook import, OCR and speech adapters | Confirm a cooking reminder in the device time zone. Open the saved schedule and confirm a single alert. Try a scanned course pack with a low confidence page and resume a chapter after going offline. |
| [Marketplace and lessons](2026-12-19-marketplace-learning-alerts.md) | Ongoing orders beside the cart, a status timeline, code visibility, receipts, full row videos, portrait playback and alerts | Verify buyer and rider see only the correct code. Compare the player position and seek controls after rotating and pausing. Confirm support, order and alarm taps reach the right destination. |
| [Operations and support](2026-12-19-operations-and-support.md) | Monochrome dashboard, navigation, trends and two-way tickets | Test different staff roles. Reply as an authorized agent. Open the student's notification and reply from the conversation. |

## Local media and previews

Private files use an account-specific cache. The encrypted index contains file references and expiry information. Media bytes live in the app's private cache directory. The ceiling is 192 MiB or 160 files, with a seven-day maximum offline window since the last access check. A known revocation clears the file. Changing account invalidates the session and cancels pending playback. The OS can evict cache files. A file must finish downloading before offline replay is possible. Live streams and protected lesson content retain their existing access controls.

A completed voice note keeps its native player for 60 seconds for quick replay. The file can remain cached after the decoder is released. Explicit Save creates a gallery item. Android Open passes a content URI to an installed compatible app. Files are never automatically copied into the public gallery or shared through a cloud viewer.

A signed-in link preview reads one public HTTPS page and at most one small thumbnail through the Worker, without forwarding account cookies or following redirects. Unsupported pages fall back to the host name. It skips recognizable login, reset, invitation and token links. Limit previews to 24 per minute per user. Set `LINK_PREVIEWS_ENABLED=false` to stop fetching previews. Link lookups leave unrelated read caches intact. The local sticker and GIF pack works without third-party credentials.

## Academic records and document checks

Choose Both for a single combined first and second semester transcript. Semester 0 represents these entries. The previous semester 3 retains its original meaning. A database trigger and API checks prevent a combined record and individual first or second semesters for the same student and academic session. The calculation weights grades by credit units.

Plagiarism test can compare a draft with one supplied source. Strict mode finds sequences of eight words, standard mode twelve. Shared words count only once. Punctuation and capitalization differences are ignored. Common expressions, headings and quotations can still match. There is no global document index. The separate writing review identifies specific passages. It reports an AI estimate only through a configured estimate provider. Never convert a style flag or source match into an authorship probability.

Both supplied DOCX reports and all 34 and 41 PDF pages yielded text. Each DOCX matched its corresponding PDF for 100% of draft words using the eight-word rule. Against each other the drafts shared one ten-word passage, approximately 0.1% by coverage. There were no authenticated detector scores to train or validate against. Screen previews use fictitious data. Figures in those screens are examples.

## Release order

1. Compare the candidate with the currently deployed Worker and database, including changes outside the source branch. Use a staging database first. Apply only outstanding migrations after verifying the 0.3.58 and Admin V2 prerequisites. Review the five new migrations in timestamp order.

   - `20261219010000_voice_pilot.sql`
   - `20261219020000_chat_edits.sql`
   - `20261219020100_support_reply_push.sql`
   - `20261219031500_story_replies.sql`
   - `20261219040000_combined_grade_records.sql`

2. Deploy the Worker before the updated portal and mobile client. The test APK uses the existing mobile API and can interact with real accounts. Use isolated accounts. Deploying the APK alone does not install API routes, database migrations or models.
3. Configure the private model host and authentication using the inference guide. Leave the model switches off until the host passes the smoke tests. PaddleOCR runs on Python and CPU libraries. Pocket TTS uses the Rust executable. Audio length is a target across chapters and long playback has not been timed end to end. The current lesson generator uses selected sources. It does not perform open web research.
4. Leave the voice pilot disabled until LiveKit, Android delivery, tester enrollment and device testing are ready. Android controls lock screen permissions, channel preferences, vibration and final notification ordering.
5. For a rollback, disable optional flags first. Let active rooms drain. Restore clients and the earlier server before considering any schema changes. Retain edited messages, source records and conversations. Do not discard combined semester records to undo a migration.

## Reproduce the checks

Use npm in each package. After installing dependencies in packages/contracts, mobile, server and portal, run the following from the repository root.

```sh
node server/scripts/cache-route-manifest.mjs
node --experimental-strip-types --test --test-concurrency=2 tests/*.test.mjs mobile/tests/*.test.mjs
(cd mobile && npm run check)
(cd server && npm run check && npm test -- --maxWorkers=2)
(cd server && node_modules/.bin/wrangler deploy --dry-run)
(cd portal && npm run lint && npm run build)
```

Use the inference guide for the optional CPU tests. The Android candidate requires a clean Expo prebuild with the new plugins. The repository's older release workflows refer to prior version numbers. Reconcile version, source, signing and distribution details before publishing. The supplied test package is not signed for Google Play.
