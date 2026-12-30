# Noah after a morning of real use

The owner talked with Noah from 8:27 to 12:11 on 30 December. Every wrong answer of that talk is a test now (`server/tests/noah-morning.test.ts`).

| He wrote | What went wrong | Now |
| --- | --- | --- |
| "Audit the feeds and check for offensive post" | A death threat of the minute before was not found. The word rules did not know "I'm going to kill you", and the AI that reads meaning was away without a word about it | More ways to threaten and insult are known, in English and Pidgin. Meaning is read by every free model, Groq included. When nobody can read it, Noah says how many posts were only checked for known words, and the automatic check reads them again later |
| A link and "How about this post" | He prepared a takedown | He opens it and says whether it breaks the rules, and which one |
| A link and "Take down this post, write that it's offensive" | A card to confirm | It is down at once. For a pasted link the slow tool is not on the table any more |
| "How many users signed in today", "Who and what school", "What are their names" | New accounts instead of visitors, a ranking of schools, "No logins recorded" | `who_was_active`: names, schools, minutes, device, last seen. A short question after such an answer is about the same people |
| "Send the newsletter posts to everyone by email, titled ..." | Four wrong answers, then an error | `prepare_headlines_email`: what the newsletter account posted since yesterday, with links and a button to the newsletter page. The posts are in his memory whenever the talk is about news |
| "Is there any now" (news) | "I will show the stories in a minute", then an empty message | He always reports back: which papers he read, how many headlines were new, what is already out |

## Under the surface

- **Fifty calls.** A Worker of the free plan may ask fifty other services in one run. Two news searches and an email together were more, so the email failed. After a big look round Noah now goes on in a fresh run.
- **One bad call.** A model that ran out of room left half a JSON text in the talk, and Gemma refused every request after it. Details of a call are always valid JSON now. A call that was cut off is asked for again without the long thinking.
- **Speed.** Gemma thought for 10 to 30 seconds before an ordinary message. Six real questions without that thinking got the right tool in one to two seconds. Hard questions go to gpt-oss first, which thinks in two or three seconds.
- The Guardian and The Nation refuse every request from a server and are out of the list.
- "Tell me" no longer opens the drawer with emails and notices, so ordinary questions stay short.
