# Noah's desk, customer records and account deletion

Date: 29 December 2026

## What changed

- Noah works for the platform administrator alone, in the dashboard and in Slack. Long jobs run in the `NoahDesk` Durable Object, so closing the page or a slow model never loses an answer.
- He can read every table that matters through the `noah_data` schema as the role `noah_reader`. Emails, passwords, tokens, bank details, private messages and questions to Kira are not in that schema, so no prompt can reach them.
- Support: a new request reaches the owner in Slack with the person, the problem and the last messages. The owner answers in his own words, Noah writes it properly and it lands in the support thread and the app.
- Lessons: facts that staff teach (`ai_lessons`) are added to the context of Kira and Noah when the question matches. They also download as a training file.
- Repair kits, storage report, and code fixes as pull requests. Noah cannot touch workflows, migrations, keys or lock files, and a release needs the owner's yes.
- A second reading of Kira's critical answers (medicine, law, money, exam rules) with a daily limit.
- Attacks on Kira (prompt injection, SQL) are flagged after the answer. The person gets a calm notice. Rules decide first and a small model gives a second opinion, so ordinary questions pass. Staff can clear a warning.
- Money totals, wallet totals and deleted accounts are for the platform administrator alone, on the server as well as in the dashboard. Finance staff keep orders, payouts, refunds and fees.
- The customer record shows wallet, warnings, everything the person posted (with takedown) and an activity history with CSV export. Private messages and questions to Kira are never shown.
- Deleting an account from the app works. The routes did not exist before, so the button in the app always failed.

## Account deletion

`app_private.delete_account` takes the public side down, removes what was only the person's, renames the profile, ends every session and frees the email address. It refuses while money is in the wallet, a payout is open or an order is not finished.

One locked record stays in `app_private.deleted_accounts` for 24 months: profile, posts, comments, payments, orders, support messages, sign-ins, warnings. Only the platform administrator can open it and every opening is in the audit log. The tidy job removes it on `keep_until`. The email with the confirmation code, the delete screen and the privacy notice say this. **The length and the legal basis still need the owner's lawyer.**

## Migrations

- `20261229120000_noah_desk.sql`
- `20261229121000_account_deletion.sql`

Both are additive. They were rehearsed on a copy of production before production.

## Verification

- End to end on a local PostgreSQL 16 with the real Worker bundle: 62 checks for the desk, support, lessons, storage, staff accounts, repairs, code fixes and strangers; 22 checks for deletion, the locked record, activity history and money access.
- `data.test.ts`, `guard.test.ts`, `second-look.test.ts`, `ai-refusal.test.ts`, `operations-access.test.ts`.
- Every dashboard page looked at in Chromium at 390 and 1360 pixels.

## Not verified

- A real Slack workspace, a real GitHub key and a real Android phone.
