import { describe, expect, it } from "vitest";
import { actState, actsText, similar, wantsAnother, type Act } from "./acts";
import { doubts } from "./agent";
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

describe("a look at his own answer", () => {
  const job = (used: string[], content: string) => ({ used, messages: [{ role: "system" as const, content: "You are Noah." }, { role: "tool" as const, content }] });
  it("stops a deed that no tool did", () => {
    expect(doubts("I have sent the email to everyone.", job([], ""))).toContain("no tool");
    expect(doubts("It has been taken down.", job(["take_down"], '{"takenDown":true}'))).toBeNull();
  });
  it("stops a number that no tool gave", () => {
    expect(doubts("We have 4,821 students.", job(["look_up_data"], '{"rows":[{"n":260}]}'))).toContain("4821");
    expect(doubts("We have 1,260 students since 2026.", job(["look_up_data"], '{"rows":[{"n":1260}]}'))).toBeNull();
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
