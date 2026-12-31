# 31 December 2026: real questions from the student's own material, and the right readers for every story

Asked for by the owner while the morning's work was going out: teach from the uploaded material the way NotebookLM does ("from your past question, UNIBEN 2024/2025, question 3"), never forge a question, write a similar one when it is asked for, and give Noah groups of universities so that no story waits for a school.

## Studying with a source

- **The questions are read by code, not by a model.** `server/src/lib/past-questions.ts` finds the papers in a source: school, course, title, session, semester, the rule ("answer any four"), every question with its number, parts, marks and options, and the printed answers. Several years in one file stay apart. What the pages leave open the name of the file may fill, never a guess.
- **Kira gets a card of facts and one task.** `server/src/lib/source-teaching.ts` says whether the student wants the next printed question, the one on the table explained, a named question, a survey of topics or a new question in the pattern. A printed question keeps its words and its number and is named with its place. A new one is announced as new, "in the style of question 3".
- **Quizzes** take printed questions first (`planQuiz`, `composeQuiz`). The words come from the paper, whatever the model returns, and each question says where it stands. The note says when the paper prints no official answers.
- **Audio lessons** ask two or three printed questions with their place in spoken words.
- **Notes without questions** are quoted by their page, and nothing is called a past question.
- The app offers "Next question", "One more like it" and "Show me the solution" (web now, Android with the next build).

## Who sees a story, a notice or an email

- **Groups.** `server/src/noah/places.ts` knows who runs a school (federal, state, private), what it teaches, and where it lies. A story goes to the school it names, else to its group ("Kwara businesses" to the schools in Kwara State), else to everybody. Announcements go to everybody.
- **No story waits for a school any more.** Stories that were kept with "No school is chosen" go out to everybody, with a new picture.
- **A group with nobody in it yet** is shown to everybody. **A named school** keeps its story, and Noah says when nobody from there has joined. "Show it to everyone" and "only UNIBEN should see it" move a story that is out (`moveStory`): one post stays with its likes, the others are archived.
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

## Not changed

No migration, no new secret, no new switch. Email drafts can carry a `group` in their segment; the editor in the dashboard keeps it.
