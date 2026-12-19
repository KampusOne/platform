# Operations dashboard and support conversations

## Changes

The admin shell uses local Manrope headings, monochrome controls, a collapsible sidebar and a mobile drawer. Open the permission-filtered tool directory with Explore tools, Ctrl+K or Command+K. Pins and sidebar state stay in session storage under the signed-in account. Access still depends on the existing server and workspace checks. Planned items stay disabled. User evidence and maps retain their original colours.

The overview charts use the current campus filter and existing report endpoints. The 7, 14 and 30 day views include today in Lagos. Week-over-week signups compare two complete weeks. The platform breakdown counts recorded events because one account can use several platforms. Charts include table views. The monochrome styles also cover shared tables, uploads, forms, reporting, campaign drafts and sign-in.

Students can start a ticket with a person or share the support guide transcript. Opening a ticket shows its ordered conversation, assignment notice and replies. A student reply reopens a resolved ticket. The app keeps unsuccessful drafts while the thread remains open and reuses a request ID when retrying unchanged text. Older servers without threaded support show a read-only fallback.

Staff see new messages through bounded foreground refresh. Opening a thread scrolls to recent messages. Reading older messages preserves the scroll position. The existing refresh button updates both the inbox and open conversation. Backgrounding and losing connectivity pause the polling budget.

## Rollout

1. Apply the existing Admin V2 migrations in order, including `20261218120000_admin_v2_calendar_support_milestones.sql`, before `20261219020100_support_reply_push.sql`. The latter queues one generic push per new staff reply and links it to the matching in-app notification. It does not resend past notifications.
2. Deploy the worker, portal and mobile changes together. The existing push scheduler, registered device and notification preferences determine delivery. Links use `/support?request=<ticket UUID>`. Legacy links open the ticket list.
3. Optionally set the server binding `SUPPORT_PUBLIC_NAMES` to a JSON object mapping staff UUIDs to approved public first names. For example, `{"00000000-0000-4000-8000-000000000001":"Gideon"}`. Missing or invalid entries display KampusOne Support. Student payloads omit staff addresses and identifiers.
4. To pause new support push jobs, drop the `queue_support_reply` trigger on `public.in_app_notifications`. Leave the ordered ticket history intact. Already queued jobs still follow normal dispatch rules.

## Verification

- The portal passed lint, TypeScript and the production Next build. The mobile TypeScript check passed.
- The operations, support, foreground lifecycle, milestone ladder and refresh52 suites passed 33 Node tests. The server Admin V2 suite passed four PGlite tests, including deduplication and private support links.
- Chromium with synthetic API data covered the overview, chart period, compact mode, search, mobile drawer, ticket link, staff reply and opening a campaign draft at widths from 320 to 1,400 CSS pixels. No email was sent.
- Production migration, live push delivery and native keyboard behaviour still require a release environment and device checks. The shared styles affect all admin workspaces. Individual page flows beyond those listed above were not exercised.
