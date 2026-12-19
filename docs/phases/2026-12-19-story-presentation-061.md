# Stories, profile and reports in 0.3.61

## Story publishing

Apply `20261219160000_story_presentation.sql` after the story reply migration and before enabling the updated Worker. Existing records keep their current values. The schema adds a bounded JSON object on the private stories table. The Worker accepts known canvas, font, text colour, size, position and highlight values only. Audio still comes from the three tracks bundled with the app. A signed media URL never appears in a DM reply.

Story publication uses the signed-in user's in-memory queue. Its job retains the same story ID and any confirmed media ID across retries. A screen can close or another composer can open without cancelling the first publication. Force closing the app may interrupt this work. Older servers can handle default stories and plain private replies. Unsupported styling fails explicitly if the server rejects the enhanced payload.

The viewer derives its presentation from the posted values. Paper is white in both display modes. Cross-account checks cover author and viewer, an outsider, another campus, changed style during retries, expired or deleted private media, invalid styles and active chat restrictions.

## Profile and notifications

The personal profile opens on Overview. Public profiles keep their public posts and visibility rules. The uploaded illustrated portrait is a manual choice with ID 31. Automatic fallback IDs 1 through 30 remain unchanged. The Worker and shared contract must ship together to accept ID 31. The sender's name and image open their profile. The notification itself opens its original destination.

## Plagiarism Test export

The local PDF uses an illustrated cover, a review map, an optional one-source comparison, editing notes and a final revision plan. The report separates an available provider estimate from pattern coverage and matching text. It shows no AI percentage when an estimate lacks a valid provider or reference. No provider is contacted by the PDF writer.

## Verification

The mobile type check and 44 targeted mobile tests passed. The Worker tests for stories, chat confirmations, account setup and migration compatibility passed. The five-page sample uses entirely fictional laboratory notes and was rendered for visual checks. These checks do not replace a test on two physical devices with opposite light and dark settings. Include photo and video upload retries, reply after expiry, a rejected DM, and a muted soundtrack in that test.
