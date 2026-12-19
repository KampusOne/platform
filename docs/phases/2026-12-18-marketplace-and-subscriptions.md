# Marketplace and prepaid subscriptions

## Marketplace

The shop directory keeps two spaced previews and one seller footer. Business display name, avatar, cover, biography, location and categories use the public profile projection. The operational pickup address remains the approved storefront address. The featured brand rail uses the institution’s existing ranked order, with gold, silver and bronze for the first three entries.

New rider quotes charge 100,000 kobo once per eligible order. Store pickup remains free. The customer total uses the displayed product prices and delivery less accepted savings. The existing product markup and provider accounting still apply. Route, package, campus and signed receipt checks remain in force. The V3 settlement contract stores the new flat tariff rule alongside route evidence. Existing saved quotes retain their original fare.

The seller dashboard groups inventory, search, status and category controls with sales and store management. Photo ordering, draft recovery, editing, approved category selection and pickup checks remain in the listing form. Rider pickup routing and handoff confirmation stay with the selected job.

## Prepaid plans

Apply 20261218090002_kira_prepaid.sql before enabling yearly access and receipt mail. Monthly purchases retain their approved campus price, and a zero-priced Standard catalogue entry has no payment button. The yearly option requires Bachs, an eligible active monthly price and the absence of a conflicting sale. Standard at ₦5,500 offers a year for ₦59,400. Pro at ₦6,000 or ₦12,000 offers a year for ₦61,200 or ₦122,400, respectively. No new admin approvals or price pointers are created. Premium and four-person Squad have no checkout or backend access grant.

The Worker binds each accepted amount and term to the owned immutable quote. Settlement verifies provider evidence, posts one journal, creates a one-month or twelve-month access period and queues a receipt atomically. Email delivery uses the existing transactional provider, a stable key per checkout and a database lease. The scheduled Worker retries pending deliveries. Manual investigation is appropriate for unsent rows after twelve failed attempts. Email failures leave paid access intact.

Plans remain prepaid, with no automatic renewal. Cancellation prevents early renewal and preserves paid access through the displayed end date. Undoing cancellation restores the existing seven-day renewal window. A new verified period begins after any current paid period. The Play distribution keeps its purchase restrictions.

For rollback, deploy the previous UI and stop creating new yearly quotes. Retain the settlement and receipt migration for outstanding quotes and paid periods. Removing those records would break the payment audit trail.

## Verification

The focused mobile navigation, product form and dashboard tests cover stock, category selection, cart recovery, checkout and rider handoff. Server pricing, catalogue, featured brands and rider finance tests use synthetic data. Subscription tests cover approved campus prices, mismatched terms, active-plan filtering, payment verification, exact period duration, cancellation and email retries. The Bachs and email adapters were mocked. Production settlement and inbox delivery require separate operational verification.
