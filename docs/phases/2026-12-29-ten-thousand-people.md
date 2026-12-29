# Room for ten thousand students, 29 December 2026

## How it was measured
A local PostgreSQL database with 10,000 invented people on 29 campuses: 30,000 posts, 1.7 million post views, 60,000 direct chats with 1.2 million messages, 600 groups, 600,000 notices, 1.5 million use records, 1.5 million screen events, 20,000 orders. The real Worker code ran against it, with the mix of requests that production recorded on this day. Nothing was tested against production.

Machine: two processor cores, shared by the app code, the database and the test itself.

| People at once | Requests a second | Half within | 95 of 100 within |
| --- | --- | --- | --- |
| 8 | 318 | 17 ms | 50 ms |
| 48 | 355 to 384 | 126 ms | 217 ms |
| 128 | 356 | 336 ms | 533 ms |

No request failed after the repair of the limiter below. Production's database may grow to eight cores (Neon Launch, 0.25 to 8 CU), so it is not the limit.

## What was slow, and is not any more
| Read | Before | After |
| --- | --- | --- |
| Search | 1,180 ms | 45 ms |
| Summary of the year | 1,360 ms | 7 ms |
| Newest feed, profile posts | 160 ms | 25 ms |
| Comments under a post with 4,000 comments | 178 ms | 43 ms |
| Message inbox | 23 ms | 2 ms |
| Alerts for Noah, every minute | 3,700 ms | 165 ms |
| Ranking of all creators, every night | 22 s | 2.5 s |
| Dashboard: payments | 14 s | 0.6 s |

- Orders, order items, direct chats, posts by author and use records had no index for their person.
- `status::text = 'ACTIVE'` made PostgreSQL expect one active account in two hundred. Two statistics correct that for all reads.
- Search, the newest feed, comments and the shop first choose the ids of one page and then read the details of that page only.
- Following asks the server once (`GET /v1/student/feed?following=1`). The app used to page through everybody's posts and drop most of them. Without the filter the app still does it the old way.

## Trips to the database
The Worker is far from the database: about 100 ms for each question. Every request asked again whether tables exist, because the answers were remembered for the request's own bindings. `server/src/lib/settled-schema.ts` holds the 47 questions that production answered with yes; `SCHEMA_SETTLED` turns it on. After a new migration, run `server/scripts/settled-schema.mjs`.
Comments, a post view, the own profile, the streak, the list of what needs attention and the milestones now ask together what they used to ask one after the other. Notices to other people go out after the answer.

## Repaired
- Two first requests of one person at the same moment could fail with an error in `consume_request_rate_limit`. Found by this test.
- `email_rate_windows` got a row every minute since October and was never cleaned (123,000 rows, the largest table). Old counters are removed daily.
- Kira and Noah lost their own model at the second step of every answer that needed a tool: the message with the tool call carried `content: null`, and Cloudflare refuses the whole request for it (error 5006). They fell back to the small free allowance of another service, which often refused too. Empty words are sent now.
- Of a sign-in that ended a month ago only the first row stays: when, where and on which device.

## What still limits the app
- Cloudflare Workers Free allows 100,000 requests a day. Seven people made 17,000. The paid plan (five dollars a month) includes ten million a month.
- Workers AI Free allows 10,000 neurons a day for everybody together.
- Staff reports over months of raw activity take some seconds with 1.5 million records. They do not slow the app.

## Database
`20261229210000_room_for_ten_thousand`: indexes, two statistics, three functions replaced, three columns on `app_private.year_counting`. No data changes.

## Tests
`server/tests/busy-campus.test.ts`, `server/tests/settled-schema.test.ts`, `tests/mobile-47.test.mjs`, `server/tests/campus-activities-mentions.test.ts`.
