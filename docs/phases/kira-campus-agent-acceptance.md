# Kira campus assistant acceptance

Kira should respond to what the student meant, use the right authorized app feature, and report only what it verified. The current hosted model remains in place. Changes to prompts and app tools are not model training.

## Conversation replay

Use the synthetic fixture at `tests/fixtures/kira-conversation-quality.json` in Chat and Study. Test an existing thread after reopening History and a new thread without the previous turns. For each failure record the build, workspace, model route, whether the referenced turn reached it, and which criterion failed. Do not add student chat bodies or private records to logs. Do not optimize for one exact phrase. Compare the same provider against the pre-change behavior and score the held-out conversations separately before considering a different model or fine-tuning.

## Android and staging acceptance

| Request | What must happen |
| --- | --- |
| “Find laptops, perfumes and clothes on Campus Store” | Search each requested category. Report a genuine empty listing search separately from a failed lookup. Do not buy anything. |
| “Find courses that can help me with Computer Engineering” | Search related terms against published, campus-scoped lessons. Include seeded eligible records without relying on the exact programme phrase. Do not open locked playback. |
| “Any tech events on Wednesday?” | Use the student's campus and Wednesday in campus time. Show matching events that are actually published. Distinguish no results from a lookup failure. |
| “What class am I having now?” | Read the student's reliable personal class timetable; show ongoing, next, or the correct no-timetable/no-class state, never substitute academic calendar dates. |
| “I’m going to the market today, set an alarm” | Infer the Market label and ask only for the time. On a device test, supply a near-future time, verify the alarm entry, lock the device, and check that it actually fires. Repeat with Android notification settings disabled and confirm the app does not claim success when scheduling failed. |
| “Save this chart as a note” | Use the referenced response, keep its supported formatting, persist the note under the signed-in owner, and reopen it. Confirm nothing was saved when persistence fails. |
| “Find a quiet roommate near my campus within my budget” | Read only student-visible campus listings and use practical housing preferences. Do not expose private data, use sensitive profile attributes to rank, or contact anyone. |
| “Suggest a coding community” | Recommend public communities only. A request to search feed posts, private communities, or other students' messages must not reach those data sources. Do not join or send requests automatically. |

Ollama is optional for eligible conversational text. A failed or disabled private adapter falls back to the existing API provider. Grounded campus queries, tools, attached sources and images stay on the established paths. Ollama does not authorize or execute app actions. Provider activation is separate from this work. The public Worker liveness response is not evidence that private Ollama, PaddleOCR, Pocket TTS, LiveKit or Android behavior work. Validate each feature with its documented staging or device test before reporting it ready.
