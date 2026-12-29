import { expect, it } from "vitest";
import { readLater } from "./when";

/** Tuesday 29 December 2026, 9:20 in the evening in Nigeria. */
const now = Date.parse("2026-12-29T20:20:00Z"), read = (text: string) => { const found = readLater(text, now); return found ? [found.due.toLocaleString("en-GB", { timeZone: "Africa/Lagos", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(/,/g, ""), found.repeats, found.task] : null; };

it("reads when and what", () => {
  expect(read("Remind me tomorrow at 9 to call the printer")).toEqual(["Wed 30 Dec 09:00", null, "call the printer"]);
  expect(read("remind me to call the printer tomorrow by 5")).toEqual(["Wed 30 Dec 17:00", null, "call the printer"]);
  expect(read("Noah, remind me in 20 minutes to check the oven")).toEqual(["Tue 29 Dec 21:40", null, "check the oven"]);
  expect(read("remind me in two hours to drink water")).toEqual(["Tue 29 Dec 23:20", null, "drink water"]);
  expect(read("remind me on Friday at 7:30pm that the ambassadors meet")).toEqual(["Fri 1 Jan 19:30", null, "the ambassadors meet"]);
  expect(read("Every Monday at 8, send me the week in numbers")).toEqual(["Mon 4 Jan 08:00", "WEEKLY", "send me the week in numbers"]);
  expect(read("every day at 7am send me the sales of yesterday")).toEqual(["Wed 30 Dec 07:00", "DAILY", "send me the sales of yesterday"]);
  expect(read("every weekday at 6 in the evening tell me who joined")).toEqual(["Wed 30 Dec 18:00", "WEEKDAYS", "tell me who joined"]);
  expect(read("remind me tomorrow morning to post the poll")).toEqual(["Wed 30 Dec 08:00", null, "post the poll"]);
  expect(read("Remind me at 8 to call Ada")).toEqual(["Wed 30 Dec 08:00", null, "call Ada"]);
  expect(read("remind me tonight at 11 to sleep")).toEqual(["Tue 29 Dec 23:00", null, "sleep"]);
  // A date inside the task is not the time of the reminder.
  expect(read("remind me tomorrow at 9 to pay before Friday")).toEqual(["Wed 30 Dec 09:00", null, "pay before Friday"]);
});

it("leaves what is unclear to the model", () => {
  for (const text of ["remind me to call the printer", "remind me when Ada joins to welcome her", "remind me next month to pay the domain", "remind me on 5 January to pay", "send me the sales every Monday at 8", "what did you remind me about", "remind me today at 8 am to run", "every student should get an email"]) expect(read(text), text).toBeNull();
});
