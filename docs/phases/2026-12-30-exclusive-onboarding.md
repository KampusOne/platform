# Exclusive agent applications

[Exclusive](https://agents.kampusone.app/exclusive) and the vendors host alias keep the existing server campaign check before sign in. The six screens cover role, contact, public profile, services, availability and review. Vendors, tutors and riders share the flow. Returning users can resume in the same tab, including saved vendor and multi-role drafts from the older four screens. The illustrations use the same campus artwork as the public agent site.

The campaign still requires an authenticated account with an institution, adult eligibility and a reviewer decision. The exclusive request contains no identity upload, NIN or face photo. Payout checks remain separate. No migration or changes to the submission contract are needed.

[Regular onboarding](https://www.kampusone.app/agents) retains its identity and camera checks. A denied or interrupted camera session now offers a fresh request and guidance for browsers that retain a block. No recording starts automatically on returning from another tab.

Run the portal build followed by `node tests/exclusive-agent-roles-browser.mjs` with Playwright and Chromium available. Its synthetic API verifies all role payloads, draft recovery, validation, a second application, error recovery and a disabled campaign. The public site's `tests/agent-browser.mjs` exercises regular verification, a simulated denial followed by a successful capture and the mobile payout controls. No production applications or payouts are required.
