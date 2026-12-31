# KampusOne creator and checkout release

This change set is a candidate for staging. It includes Android source, the desk pages for prices and coupon creation, Worker routes and database migrations. No money moved, no production records changed, and no payout provider account or store approval was verified during local development.

## Access

Students can start a shop or teaching workspace from the marketplace, tutorials or profile. A new workspace is active for publishing with a separate business photo and name. It has no identity badge, bank approval or rider privileges. A draft application is hidden from the admin queue until submission. Each role requires its own review. The student flow requests NIN and student ID. The rider form also asks for bike or operating evidence. Nonstudent web applicants need their identity document. There is no facial capture on this intake. For a minor, guardian review remains part of the approval.

For a returning user, the verification form can prefill the existing business name, description and phone. Prior review status remains visible. A current NIN match, matching campus document and independent review are required for v3 approval. Older application records retain their original checks. Existing exclusive invitations can reuse a starter draft and continue to require valid invitation and staff review.

## Publishing limits

Unverified sellers and tutors each get five publications in their role across all campuses. A verified official guide is exempt from teaching limits only after the operator records its actual profile UUID in the private official_tutor_profiles allowlist. Do not take the guide's name as proof of ownership.

| Allowance | Free | Standard | Pro |
|---|---:|---:|---:|
| Verified products in seven days | 10 | 25 | 50 |
| Verified teaching materials and lessons combined in seven days | 6 | 12 | 24 |
| Stories in 24 hours | 20 | 40 | 80 |
| Active contributions | 5 | 10 | 20 |
| Upcoming events | 3 | 6 | 12 |

The paid-tier quantities and the initial seller cap are proposed defaults. Limits use rolling windows. Only the first publication of an item counts. Pausing, deleting or reconnecting cannot reset that publication. Linked ticket sales use the event slot only. Ending a contribution or event frees a slot and preserves history and exports. Gifts made through People in the existing desk affect those limits while active. Squad and Premium purchases stay disabled.

## Rollout

1. Back up and apply the six Neon migrations from 20261231140001 through 20261231140006 in order before enabling the new Worker and app. They deliberately reject unexpected versions of existing stored procedures. Rehearse using a current schema copy.
2. The platform owner can approve Standard at ₦500 monthly and ₦5,400 yearly with a 10% annual saving. Set the monthly discount to zero for the annual package. In the desk, select the university and use Plans and benefits, then Change price. Approve ₦1,500 minimum withdrawals for vendors, tutors and riders in Withdrawal rules. Apply to other schools using the existing copy-prices workflow only where fee policies match. This release preserves outstanding quotes, approved pricing records and active periods. The app blocks Standard purchases at the old list price.
3. New tickets and contributions add 5% to the buyer’s total. The organizer’s balance excludes the fee and any payment under review. Old quotes and receipts retain the amounts originally reviewed. The owner can review and submit a withdrawal from the contribution or via the event sales link. A verified role and its approved payout bank are required. There is no organizer minimum beyond a positive transferable amount and provider requirements. A rejected or failed withdrawal released by the ledger returns to the associated role wallet. A 100% Delivery code is valid only against an in-app delivery fare. Existing expiry, budget and per-account limits still apply.
4. Keep the existing payment and Connect prerequisites. In the deployed Worker, BACHS_AUTOMATIC_PAYOUT_DAILY_LIMIT_KOBO is an optional positive daily cap per account. A missing or invalid value keeps manual review. Only eligible verified Bachs vendors and organizer transfers can use automatic approval. No other role gains automatic wallet approval. The cap includes other reserved withdrawals in the preceding 24 hours. Review high-risk and over-limit activity manually. A provider acknowledgement alone does not establish settlement.
5. Before activation, use Bachs sandbox credentials to confirm the connected account, approved destination, transfer fee funding, lost-response retries, failed-payment release and reconciliation. Recheck the actual live account’s entitlements separately. The direct APK uses the existing payment flow. Play distribution still uses the project's consumption-only billing policy.

Provider references consulted during implementation include [Bachs payout initiation](https://docs.bachs.io/guides/payouts/payout-using-api), [reconciliation](https://docs.bachs.io/guides/payouts/reconcile) and [Connect fields](https://docs.bachs.io/connect/reference/fields).

## Verification boundary

The seven-test creator rehearsal restores the repository's schema in local PostgreSQL through PGlite. It exercises the migrations, unverified starts, plan gifts, limits, organizer payout reservation, duplicate prevention, approved daily caps, delivery coupon budgets and delivery pin access. The existing intake, events, service fee, Bachs checkout and pricing suites were also run locally with synthetic records and mocked network calls. Android interaction tests use the project’s component harness. No physical handset, real identity review, live bank transfer, Google Play billing or iOS purchase was tested.

## Delivery pins

An order with a current verified rider can display **Share a pin**. The buyer confirms the named recipient before Android requests foreground location. The app sends one fresh position, with reported accuracy of 75 metres or better. The customer's saved address, quotation, payment and route stay unchanged. The rider opens **Customer location** from Active rides to view the shared point, capture time, approximate accuracy and saved address. Riders use that address when no current pin or map is available.

The delivery API checks the current school and assignment on each read. Responses use private, no-store caching. A share expires after at most 10 minutes, or earlier when a reservation ends. **Stop sharing** deletes the pin and invalidates delayed upload requests. Delivery, cancellation and reassignment also delete the point. Expired points become unreadable immediately and normal five-minute upkeep removes expired rows in batches. While the rider screen is visible it checks for revocation every 12 seconds. It clears the map on loss of focus or a failed refresh. No background GPS permission is needed. Verify permissions, accuracy, revocation and expiry on two test handsets before turning this on for live deliveries.

## Exporting records

Owners can export verified paid students from a contribution using CSV or Excel. In event details, open ticket sales and choose **Buyers CSV** or **Buyers Excel**. These actions remain available after sales end. The app uses the native share sheet and deletes the temporary file after sharing. In the web build, the same choices download the file. Treat each file as private student data.
