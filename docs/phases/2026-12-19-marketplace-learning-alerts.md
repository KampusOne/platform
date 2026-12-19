# Marketplace tracking, tutorials, events and alerts

Deploy the Worker before the updated mobile client. The order list uses the existing phase 3 commerce gate and tables. These changes require no new migration. Rebuild the Android client to pick up the Expo default notification channel.

## Ongoing orders

The bag beside the cart reads `GET /v1/student/orders?summary=1` for a count. The trackable order list reads `GET /v1/student/orders?page=1`, in pages of 20. The Worker obtains both the buyer and campus from the authenticated session. Both responses exclude recipient details and handoff codes. Paid orders sort first. Pending payments stay visible for checkout recovery. Finished and cancelled orders remain in purchase history.

Tracking uses recorded fulfilment events. The list and timeline refresh on focus, on relevant live invalidations and through a bounded refresh while visible. There is no rider GPS feed.

The store gives the assigned rider the existing vendor pickup code. The customer sees their separate confirmation code after pickup changes the order to `IN_DELIVERY`. Store collection uses `READY` and vendor delivery uses `IN_DELIVERY`. Codes start masked and hide when the app backgrounds. Only reveal the customer code after receiving the goods. Legacy purchase clients still receive a code when handoff is available. Receipt sharing excludes it.

## Lessons and events

The catalogue groups a fetched page into full-width video rows and pairs of reading or audio materials. Paid resources continue through the existing access check. Sharing opens the resource listing. File playback follows player events and metadata, including paused seeks and portrait video. A protected cross-origin web embed uses its provider controls. A provider that withholds dimensions cannot trigger automatic portrait mode. Users can still select the layout.

The events directory uses a warm search panel, date artwork when a poster is missing, and layout-shaped skeletons. The inbox separates read state from time headings and opens ticket-specific links. Legacy support notices open ticket history.

## Android delivery

The notification handler presents visible alerts with high priority, preserves quiet reminders, and leaves data-only pushes silent. Alarm and inbox taps have separate handlers. The Android app registers the five existing high-importance channels with vibration, sound and badges. Existing choices, system notification permission, Do Not Disturb and device ranking remain in effect. The notification preferences screen reports quiet channels and opens Android settings.

## Verification

The focused checks passed with 71 mobile and regression tests and 15 Worker tests. Both projects passed TypeScript checks. The production web export was tested in Chromium with synthetic responses at widths of 320, 360 and 390 pixels. A vertical 180 by 320 test clip opened automatically in portrait and used the full 844-pixel viewport. The checks covered dark mode, the marketplace shortcut, code masking, ticket filters, events, resource actions and playback. These were selected flows from the browser harness.

Run the focused Node suites for catalogue pagination, learning playback and document recovery, learning order details, marketplace navigation, order presentation, notification routing, banners, registration and performance. In the Worker run Vitest against `tests/store-fulfilment-reviews.test.ts`, `tests/native-push-payload.test.ts` and `src/lib/push.test.ts`. The transactional fixture covers a buyer, store and two competing riders through reservation, successful pickup and delivery.

For browser checks, point `MOBILE_WEB_EXPORT` at the absolute export directory and `PLAYWRIGHT_MODULE` at the Playwright ESM entry. `CHROMIUM_PATH` can override the bundled browser. The synthetic scenarios in `tests/learning-order-browser.mjs` intercept remote requests and avoid live payments.

Before rollout, test clean installs and upgrades on physical Android phones. Check alert permission, user-silenced channels, vibration, ticket taps after force closing the UI, snooze and silent alarms. Verify drag, pause, replay, rotation and poor signal on both a vertical lesson and a hosted embed. Confirm the rider and customer codes on separate test devices. Browser checks cannot verify native delivery or haptics.
