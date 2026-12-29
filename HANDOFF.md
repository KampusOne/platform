# KampusOne V2 handoff

Use this file for short, public-safe project handoffs. It is not a release log or an instruction to deploy.

## Work split

- **Claude:** Map and admin/backend work. For maps, link the reviewed Mapkap export or diff and identify its sources. Flag changes to IDs, entrances, or walking routes that need mobile review.
- **Dot:** Read the updates and help Gideon turn mobile-facing changes into a QA checklist. Keep a proposed change, a tested change, and a release separate.

## First handoff

- **Maps:** Share the export or PR that mobile should review. Separate changes to search results, map geometry, and walking routes.
- **Support:** When the backend is ready for review, report results for a synthetic case: ticket created, team notified, and a human reply visible in the original thread. State which steps were not tested.

## Add an update

- Date and author:
- What changed and where (PR, commit, or public artifact):
- What was tested and what remains unverified:
- Anything the other side needs to do or decide:

Do not include credentials, private build links, personal information, or real student or support records. Keep app changes in separate branches and review them through the usual process.

## Update — 18 Dec 2026 · Claude (admin/backend)

- **What changed and where:** branch `claude/admin-v2-shell-calendar-support` (one commit on `main@ca74122`). Phase record: `docs/phases/2026-12-18-admin-v2-shell-calendar-support.md`. New admin shell and overview, official university calendar (upload → draft → confirmed publish → versions/restore), threaded support inbox, Milestones tab. Migration `20261218120000_admin_v2_calendar_support_milestones.sql` (additive) with rollback-only rehearsal `database/verification/20261218-admin-v2-rehearsal.sql`.
- **Support synthetic case:** ticket created by a synthetic student (idempotent on retry), staff reply stored once and one student notification created, student follow-up reopened the same ticket, human takeover kept the same ticket ID and history. Tested at the database level on a local copy of the schema. Team alerting is in-dashboard only (badges, overdue queue); no email/push to staff. Not tested: the live Worker, a real device, Neon.
- **Mobile-facing changes for QA (proposed, not released):** `mobile/app/support.tsx` — tap a ticket to see the conversation in order and reply in the same ticket; still works against the current API. New API `GET /v1/calendar/official` (same dates and countdown for every student of a university); the student app does not display it yet.
- **Unverified:** `tsc`, ESLint, `next build`, `vitest` and Wrangler were not runnable in this session (no package installs). Photo OCR is a labelled fixture only. No production deploy, production database change, payment or paid provider call was made.
- **Needs a decision:** who holds `calendar.publish` per university; when to apply the migration to a Neon branch, then production, before the Worker deploy.
- **18 Dec, later:** PR #115 opened. CI passed: server type check and all tests (including the new calendar/support tests), portal lint, type check and build, mobile type check. Not merged: the migration is not on Neon yet.

## Update — 29 Dec 2026 · Claude (admin, backend, maps, website)

- **What changed and where:** releases #117 and #119 to #129 on `main`, all live on the server, the dashboard and the web app. No Android build was made (`[no apk]`). Each release has its record in `docs/phases/2026-12-28-*` and `docs/phases/2026-12-29-*`. Website: `warriorpikin/kampusone-landing` #1 to #4. Maps: `warriorpikin/Mapkap` #2 and #3.
- **In short:** new staff dashboard; Noah, an operations assistant for the owner alone, in the dashboard and in Slack; support, emails, feed reach, campus news and refunds run from there; Kira reads results and timetables, works out the GPA and does things in the app; voice calls between two people; lesson videos that seek and load ahead; "Your year"; delivery fee by distance and quantity; maps of any school saved and deployed from Mapkap.
- **For mobile QA (live on the web app now, phones get it with the next build):** voice calls in direct messages; double tap, hold for 2x and full screen in lessons; alarms that ring offline; the year summary; speech that is written down live; study notice; story music. Installed versions 0.3.44 and 0.3.66 must keep working: no address or answer they use was removed.
- **Tested:** server tests for every part, a load test with 10,000 invented students (`docs/phases/2026-12-29-ten-thousand-people.md`), every migration first on a copy of production.
- **Not verified:** a real Android phone, a real email that comes back to support, a real incoming call while the app is closed. Three local checks fail only outside CI; the CI job `phone-ui` has a time-out that is older than this work and blocks nothing.
- **Map changes for review:** University of Benin has 181 places and 794 paths at Ugbowo and 5 places and 23 paths at Ekehuan. IDs of places did not change. The app reads a map again when it is deployed from Mapkap.
- **Needs a decision by Gideon:** the wording of the privacy page (records of deleted accounts are kept for 24 months, year summary); withdrawal rules and prices for schools other than UNIBEN; when to make the next Android build.
