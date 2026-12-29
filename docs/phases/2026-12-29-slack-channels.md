# Slack channels on the Noah page, 29 December 2026

## The fault
Slack showed as connected, but the channel list was always empty.

1. `GET /v1/admin/noah/settings` called `conversations.list` and turned every refusal into an empty list. Nothing was logged or shown.
2. It asked for public channels only, and the app settings never included `groups:read`, so a private channel could not appear.
3. The arguments were sent as JSON. Slack reads form fields for methods that only read, so `types` and `limit` had no effect.
4. Only the first page was read.
5. The production database held no Slack event at all, so the app in the workspace had no working event address. The page did not say so.

## What changed
- `server/src/noah/slack.ts`: read methods send form fields. The granted permissions are read from Slack's answer. Each known error has plain words.
- `server/src/noah/slack-check.ts` (new): checks the token, the permissions and every page of public and private channels. If only one of the two list permissions is missing, the other half is still listed. The result is kept in `noah_settings.slack_state` without keys or channel names.
- `GET /v1/admin/noah/slack/channels`: the live check, with Slack's error code, the missing permissions and the app ID.
- `PUT /v1/admin/noah/slack/channel`: takes an ID or a channel link. The channel is saved only after a message arrived in it.
- `POST /v1/admin/noah/slack/test`: a real test message. A refusal returns Slack's error.
- In Slack: "@Noah use this channel", "/noah here", or the owner inviting Noah while no channel is chosen. These work without any list permission.
- Alerts that Slack refuses are recorded and shown on the page.
- Dashboard: refresh button, manual entry, test message, the exact fault, and a repair guide that copies the full app settings.

## Tests
`server/src/noah/slack-check.test.ts`, and an end-to-end run against a stand-in for Slack: missing permissions, one missing permission, 432 channels on three pages, rate limit, refused token, no answer, joining, sending, a failed send, signed events, and no key in any answer, log or stored state.

## Not tested here
The real workspace. The bot token is encrypted and is not read outside the Worker.
