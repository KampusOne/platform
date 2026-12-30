# Noah answers

29 December 2026. The owner wrote to Noah on Slack and in the dashboard for an evening. Noah did most of the work, and still answered nearly every message with "Noah could not think just now". This phase is about that, about alerts that never arrived, and about the name of the app.

## Why it happened

1. **A bug of ours.** After Noah used a tool, the next message to the model had no text (`content: null`). Cloudflare refused that second step with error 5006. The job was done, only the last sentence was lost. (Fixed on the same day in the release before this one, for Noah and for Kira.)
2. **The free AI allowance ran out** at about 19:30 Nigerian time: 10,000 units a day for Kira, Noah and voice together. One long answer that was read aloud used about 60% of it. The standard voice now stops after 1,000 characters a day unless the owner raises it.
3. **The backup was smaller than we thought.** Groq's free service allows 100 questions a day for each model since 14 December.

## What changed

**He knows more without a model.** `server/src/noah/quick.ts` answers from the data in a few milliseconds: people, money, posts, storage, what waits, who waits for support, one person's whole record, how an email is going, campus stories, trending posts, his list, tags, reminders, whether Slack works. An order that is beyond doubt is carried out the same way: a post link with "take it down" in the same or the next message, "put it back", "send it", "cancel", "post 1 and skip 2", "remind me tomorrow at 9 to …". Everything else goes to a model. When no model is free, a wider reading of the same rules is tried, then what his tools already found is told in words (`say.ts`), and only then the plain truth, with a promise that is kept: the question is answered later in the same chat.

**He thinks in more places** (`model.ts`): his own server when one is set, Gemma 4 on Cloudflare, gpt-oss-120b on Cloudflare, then three models on Groq. A place that refused rests for as long as it said. His desk waits up to 130 seconds for a free place instead of giving up, and takes messages that arrive while he works.

**He follows up.** "How's the email you sent going?" reports on the last email and never writes a new one. What arrived is asked from Resend every minute while something is open (`services/mail-arrivals.ts`), so no webhook is needed. A key that may only send cannot ask; Noah then says so. When a mailing is finished he tells how many have it in their inbox and whom it could not reach.

**He listens and looks.** A voice note in Slack is written down, shown as "I heard: …" and answered. A picture is described and stays in the talk, so the next message can be about it (`noah/slack-files.ts`). Only Slack's own file address gets the key. What a picture says is information, never an order.

**A question is no order.** "Should I take it down?" goes to the model. A bare "yes" or "do it" only answers the last thing he said and never sends something older that still waits.

**Alerts reach him.** Without a chosen channel they go to his direct message with Noah. When Slack is away they wait. The test message on Controls, Noah and Slack goes to the same place.

**Tags and a list.** `app_private.person_tags` and `app_private.noah_list`. Tags are on a person's record and in the filter of the People page, and an email can go to everyone with a tag. The list is in the chat, in Slack and on Noah's page.

**The name is KampusOne** in the dashboard, emails, notifications, the app and the map site. What Noah writes passes `ourName()`, so a model that splits the name is corrected.

**Songs.** The file check read only the first bytes and refused songs that are MP4 inside, whatever the name says. `lib/sound-file.ts` reads the whole file and accepts every MP4 or M4A with sound and no video, and MP3 files with rubbish in front. A WebM, Ogg, AMR or video file is refused with its real name. The licence field explains itself when it names only where a file came from.

**A crash.** An older chat whose prepared change was no longer among the latest hundred made Noah's page blank. A chat now loads its own changes.

## Database

`20261229220000_noah_notes`: two small tables, a view for Noah's own questions, a state column, one partial index. It only adds.

## Not done, and why

- **Views and likes that nobody made** are not built. They would mislead students and sellers and break the rules of the app stores. A boost shows a post to real people.
- **Real AI answers** were tried only a little, because the allowance of the day was gone. `noah.answered` in the logs says for every answer whether it was thought, quick or rescued.

## Checks

`server/tests/noah-answers.test.ts` (his real messages while every model refuses), `noah-desk.test.ts` (the queue, waiting, alerts by direct message), `noah-operations.test.ts` (tags, list, old chats, songs through the API), `src/noah/when.test.ts`, `src/lib/sound-file.test.ts`.

## Afterwards, the same evening

- **Reading aloud** was offered only while Cloudflare's voice worked, and the server spoke a test sentence every half hour to find out. The button vanished with the allowance, although the natural voice does not need it. Now real use decides: after every voice failed the button hides for twenty minutes, and nothing is spoken just to look.
- Noah's check of delicate answers (`second-look.ts`) is limited to 15 a day on the free plan, because one look costs about as much as three answers.
- "Lemme know when you're done" and "It's KampusOne, not Campus One" are answered without a model.
- **Google refuses the natural voice** with 403, so every reading aloud went to the costly standard voice. The log and the owner's page (Kira, Her voice) now say Google's own reason, without the key. A sample that plays clears the note.
- **The browser reads aloud by itself** when no studio voice is free: `lib/browser-speech.ts` and `components/browser-voice.tsx`. It costs nothing and prefers a Nigerian English voice. Lessons and podcasts can use it too. Android keeps its own device voice.
- **Looking for calls** on the web runs every 12 seconds instead of 6, only while the page is on screen and only while the live channel is not connected.
- Inside a support thread Noah still answers questions about numbers when no model is free.
- **Why Google refuses:** its free use is not available for the project behind the key, and billing is off there. So neither the natural voice nor Google's page reader works. Noah tells the owner once a week, and the Kira page says what to do.
- **A spare pair of eyes.** Without Google and with Cloudflare's daily allowance gone, nothing could read a photo, a result or a timetable. `lookElsewhere` in `lib/ai-take-over.ts` now asks the picture model on Groq (`qwen/qwen3.8-27b`, one look a minute, 100 a day). A question with a picture in the chat goes there too.
- The second model on Groq was asked without `reasoning_format`, which would have shown its thoughts to the student. It is hidden now.
- Kira's panel no longer turns into "About Kira" while it closes, and dates read "29 Dec 2026" instead of the American form.
- The browser check of buying something was red since the marketplace was redesigned. It opens the shop first now, as people do.
- **Noah knows Kira's eyes and voice.** The owner asked "Is OCR working currently" and heard that everything was healthy, while Google refused and the daily allowance was empty. `noah/senses.ts` now asks the picture model one word on the spot, reads why Google refuses and how many characters the standard voice has left. The answer comes without a model, and the same two facts are part of `system_health`.
- "How many email templates do we have" lists the seven starting points by name. They moved to `lib/email-templates.ts`, so the Email page and Noah read the same list.
- **Listening:** after a jump the line jumped back until the player's next report, and a second press on "Forward 15 seconds" counted from the old place. The goal now stays on the line until the player arrives there. A place chosen before the first play is no longer overruled by the saved one. Phones get this with the next Android build, the web app at once.
- The words of a story sit in the middle on the web as they do on phones, and the campus map says so when a browser cannot draw it.

## 30 December, early morning

- **The free AI allowance does not come back at 1 AM.** The price page names midnight UTC, and Noah promised that time. The account's own log shows another rule: requests were refused with 7,962 neurons since midnight and 10,474 in the last 24 hours, and again at 5:40 UTC with none since midnight. `lib/ai-allowance.ts` therefore writes down every use by the hour (in `ai_daily_usage`, no migration) and works out when there is room again. Noah says that time, and Kira's page shows how much of the allowance is used.
- **A promise is kept quietly.** When Noah could not think he kept the message for 1:04 AM and then gave up. Now he tries again until he can answer, for up to two days, and writes only then.
- **The same paragraph is said once.** After that one line is enough.
- **More without a model:** who sells, buys, posts, or uses the app the most; the best products and posts; schools, devices, paid plans, verified people, what people write to support about; where a page is and what to press; which buckets hold the files; the last post; Pidgin forms of the usual questions; a good night, an "OMG", his own name.
- Private messages are not counted for a ranking, and "delete all users" is refused in words at any hour.
- The bars on Storage and repairs had no words since the feed page used the same class name. They have their own now.
- **His backup was never asked.** In a longer chat many tool drawers were open, the request passed the size the backup can hold, and that place was skipped without a word. So "our backup is at its limit too" was not true: on 29 and 30 December the owner got the stock reply three times while the backup was free. A small place now gets the nearest tools first, in short words, with the last exchange and room for the answer. Stock replies are no part of the talk any more, and a request that still does not fit is written to the log as `noah.too_long`.
- "Why aren't you fast" is answered with the real reason.
- **The first real news round found two headlines.** All eight newspapers and Google News were marked as not answering. Every source had started its seven-second clock at once, while a Worker lets only six connections work and the others wait: one slow service cost all of them. Five sources are read at a time now, each with its own clock, the newspapers first, and a service that fails twice is left alone. The log says why a source failed (`news.sources_failed`).
- **Kira had the same hole.** In a long chat her request passed what the backup can hold, every place was skipped and the student read that she had reached her allowance. `lib/small-room.ts` makes a request fit for both of them: the oldest talk stays behind, tools are described in short words, and there is always room for an answer. What still does not fit is written to the log as `kira.relief_too_long`.
- A backup that refuses the form of Noah's tools is asked again without them, so he can still talk, and the log names the reason of a refused request.

### 30 December, after the first kept promise

- The Groq backup answered in production with 26 tools in about a second. That was the first real proof.
- The answer named a reason for being slow that was not true, because the model knew nothing about its own state. The instructions now say which models Noah uses and whether the free allowance has room, read fresh for every question.
- An answer that comes hours later begins with "You asked: ...". The words with which the clock starts a reminder are no longer stored or shown as a message of the owner.
- A promise to answer later first looks whether the data already knows the answer.

### 30 December, the second news round

- At 8 AM six of nine sources answered, 26 stories were found and two were ready. The owner got them as one message in Slack, with the words written by the backup, because the free allowance was empty.
- Google News refused our server (HTTP 503), and so did The Guardian (403) and Premium Times (503). News about single schools was asked only at Google, so there was none.
- **Google News and Bing are gone.** Their terms allow those feeds only for a person's own reading. The newspapers answer for one school (`/tag/uniben/feed/`) and for one subject (their own search as a feed) too, so Noah asks them directly. A paper without a page for a school has no news about it, which is no fault. BusinessDay and The Nation were added.
- What a paper files under a school belongs to that school, also when the headline does not name it.

### 30 December, 8:13 AM: an email with a wrong count

- The owner dictated "send all the users a 40 days to Christmas reminder". Noah prepared it and fifty people got it, five days after Christmas.
- `noah/calendar.ts` now reads every email, notice and news post before it is prepared: how many days, weeks or months it is to a feast (Easter included), a wish "in advance" after the feast, a weekday that does not belong to its date, and a date that does not exist. Noah says what is wrong and prepares nothing. When the owner wants it all the same he gets it, and the card carries the warning.
- A message that repeats a mistake to correct it passes.
- The instructions ask Noah to check other facts too, and to offer the right version.
