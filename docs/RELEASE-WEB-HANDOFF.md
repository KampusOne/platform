# KampusOne website, support and admin handoff

The Android build, Worker, admin portal and public website ship separately. Apply the Worker changes before enabling the matching interfaces. This part uses existing PostgreSQL tables and needs no new migration. The public site is in the separate landing repository.

The paired website release branch is codex/web-release-067 in the landing repository. It keeps the current agent application fields and payout rules until the separate commerce migrations are ready. The proposed personal Standard price is labeled and paid checkout links are disabled. Google and email sign-in remain available. Before publication, confirm that visitors can use the browser app while there are no official store listings.

The combined Android branch contains overlapping work. Preserve the session-based fallback for older clients when integrating that branch later. Android 0.3.67 and later can open rich notice details after registering the device. Unregistered sessions and older versions retain the supported destination. Store listing configuration remains an owner action.

## Where things moved

| Task | Path and behaviour |
| --- | --- |
| See sales and student activity | **Today** at `/admin` opens with permitted financial and student metrics. Desktop has a collapsible left navigation and search. On a phone use the bottom bar and **Tools**. Existing detailed screens and their permissions remain in place. |
| Check sign-ins | **Today → Signed in today** opens **People** with unique successful sign-ins since midnight in Lagos, newest first. Session resumes do not count. |
| Check subscription revenue | **Growth → Sales** shows monthly recurring revenue (MRR) and its annualized value (ARR) alongside actual sales. A paid annual subscription contributes one twelfth of its price each month. Complimentary access and future periods contribute nothing. This is a current run rate. |
| Check study activity | **Growth → Product** has note and notebook creation counts for the selected period and cumulative recorded counts. Recording starts with compatible clients. It cannot reconstruct earlier creations or the number remaining after deletion. Only counts and activity labels are collected. |
| Grant access | The existing owner controls on a person's record support timed Standard and Pro access with a reason. |
| Talk to Noah | **Ask Noah** opens `/admin/noah` directly for the owner. The plug in the top bar opens **Connections** for Slack setup and alert preferences. |
| Publish store links | Select **All schools → Content → Website → Download buttons → Change**. Save an official Apple App Store link and a Google Play listing for `app.kampusone.mobile`. Leave either blank to keep that badge inactive. A published URL may take a short time to refresh. |

Home page badges and **Get the app** open `/download`. The public APK endpoint redirects there. The build and internal release artifacts are retained. Store URLs were left unconfigured during testing. The public site uses illustrative listings on 16 screen previews, separate from production data. Device artwork attribution is in the landing repository. Website audio controls and effects have been removed. The blog still advertises its XML feed to readers and indexing tools.

## Blog

1. In **All schools → Content → Blog**, choose **Write an article**. Supply a title and article text. Use **Save** for a draft. Drafts can suggest a title from the first sentence. Publication requires a title of at least three characters and either ten characters in the article or a cover image.
2. Select words and use the toolbar or Ctrl/Cmd+B and Ctrl/Cmd+I. The editor shows emphasis while typing and keeps the Markdown marks visible. Preview shows the rendered article.
3. **Attached media** lists each cover, picture, opening video and inline video separately. Remove one at a time. Removing a reference does not delete the underlying uploaded file.
4. **Publish** opens confirmation with an optional Lagos publication time. Search suggestions are advisory. Title, body, gallery, metadata and state now save in one database write. Duplicate web addresses and stale revisions get explicit errors.

## Support and moderation

- Website **Ask Kira** answers from guides first, including earning as an agent and account appeals. Signed-in users can select **Explain with Kira AI** to use one account request. Anonymous visitors can use the guides and email support, including when a suspension prevents sign-in.
- **Talk to a person** or **Appeal to support** opens an editable request. The user sends it explicitly. Kira does not file automatically. **My tickets** shows the shared support conversations, with replies and 30-second refresh while an open thread is visible. Staff reply in **People → Support**. The existing Noah support relay can pass ticket updates through a configured Slack account.
- Profile reports open private safety tickets. Repeat reports by the same person about the same profile on one Lagos calendar day return the original reference. Three distinct reporters on a profile or open post within 24 hours trigger a review alert. The queue suppresses repeat spike alerts for 24 hours and deduplicates post appeals by case revision. The alert links to the post or person. No automatic suspension follows a spike. Group and account appeals continue through support.
- The existing scheduled Slack dispatcher respects the configured channel and enabled categories. Enable **REPORT** alerts for post appeals and spikes. New spike alerts carry counts and links. The existing private ticket relay sends support text to the configured owner. No screenshot request or private evidence upload workflow was added here.

## System notices

**Today → Send notice** offers announcement, reminder, promotion, support and urgent templates. Pick recipients, add an optional public banner and choose an internal destination and button label. Review the audience and push option before sending. Noah can prepare equivalent notices for review. School selection and timetable import open their specific screens. The updated Android client opens the recipient's notice detail first. A count of registered phones does not confirm delivery.

## Verification

Both Next.js apps passed production builds, type checks and lint. Local Playwright checks covered mobile and wide layouts, guest guides, signed-in Kira opt-in and ticket retries, agent applications, portrait navigation, blog formatting, media removal, publication, sign-in filtering, direct Noah chat and notice confirmation. API checks used a disposable PostgreSQL-compatible test database, mock providers and UTC for the legacy Slack test. No real support replies, notifications, Slack messages or articles were sent. Live provider delivery, permissions on real phones, public store availability and production data remain rollout checks.

Browser scripts live under `portal/tests/release-browser.mjs` and `tests/` in the landing repository. They use locally installed Playwright with a running local Next.js server and intercepted API calls. The portal script accepts `PORTAL_PORT` and `PORTAL_CHROMIUM`. The website support and docs scripts accept `DOCS_PORT` and `DOCS_CHROMIUM`.
