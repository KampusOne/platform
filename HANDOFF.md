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
