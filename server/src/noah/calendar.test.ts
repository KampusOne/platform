import { describe, expect, it } from "vitest";
import { calendarFaults, insists, wrongDates } from "./calendar";

const at = new Date("2026-12-30T07:12:00Z"), november = new Date("2026-11-15T09:00:00Z");
describe("the calendar in a message to people", () => {
  it("stops the email of 30 December, and lets the same words pass when they are true", () => {
    const email = "40 Days to Christmas — We're Still Here With You\nCan you believe it? 40 days to Christmas! The countdown is on.\nMerry Christmas in advance from all of us at KampusOne.";
    expect(calendarFaults(email, at)).toEqual(["Today is Wednesday, 30 December 2026.", "Christmas was 5 days ago, and the next one is in 360 days, so “40 Days to Christmas” is not right.", "Christmas was 5 days ago, and the next one is in 360 days, so a wish “in advance” does not fit."]);
    expect(calendarFaults(email, november)).toEqual([]);
  });
  it("counts the other ways to say it", () => {
    for (const words of ["Two days to the New Year", "2 days until New Year's Day", "New Year is in 2 days", "Only 2 days left to New Year!", "**46 days** to Valentine's Day", "Easter is 88 days away", "Six weeks to Valentine", "9 months to Independence Day"]) expect(calendarFaults(words, at), words).toEqual([]);
    for (const [words, answer] of [["Ten days to New Year", /New Year is in 2 days, on Friday, 1 January 2027/], ["Christmas is in 40 days", /was 5 days ago/], ["forty-five days until xmas", /was 5 days ago/], ["Valentine's Day is 10 days away", /in 46 days, on Sunday, 14 February 2027/], ["Christmas: 12 days to go", /was 5 days ago/], ["Two weeks before Easter", /in 88 days, on Sunday, 28 March 2027/]] as const) expect(calendarFaults(words, at).join(" "), words).toMatch(answer);
  });
  it("knows which day of the week a date is", () => {
    expect(calendarFaults("Lectures begin on Monday, 4 January 2027. Hostels open on Sunday 3rd January and close Friday, July 2, 2027.", at)).toEqual([]);
    expect(calendarFaults("Lectures begin on Tuesday, 4 January.", at)[1]).toBe("4 January 2027 is a Monday, not a Tuesday.");
    expect(calendarFaults("See you on Monday the 1st of January 2027", at)[1]).toBe("1 January 2027 is a Friday, not a Monday.");
    expect(calendarFaults("Exams start Friday, 30 February", at)[1]).toBe("There is no 30 February.");
  });
  it("leaves ordinary sentences alone", () => {
    for (const words of ["Christmas sale: 3 days only", "The library opens 24 days a month", "Our Christmas break lasted 10 days.", "Christmas was 5 days ago. Happy New Year!", "Register within 14 days", "Order before Friday, 12 people are waiting", "In May 20 students travelled", "Day 3 of the new year challenge", "Friday 13 products left", "Oops! Our last email said “40 days to Christmas”. Christmas was five days ago, so happy New Year from all of us.", "“40 days to Christmas” was a mistake. We meant 2 days to New Year!", "Sorry that we wished you a Merry Christmas in advance."]) expect(calendarFaults(words, at), words).toEqual([]);
  });
  it("does it his way when he insists", () => {
    expect(insists("send it anyway")).toBe(true); expect(insists("I know, leave it like that")).toBe(true); expect(insists("So send me a 40 day to Christmas email to like all the users")).toBe(false);
    expect(wrongDates("500 days to Christmas", "send it anyway")).toBeNull();
  });
});
