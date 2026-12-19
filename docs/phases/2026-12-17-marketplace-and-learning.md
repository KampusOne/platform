# Marketplace and learning discovery in 0.3.55

Deploy the Worker before the mobile release for complete shop pagination and checkout enforcement. The release preserves the existing feature flags and database schema. No database migration is needed for these screens.

## Store

The shop directory requests `/v1/student/store?page=1&view=shops`. A page holds up to 24 distinct vendors. Each has up to two matching product previews, ordered by recency and photo presence. A single matching product fills the entire preview. The store and public business profile exclude products with zero stock. An approved category, active vendor, approved storefront, same institution and existing block checks still govern visibility.

Opening a vendor uses the same endpoint with `vendor=<profile UUID>`. Category options and pagination belong to that vendor. The cart continues to resolve eligible items separately, even while browsing another vendor. Against an older Worker, the app can only group products on the page it receives.

The app asks before replacing an existing cart with another vendor's items. The Worker checks product ownership on new quotes, quote retries and order creation. Existing orders keep their original fulfillment and payout records. Vendor profile editing now offers approved campus categories and validates them server-side. The profile editor retains its existing limits of eight labels and 50 characters per label. The comma-separated draft format cannot represent labels containing commas.

## Learning

The catalogue fetches page data and totals concurrently. It skips session reads for pages filled by materials, and skips billing checks when the entire page is free or included with a booking. The mobile list mounts material covers as rows enter the viewing window. The compact tutor directory requests six profiles. Expanded search retains full paging.

The tutor dashboard requests `/v1/agents/tutorials?view=dashboard`, which omits student records, file links and preview text. Session management and editing still request the full details. Local search and filters use the summary and show 12 rows at a time.

## Optional archival

The independent SQL operation in `database/operations/20261217-marketplace-listings.sql` defaults to preview. Use one explicit institution, actor, batch UUID and fixed cutoff per run. Review the counts, status breakdown, linked order items and digest before applying. This archives every non-archived product created by the cutoff, including drafts. It leaves accounts, business profiles, order items, media, reviews, balances and settlement records in place. The item disappears from the storefront, profile product list and seller manager.

Retain the original institution, cutoff and batch ID for `preview_restore` and `restore`. The operation records the prior status per listing in the audit log and refuses a partial restore if the archived set changed. Database publication checks remain active. Resolve any changed vendor or category eligibility before retrying a restore.

## Verification

Focused mobile tests cover shop selection, cart persistence and replacement, checkout, learning pagination, tutor actions and seller draft recovery. The isolated PostgreSQL tests include blocked and cross-campus discovery, rejected mixed orders, historical settlement, and preview, archival and restore with a linked order. Phone-width visual checks used React Native Web and synthetic data. Production loading time and physical device behavior remain unmeasured.
