# Admin V2 — operations shell, official calendar, support inbox, milestones (18 December 2026)

Author: Claude (admin/backend split in `collab/handoff`). Branch: `claude/admin-v2-shell-calendar-support`, based on `main` at `ca74122`.

## Audit: keep, fix, add

Checked against the checkout, not assumed.

- **Keep (unchanged, still reachable):** every existing admin workspace (agent approvals and document review, orders, payouts and withdrawals, revenue, reports, staff, broadcasts, map/campus tools, requirements tracker). They now sit under **All workspaces** in the new navigation with the same permissions, favourites and search. The previous overview (daily report, finance summary, GMV) moved to `/admin/summary`. Agent and engineering portals are untouched; so are the student app (one screen excepted, below) and the public landing site.
- **Fix — support ticketing:** the existing foundation (`public.support_requests`, `/v1/account/support`, `/v1/manage/support`) stored a single `reply` column that each staff reply overwrote, the student could not answer back, retries duplicated notifications, staff were never alerted, and nothing showed who handled a ticket. The foundation is extended (no second ticket system): `public.support_request_messages` holds the ordered conversation; tickets gain assignment, handler (automated/human), awaiting side, first-reply and resolution times, and a per-student request ID. All writes go through idempotent functions.
- **Fix — milestones:** the celebration popup acknowledged milestones on first view and they were gone. Reach dates are now stored and shown in a permanent Milestones tab; the popup links to it.
- **Add:** V2 shell and overview; official university calendar (upload → extraction → editable draft → confirmed publication → versions/restore); staff support inbox; Milestones tab; plan pages for Events & Moderation, Kira & Studio, Payments and App Health.

## What changed

| Area | Files |
|---|---|
| Migration (additive, re-runnable) | `database/neon/migrations/20261218120000_admin_v2_calendar_support_milestones.sql` |
| Rollback-only rehearsal (synthetic) | `database/verification/20261218-admin-v2-rehearsal.sql` |
| Worker | `server/src/routes/admin-v2.ts` (attention, milestones progress, calendar admin), `routes/manage.ts` (staff inbox), `routes/account.ts` (student thread), `routes/calendar.ts` (`GET /v1/calendar/official`), `routes/website.ts` (download count), `lib/official-calendar-parse.ts`, `lib/milestone-ladder.ts`, `lib/admin-access.ts` (permissions), `lib/google-analytics-reporting.ts` (all-time views) |
| Portal | `components/ops/*`, `app/ops.css`, `app/admin/{page,calendar,support,milestones,moderation,kira-studio,payments,app-health,summary}`, `components/portal-shell.tsx` (admin uses the new frame), `lib/admin-modules.ts`, `lib/api.ts` (`portalBlob`) |
| Student app | `mobile/app/support.tsx`, `mobile/src/lib/support-requests.ts` — tap a ticket to read the conversation and reply in the same ticket. Works with the current API before the migration (falls back to the single reply). |
| Inventory | `docs/cache-route-manifest.json` regenerated (16 new routes, all `fresh`) |

### Roles (server-enforced)

New permissions: `calendar.view`, `calendar.manage` (upload/edit/discard drafts) and `calendar.publish` (publish/restore). `INSTITUTION_ADMIN` gets view + manage, not publish; platform admins get all. Publishing requires the publish permission **and** the draft's own university in the operator's scope. Support keeps `support.view` / `support.manage`; assignees must hold `support.manage`. `/v1/admin/attention` needs `overview.view`, and each item inside it is computed only for permissions and universities the operator holds. Platform-wide failure counts (email outbox, Kira) are shown only to all-university operators.

Support assignment is campus-scoped: `app_private.support_staff_for_institution(campus)` lists active accounts with `support.manage` for that campus (an active `staff_access` grant for the campus or all campuses; otherwise a global `PLATFORM_ADMIN` or a campus `SUPPORT` role). The staff picker, the assignment API and the `support_assign` function all use it, so an assignee from another campus is refused even if the Worker check were bypassed. Tickets without a campus can only go to all-campus staff.

Audited actions: draft created/saved/discarded, calendar published/restored (inside the transaction), support replied/assigned/taken over/status changed.

### Calendar rules

- Extraction never guesses. PDF text is read with the existing `unpdf` reader (no network call). Rows with no date, no year, an ambiguous `dd/mm`, an impossible date, a reversed range or a weekday that disagrees with the date are left empty or flagged.
- Photo OCR is **not connected**. With `CALENDAR_OCR_PROVIDER=fixture` outside production, a photo produces rows from a clearly labelled synthetic fixture (UI shows a warning; the draft records `FIXTURE`). In production a photo is stored for side-by-side manual entry.
- Publication requires an explicit confirmation, the latest draft revision and zero unresolved rows (checked in the UI, the Worker and the SQL function). It creates a new version, keeps the previous one, records publisher and time, and never writes `student_calendar_events`.
- `GET /v1/calendar/official` returns the current version for the student's own university plus a countdown computed only from that calendar.

## How to run

1. Apply the migration to a Neon branch, then run the rehearsal on it: `psql "$BRANCH_URL" -v ON_ERROR_STOP=1 -f database/verification/20261218-admin-v2-rehearsal.sql` (prints `admin v2 rehearsal passed`, rolls back).
2. `cd server && npm test` (includes `tests/admin-v2-calendar-support.test.ts`), `npm run check`.
3. `node --experimental-strip-types --test tests/official-calendar-parse.test.mjs tests/milestone-ladder.test.mjs tests/support-requests.test.mjs`.
4. `cd portal && npm run lint && npm run check && npm run build`; open `/admin`, `/admin/support`, `/admin/calendar`, `/admin/milestones`.
5. Local photo OCR fixture: set `CALENDAR_OCR_PROVIDER=fixture` in `server/.dev.vars` (ignored when `ENVIRONMENT=production`).

Before the migration is applied, the new screens degrade honestly: support falls back to the single-reply list, calendar shows "not connected yet", milestones show today's date for observed levels and say so.

## Evidence

Run in this session (no network package installs were available, so the npm-based toolchain could not run):

- PostgreSQL 16 built from the repo's own schema snapshot (`server/tests/fixtures/database-schema.json`) plus the same migration list as `server/tests/helpers/database.ts`; the new migration applied twice (re-runnable); the rehearsal passed: flagged draft blocked, stale revision rejected, two UNIBEN accounts with different personal calendars received identical official items, a UNILAG account received none, personal calendars unchanged (fingerprint), v2 → restore v1 created v3 with v1's rows, three calendar audit rows, idempotent ticket submission, retried staff reply stored once with one notification, another student refused, takeover kept the ticket ID with one system note. Legacy single replies backfill into threads.
- All new SQL used by the routes executed against that database (syntax and column check).
- Node tests: parser (6), milestone ladder (3), support transcript (4) — all pass. Full root suite: 410/413; the 3 failures exist on `main` without these changes (missing deps) or are a timing test that passes alone.
- Portal components bundled with esbuild and rendered in Chrome at 1440×900 and 412×915 (Android) with synthetic data; no runtime errors; no horizontal overflow on Android.

CI on PR #115 (commit `770d809`): server `tsc` and all 141 vitest files passed, including `tests/admin-v2-calendar-support.test.ts` (migration re-run, full rehearsal, legacy backfill); portal ESLint, `tsc` and `next build` passed; mobile type check passed. `Workers Builds: platform` fails on every recent PR and is unrelated; `Workers Builds: platformp` passed.

## Still mocked, blocked or not connected

- Photo OCR provider (fixture only). Student app does not display the official calendar or its countdown yet (API exists).
- Moderation: only Feed post reports exist in this checkout; there is no report review screen yet. Events, Padi listings and Stories reports, event cards, external registration links and paid-event tickets are not in this checkout.
- App Health: deployed versions, request errors and slow routes need telemetry/a release manifest. Kira per-account usage, failed audio jobs and cost are not exposed. Studio video stays paused.
- Payments: "paid but no ticket" needs event ticketing, which is not in this checkout. Live checkout, payouts and refunds are not touched.
- Support staff alerts are in-dashboard (badges, overdue queue, overview); no email/push to staff is sent.
- Downloads count from the migration date; website views need GA4 reporting enabled.

## Next

1. Moderation queue (Feed first, then Events/Padi/Stories once their report tables land) with reasons and action history.
2. Show the official calendar and countdown on the student Today screen.
3. Connect an OCR provider behind the adapter with quota, timeout, kill switch and failure state.
4. App Health telemetry (Worker analytics) and a release manifest.
