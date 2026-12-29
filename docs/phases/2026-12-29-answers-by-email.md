# Answers by email, and a dark dashboard, 29 December 2026

## Why
A person whose post was taken down may never open the app again. They answer the email. The owner wants that answer to reach Noah, who follows up.

## The way of an email
1. A takedown sends an email with the reason and how to appeal (`tellByEmail`), next to the notification in the app. Groups too.
2. The person replies. Resend receives it at the address that the owner saved, and calls `POST /v1/email/webhooks/inbound`. The call is signed; without a valid signature nothing is read.
3. The call names the email but not its words, so the Worker fetches them from Resend. A key that may only send is named on the Noah page, with what to do.
4. `takeIn` keeps the new words and leaves out the quoted email below them. A person with an account gets a support request, or continues an open one. A reply to a decision becomes an appeal. Mail from somebody without an account waits on the Support page and in Noah's `support_inbox`.
5. Staff or Noah answer as always. People who wrote by email, or who cannot open the app now, get the answer by email too, in the same conversation in their mailbox.

## Limits
- An answer always goes to the address of the account, never to the address in the mail. When the mail service cannot confirm the sender, the request says so.
- Automatic answers and bounces are ignored. One mail is taken once. Forty mails a day from one address.
- The mail itself is kept for a year, or until the account is deleted. Its words live on in the support request, under the rules for those.
- Until an address is saved, emails do not invite a reply. They point to Help & support.

## Dashboard
- Controls, Noah and Slack, "Answers by email": three steps and the state.
- A dark look, next to the account at the bottom of the menu. Light stays the default. The choice is kept in the browser. Every pair of text and background is above 4.5 to 1.

## Database
`20261229160000_support_mail`: four columns on `noah_settings`. Both keys are encrypted and never leave the server.

## Not tested here
A real mailbox. The path was tested from the signed call to the answer with a stand-in for Resend.
