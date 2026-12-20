# Kira personal actions

Chat and Study route a small set of explicit app actions before model/allowance handling. The model cannot create alarms or notes by returning similar text, and documents do not authorize mutations. Other existing confirmation flows are unchanged.

- **One-time alarm:** Ask only for missing or ambiguous time, and use an activity name when supplied. The five minute clarification applies to a single current chat. An authenticated client request creates an owned personal alarm through the existing learning endpoint with a scoped replay ID. Kira reads the saved row and uses the native/Expo scheduler. Android's inexact fallback is not a successful exact-alarm receipt. Web reminds only while the app remains open. Recurring or complex alarm requests still use the existing review flow.
- **Formatted note:** Save the most recent applicable Kira answer via the owner's existing encrypted device notebook store. Preserve supported note headings and Markdown emphasis; chart titles and every value become readable note content rather than an interactive chart. The note receipt follows a read-back; only a signed-in owner can open it. Web notebooks are session-only.
- **Current class:** Read the learner's own saved timetable, calculate the current class or next upcoming class in campus time (Africa/Lagos), and distinguish empty results from unavailable data. Ambiguous “what am I having now?” needs recent class/timetable context.

## Device acceptance before rollout

1. In Chat and Study, request a one-time market alarm with a known future time. Verify one owned row, one scheduled native alarm, device receipt and audible alert with the app closed. Repeat with notifications and exact-alarm permissions disabled independently; verify there is no exact-alarm success claim.
2. Simulate a lost response after the alarm insert. Resend the same request and verify that returning the same alarm does not create a second record or native registration. Repeat a missing-time request; reply with the time and verify only one write. Verify negated or quoted requests do not create records.
3. Ask Kira for an answer with a heading, bold/italic text, a table and a chart. Say “save this as a note”; reopen the note, verify labels/values and style, relaunch on the same account and confirm persistence; switch accounts and verify the note is not shown.
4. Seed an owned class in progress, a later class and an archived class. Verify current and next answers, empty timetable and a disconnected API. Confirm the same campus-time result on a device configured for another timezone.

Release needs the learning route update and mobile build together. No migration is required. Unit checks do not verify a real phone, live API or delivery of an audible alarm.
