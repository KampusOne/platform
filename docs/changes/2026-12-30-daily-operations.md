# Daily operations and website authors

The dashboard shares the same light and dark styles, table layouts, controls, transitions and reduced motion behaviour across rooms. Today and the Growth charts for today refresh every minute in a visible tab. Today labels a failed refresh and keeps the last successful reading for the same school. A change of school resets the overview.

Sales come from paid transactions and stay owner only. Sign ups show verified accounts. Sign ins count distinct users with successful auth.signin events. Each hour counts a person once, so adding hourly counts may exceed the daily total. Website visitors in the last five minutes count recorded visitor IDs sitewide and are available under All schools. The counters do not measure open tabs. Reports uses the daily report in Lagos time, including unverified registrations. It offers CSV download and milestone history.

Noah carries the requested school, metric and date through follow ups. Activity, sign ins, sign ups and website visits use separate data. An incomplete scan is reported as incomplete. Newsletter actions respect the chosen items and existing confirmation process. There is no training step or import of Slack conversations.

Under Content → Blog, select a published author or create a profile with a name and picture. A new blog profile stays off the public team page. Under Content → Team, edit visibility and photos. Matching uses the saved article name with case and spacing normalised. A rename leaves existing bylines unchanged. Edit those articles to select the new name. The Worker only resolves photos for published profiles. Existing access checks and conditional writes still apply.

No schema or secret changes. Release the Worker before the portal. Verify the public article byline field and the signed out boundary on the admin routes. The landing site consumes the optional portrait field. Browser checks in tests/dashboard-overview-browser.mjs and tests/website-team-browser.mjs use synthetic accounts. Server coverage includes website-team, noah-operations, noah-morning, noah-answers and moderation. See the exclusive onboarding phase record for the agent flow.
