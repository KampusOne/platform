# Direct messages, stories and project writing review

## Deployment order

The Worker needs the private tables from `20261217224002_stories_and_direct_hides.sql` before serving message reads. Install `20261217224006_writing_review.sql` after the provider-neutral receipt registry from `20261010140000_bachs_collection_cutover.sql`. These changes create no grants, charges or test accounts. For rollback, restore the earlier Worker before retiring either migration. Keep existing grant and receipt history intact.

## Message and photo privacy

A long press selects a conversation or message. Tap additional rows, or use Select all for loaded items in the current list. Delete for me hides selected messages or a whole conversation for the authenticated participant. The peer’s copy, receipts and moderation evidence remain unchanged. A new message after clearing a thread makes it visible again. Local unsent drafts remain on that device. Single-message actions still include an explicit Unsend option for the sender.

Stories and milestones are visible to the author, mutual followers and accepted direct-chat contacts at the same institution. Either direction of a block removes access. The list contains metadata only. Opening an item and retrieving its photo each require a fresh audience and expiry check. Images use private message uploads, an isolated JWT audience and a two-minute access URL. The 24-hour cutoff prevents subsequent access through story routes, including previously signed URLs. This is a visibility deadline. It does not purge database records or private storage objects.

## Writing review

English editing rules run locally for pasted text, DOCX, TXT and Markdown. The current limit is 160,000 characters and the preview lists up to 100 suggestions. Explicitly choosing PDF extraction sends up to 5 MB to the authenticated Worker for in-memory text extraction. Scanned pages without readable text are skipped and counted. The limit is 40 pages or 45,000 extracted characters. No external OCR runs. Exported reports use portable PDF fonts and transliterate accented text. Characters outside the supported set can appear as question marks.

The free preview makes no claim about authorship or plagiarism. The optional provider check is disabled by default. It has no checkout route. Existing Standard or Pro subscriptions do not confer Premium access. A trusted billing integration must issue an institution-scoped writing review grant backed by a verified payment reference. A single purchase grants one check. A Premium grant defines its own bounded allowance and validity period. Client fields cannot confer access.

### Provider adapter

The Worker reads `WRITING_REVIEW_ENABLED`, `WRITING_REVIEW_PROVIDER`, `WRITING_REVIEW_URL`, `WRITING_REVIEW_API_KEY` and `WRITING_REVIEW_SIGNING_SECRET`. Use a vetted HTTPS adapter and separate Worker secrets. The signing secret must be at least 32 characters and independent of API and session credentials. Keep the feature flag off until provider, billing and data handling have been verified. Setting it to `false` stops external reviews.

The adapter receives only `requestId`, `documentHash` and `text` in a bearer-authenticated POST with the request ID as its idempotency key. It returns a compact HS256 JWT with the configured provider name as issuer, `kampusone-writing-review` as audience, the request ID as subject, and signed `iat`, `exp`, `documentHash`, `reference` and numeric `aiPercentage` claims. The hash is the lowercase hexadecimal SHA-256 digest of the trimmed UTF-8 text. Missing signatures, mismatched digests and values outside 0–100 fail closed.

The Worker enforces ten attempts per account per hour for each operation. Provider requests time out after 35 seconds. A reservation holds a grant slot for up to 90 seconds. A failed verification releases it. Success persists the verified result and digest without storing the project text. Retrying the same request ID and content returns the confirmed result without spending another credit.

## Verification

The focused test commands were run locally with synthetic students, PGlite fixtures and a simulated provider. No external review service or live billing was exercised.

- From the repository root, run `node --test mobile/tests/writing-review.test.mjs tests/mobile-speed-countdown.test.mjs`.
- From the server directory, run `npm test -- --maxWorkers=1 tests/stories-and-hides.test.ts tests/message-read-count.test.ts tests/message-send-confirmation.test.ts tests/writing-review.test.ts`.
