# 31 December 2026: real questions from the student's own material, and the right readers for every story

Asked for by the owner while the morning's work was going out: teach from the uploaded material the way NotebookLM does ("from your past question, UNIBEN 2024/2025, question 3"), never forge a question, write a similar one when it is asked for, and give Noah groups of universities so that no story waits for a school.

## Studying with a source

- **The questions are read by code, not by a model.** `server/src/lib/past-questions.ts` finds the papers in a source: school, course, title, session, semester, the rule ("answer any four"), every question with its number, parts, marks and options, and the printed answers. Several years in one file stay apart. What the pages leave open the name of the file may fill, never a guess.
- **Kira gets a card of facts and one task.** `server/src/lib/source-teaching.ts` says whether the student wants the next printed question, the one on the table explained, a named question, a survey of topics or a new question in the pattern. A printed question keeps its words and its number and is named with its place. A new one is announced as new, "in the style of question 3".
- **A question with parts is asked whole.** Seen live: only part (a) of question 1 was asked, and "Next question" jumped to question 2. "Next question" now goes on with the part that is still open. 
- **Kira stays on the question on the table, also on her own.** Seen live: after a new question, "Show me the solution" solved the printed one. Her own question is now put in front of her word for word. When she has just asked something, the next message is read as the answer and marked. "One more like it" takes other numbers than the ones before.
- **Formulas arrive in what the app can draw** (`server/src/lib/answer-text.ts`). Seen live: `boxed{x = 2}`, `begin{cases}`, `[4pt]` and `>` as raw text. Installed versions never learn more LaTeX, so the server opens frames, puts cases below each other, writes chemistry and signs in Unicode and takes quote marks away. Code keeps every sign.
- **Quizzes** take printed questions first (`planQuiz`, `composeQuiz`). The words come from the paper, whatever the model returns, and each question says where it stands. The note says when the paper prints no official answers.
- **Audio lessons** ask two or three printed questions with their place in spoken words.
- **Notes without questions** are quoted by their page, and nothing is called a past question.
- The app offers "Next question", "One more like it" and "Show me the solution" (web now, Android with the next build).

## Who sees a story, a notice or an email

- **Groups.** `server/src/noah/places.ts` knows who runs a school (federal, state, private), what it teaches, and where it lies. A story goes to the school it names, else to its group ("Kwara businesses" to the schools in Kwara State), else to everybody. Announcements go to everybody.
- **No story waits for a school any more.** Stories that were kept with "No school is chosen" go out to everybody, with a new picture.
- **A group with nobody in it yet** is shown to everybody. **A named school** keeps its story once somebody from there has joined. Until then everybody sees it. Only a school that the owner chose himself keeps its story without readers, and Noah says so. "Show it to everyone" and "only UNIBEN should see it" move a story that is out (`moveStory`): one post stays with its likes, the others are archived.
- **The same event from two papers** is recognised by its names and figures.
- `prepare_news_post`, `prepare_email` and `prepare_notice` take groups. "ALL" is one post for everybody and no longer one for each school.
- Notices can go to accounts that signed up in the last hours and to accounts that lack a timetable, a school, a department or a picture. They can carry a button that opens a screen. Its words travel in the address (`/settings?button=Get%20started`), so installed versions open the right screen without knowing buttons.
- A notice that leads nowhere is stored without an address. The app cut such notices after three lines.

## Noah says only what is true

On 31 December at 8:36 Noah told the owner that a notice to three people had gone out. No tool had been used. Now:

- "I've prepared it" and "Should I send it?" need a prepared change behind them (`emptyPromise`), and a claim after a mere lookup is refused as well.
- He reads in his own list that no notice and no email went out lately.
- "Send it" after a draft that he has read sends exactly those words to exactly those people. Other words wait for another yes.
- "Send it again" repeats a notice without a model.
- "Do all new users have their timetable uploaded" is answered from the accounts, not from the screens people opened.

## The talk of 9:35 to 9:51

While this was being built the owner talked with Noah again. The free allowance was used up, so the small backup model answered, and he had to say everything three times. What came of it (`notice-words.ts`, `quick.ts`):

- **Words he has read go to the people he names next, at once.** "Send to Gideon too @warrior", "send it to the new 4 users since yesterday, also to gideon". A crowd of more than 25, everybody, or another number than he expects is shown first.
- **He sees where a notice arrives.** The card and the result say how many of the people have a phone signed in. "I didn't get anything" is answered with when, to whom, on how many phones and whether it was opened. That morning a notice had gone to an account without a phone.
- "@warrior" alone names a person, and "is the user name" belongs to it. "Send him a notification" asks for the words with the name of the person.
- "Resend it, I didn't get anything" sends a notice that was still waiting.
- A notice for "people who signed up and Gideon" can no longer be prepared for Gideon alone without a second look.
- "Since yesterday" and "the last 24 hours" are periods of their own (`2d`, `24h`).
- Every prepared message ends with what to write.
- The name of the app is put right again when a notice or a post goes out. One had said "KampenOne".

## Not changed

No migration, no new secret, no new switch. Email drafts can carry a `group` in their segment; the editor in the dashboard keeps it.

## The talk of 10:41 and 10:50

- "Help me improve this blog article" came back as "No 155-character figure appears in the response". The check for unknown numbers had sent the text back, and the small model answered the check. A text that he wants written or improved is no longer sent back for a number. Numbers that are not from his text stand below it instead, and lengths such as "155 characters" do not count.
- "Have they completed their profile now", an hour after a notice, was answered for all 56 accounts. "They" are now the people who got the last notice of that chat.
