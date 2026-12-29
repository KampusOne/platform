# Noah follows through, groups, the feed as a competition, email looks, 29 December 2026

## Why
- Asked "let me know when you're done", Noah wrote the same email again, and 52 people got it twice. He only saw that something had been prepared, never how it ended.
- The owner wants to paste a link and say "take this down", see and close group chats, give badges, and choose what trends.

## Noah
- `noah/acts.ts`: the list of what he prepared or did, with how each one ended, is part of every question. The same email, notice or news post cannot be prepared twice within three days unless the owner's own words ask for that. A change replaces the waiting version.
- `prepare_email` takes `replaces` (change a waiting one) and `follows` (write again to the people who got an earlier one). A follow-up keeps the same conversation in the mailbox through a References header.
- `noah/follow-ups.ts`, every minute: he reports by himself when an email has reached everyone or a repair has passed its checks, and he keeps reminders, once or repeating.
- `noah/act-tools.ts`: open a link, take down, put back, groups, badges, reach, boosts, Trending, reminders. Only a link or ID that the owner wrote himself acts at once. What Noah finds waits for Confirm.
- `noah/toolbox.ts`: about a dozen tools are always there, the others open by topic. More room to think for hard questions. An answer that claims a deed no tool did, or a number no tool gave, goes back to him once before the owner sees it.
- Slack: the connection is checked daily, and hourly while something is missing.

## Groups
- `app_private.campus_groups` shows communities, study groups, group chats and classes in one shape. `decide_group` closes one or opens it again, tells the person who runs it why, tells the members that it closed, and writes the audit log. Nothing is deleted.
- Closed groups are refused on every group address and left out of every list. What people write in a private group is never shown to staff or Noah.

## Feed (`FEED_REACH`)
- `post_heat` keeps counts for recent posts, so reading the feed never counts likes again. `creator_reach` gives each creator a level from 1 to 10 every night: active days, breaks, reactions to their posts, helping others, takedowns. Verified accounts never fall below level 2.
- Each reader gets an own order: reactions for each view, freshness, who they follow and react to, department, the creator's level, and a little luck. A post that people like grows out of its level.
- A boost shows a post to real people until the chosen number has seen it. It never writes views or likes that nobody made.
- Staff can hold a post in Trending or keep it out. Students see Trending on the search page, and a single dot in the search field lists what they viewed.
- With the switch off, or for a page that began before the release, the older order still answers.

## Email and blog
- Seven email looks with a banner, a button and a table for time and place, with a live preview. A sent email has "Write a follow-up".
- An article takes several pictures at once. Large photos are made smaller on the phone first.

## Workflows
- The three checks that ask the live AI no longer run on each release. They used up the free daily allowance that students need. They run in the last hour before it is renewed, and by hand.

## Database
`20261229130000_email_design`, `20261229140000_reach_and_trending`, `20261229150000_noah_follow_through`. Additive. Two limits of the mailing settings are wider.

## Not tested here
A real Slack workspace, a real mailbox for follow-ups, and the feed with thousands of real people.
