# Noah, a faster Kira and a new dashboard

Apply the fourteen `20261228*` migrations in order before the Worker is deployed. They only add, so the Worker that is live today keeps working beside them. `verify-schema-proof.mjs noahRelease` stops a deployment without them. The merge commit must contain `[no apk]`, because a verified web release otherwise builds an APK by itself.

## Noah

Noah runs operations. He answers in the dashboard and in Slack, reads the same figures as the dashboard, looks for campus news, and prepares newsletter posts, emails, notices, takedowns, staff access and settings. Reading is immediate. Anything that changes something becomes a card that a person with the right permission confirms once; the card expires, and the confirmation is audited. He runs an open model on Workers AI and can be pointed at a private Ollama address in Controls, Noah and Slack.

Slack requests are checked against the signing secret and a five minute clock. Only staff who linked their account with a one-time code are answered. The bot token and signing secret are encrypted before they are saved and are never returned.

## Moderation

Public text is checked every five minutes with a word list and an open model that understands Pidgin, Yoruba, Igbo and Hausa. It only flags. A person decides, the uploader is told why, and an item can be put back. Private messages are never read. Pictures of deleted and removed items stop opening at their public address; reviewers see them through a link that lasts fifteen minutes. Pictures themselves are not checked automatically.

## Kira

Both plans use a stronger open model with tools for alarms, events, products, plans and credits, memory, campus dates and calculation. Answers arrive while they are written. Memory can be read and removed. The app keeps new alarms on the phone first and sends them later when there is no connection. Words appear while someone talks when the phone or browser supports it, and otherwise the normal recording is used without a question.

## Money

Delivery costs ₦800 to ₦2,000 by distance and quantity, with the limits in the dashboard. Prices, Bachs rules, withdrawal rules and delivery areas of one school can be copied to others. A withdrawal still needs an active rule and an approved bank account.

## Speed

The Worker runs beside the database and public files are answered at the edge. Staff access is read once for each request. Bulk email leaves a hundred at a time and a push to a school costs a few database trips instead of eight for each phone. On the free Workers plan one run may make 50 outside calls, so Android pushes are sent thirty in a run. After moving to the paid plan, add `"WORKERS_PAID":"true"` to `KAMPUSONE_FEATURES`.

## Rollback

Redeploy the previous Worker version and the previous Vercel deployments. Leave the new tables and columns in place. `public.media_objects.hidden_at` is ignored by the earlier Worker.
