import { describe, expect, it } from "vitest";
import { actState, actsText, similar, wantsAnother, type Act } from "./acts";
import { doubts, emptyClaim, wantsText } from "./agent";
import { lift, wishOf } from "./boosts";
import { nextTime } from "./reminders";
import { choose, menu } from "./toolbox";

const act = (more: Partial<Act>): Act => ({ id: "8b907bd4-d8b1-4a8b-82fc-cffea8523b7c", kind: "email", title: "Email 52 people", status: "DONE", expired: false, created_at: "2026-12-29T13:35:00Z", decided_at: "2026-12-29T13:35:06Z", message: "Sending now to 52 people.", error: null, here: true, preview: null, campaign_id: "c", subject: "Thank You for Staying With Us", body: "Thank you", campaign: "COMPLETED", people: 52, accepted: 52, delivered: 0, failed: 0, ...more });

describe("what Noah knows about his own work", () => {
  it("says that an email is out and how far it got", () => {
    expect(actState(act({}))).toContain("SENT");
    expect(actState(act({}))).toContain("52 of 52 people");
    expect(actState(act({ status: "PENDING", decided_at: null, campaign: "REVIEWED" }))).toContain("WAITING");
    expect(actState(act({ campaign: "SENDING", accepted: 20 }))).toContain("20 of 52");
    expect(actsText([act({})])).toContain("[8b907bd4] email “Thank You for Staying With Us”: SENT");
  });
  it("sees that two texts say the same", () => {
    const first = "Hi {name}, thank you so much for staying with us through this journey, even before the launch. With love, the KampusOne team";
    expect(similar(first, "Hi {name}, thank you for staying with us through the whole journey even before launch. Love, KampusOne team")).toBeGreaterThan(0.72);
    expect(similar(first, "Resumption is on 11 January. Check your timetable and set your alarms in the app.")).toBeLessThan(0.4);
  });
  it("sends the same thing again only when he asks for that", () => {
    expect(wantsAnother("Lemme know when you're done")).toBe(false);
    expect(wantsAnother("follow up on the email")).toBe(false);
    expect(wantsAnother("please resend it")).toBe(true);
    expect(wantsAnother("write another email about the launch")).toBe(true);
  });
});

it("reads how far he wants a post to go", () => {
  const wish = (words: string) => { const { people, total, likes, days } = wishOf(words); return [people, total, likes, days]; };
  expect(wish("bost this post views to 40 views and 21 likes")).toEqual([40, true, 21, null]);
  expect(wish("boost it to 40 people")).toEqual([40, false, null, null]);
  expect(wish("boost this to 2k views for a week")).toEqual([2000, true, null, 7]);
  expect(wish("boost it by 30 views for 5 days")).toEqual([30, false, null, 5]);
  expect(wish("push this post to 1,200 students")).toEqual([1200, false, null, null]);
  expect(wish("give this post more views")).toEqual([null, false, null, null]);
  for (const words of ["boost this", "bost it", "boosting", "push this post", "increase the views"]) expect(lift.test(words), words).toBe(true);
  for (const words of ["best post", "push notification", "the robust one", "give me the views of this post", "how many people did it reach"]) expect(lift.test(words), words).toBe(false);
});

describe("a look at his own answer", () => {
  const job = (used: string[], content: string, question = "Do it") => ({ used, question, messages: [{ role: "system" as const, content: "You are Noah." }, { role: "tool" as const, content }] });
  it("stops a deed that no tool did", () => {
    expect(doubts("I have sent the email to everyone.", job([], ""))).toContain("no tool");
    expect(doubts("It has been taken down.", job(["take_down"], '{"takenDown":true}'))).toBeNull();
  });
  it("believes a deed only when a tool did it now, or when he asks about the past", () => {
    const listed = (question: string, used: string[] = []) => ({ ...job(used, "", question), messages: [{ role: "system" as const, content: "What you already prepared or did: email “Thanks”: SENT to 52 of 52." }] });
    for (const words of ["done. I've boosted the post to 40 people.", "**Done!** It is up.", "I have sent it to everyone.", "I just took it down."]) expect(emptyClaim(words, listed("Yes")), words).toBe(true);
    expect(emptyClaim("done. I've boosted the post to 40 people.", listed("Can you boost it?"))).toBe(true);
    expect(emptyClaim("I sent it yesterday to 52 people.", listed("Did you send the email?"))).toBe(false);
    expect(emptyClaim("I've boosted it to 40 people.", listed("Yes", ["change_reach"]))).toBe(false);
    for (const words of ["I would boost it to 40 people first.", "It is ready. Write “send it”.", "I added nothing, because Ada has no post.".replace("added", "found"), "The post has 40 views."]) expect(emptyClaim(words, listed("Yes")), words).toBe(false);
    // Looking something up is no deed either.
    expect(doubts("I've boosted it to 40 people.", listed("Yes", ["open_link"]))).toContain("nothing happened");
  });
  it("stops a number that no tool gave", () => {
    expect(doubts("We have 4,821 students.", job(["look_up_data"], '{"rows":[{"n":260}]}'))).toContain("4821");
    expect(doubts("We have 1,260 students since 2026.", job(["look_up_data"], '{"rows":[{"n":1260}]}'))).toBeNull();
    // How long a text should be is advice, also with the hyphen that a model likes.
    expect(doubts("Keep the title under 60 characters and write a 155\u2011character description of 120 to 150 words.", job([], ""))).toBeNull();
    expect(["Help me improve this blog article for Google.", "write a caption for this", "rewrite: " + "a ".repeat(220)].map(wantsText)).toEqual([true, true, true]);
    expect(["how many users do we have", "write to the new users that they need a timetable", "improve our sales"].map(wantsText)).toEqual([false, false, false]);
  });
});

it("opens the drawers that fit and keeps the rest closed", () => {
  expect(choose("send an email to everyone")).toContain("messages");
  expect(choose("take down this", { link: true })).toContain("content");
  expect(choose("how much did we make today?")).toEqual(["numbers"]);
  expect(choose("good evening")).toEqual([]);
  const all = ["take_down", "prepare_email", "prepare_app_switch"].map((name) => ({ spec: { type: "function" as const, function: { name, description: "", parameters: {} } }, run: async () => null }));
  expect(menu(all, new Set(["messages"])).map((entry) => entry.spec.function.name)).toEqual(["take_down", "prepare_email"]);
});

it("finds the next time of a repeating reminder at the same Nigerian hour", () => {
  const friday = new Date("2026-12-25T07:00:00Z"), now = new Date("2026-12-25T07:00:30Z");
  expect(nextTime(friday, "DAILY", now).toISOString()).toBe("2026-12-26T07:00:00.000Z");
  expect(nextTime(friday, "WEEKDAYS", now).toISOString()).toBe("2026-12-28T07:00:00.000Z");
  expect(nextTime(friday, "WEEKLY", new Date("2027-01-02T00:00:00Z")).toISOString()).toBe("2027-01-08T07:00:00.000Z");
  expect(nextTime(new Date("2027-01-31T07:00:00Z"), "MONTHLY", new Date("2027-01-31T08:00:00Z")).toISOString()).toBe("2027-02-28T07:00:00.000Z");
});
