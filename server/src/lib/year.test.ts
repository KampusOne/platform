import { describe, expect, it } from "vitest";
import { subjectsOf, titleOfYear, yearNow, type Year } from "./year";

const quiet: Year = { year: 2026, activeDays: 1, longestRun: null, minutes: 0, busiestHour: null, busiestMonth: null, posts: 0, viewers: 0, campusViewers: 0, likesReceived: 0, commentsReceived: 0, bestPost: null, postsSeen: 0, favourite: null, questions: 0, quizzes: 0, audioLessons: 0, topics: [], lessonsWatched: 0, newFollowers: 0, orders: 0, foundPadi: false, joined: null };
describe("the summary of the year", () => {
  it("names the subject of a question, and nothing of the question itself", () => {
    expect(subjectsOf("Explain titration of an acid with a base for CHM 111")).toEqual(["CHM 111", "Chemistry"]);
    expect(subjectsOf("integrate x^2 from 0 to 1, calculus please")).toContain("Mathematics");
    expect(subjectsOf("How do I prepare for my exam next week?")).toHaveLength(1);
    expect(subjectsOf("My roommate Tunde owes me money")).toEqual([]);
    expect(subjectsOf("Explain Newton's second law and Ohm's law")).toEqual(["Physics"]);
    expect(subjectsOf("What are the elements of a valid contract in Nigerian law?")).toContain("Law");
  });
  it("tells this year from the middle of December and last year until the end of January", () => {
    expect(yearNow(Date.UTC(2026, 11, 14, 22, 0))).toEqual({ year: 2026, open: false });
    expect(yearNow(Date.UTC(2026, 11, 14, 23, 0))).toEqual({ year: 2026, open: true });
    expect(yearNow(Date.UTC(2026, 11, 31, 23, 30))).toEqual({ year: 2026, open: true });
    expect(yearNow(Date.UTC(2027, 1, 1, 0, 0))).toEqual({ year: 2027, open: false });
  });
  it("gives everybody a title that their own numbers support", () => {
    expect(titleOfYear(quiet).title).toBe("Just getting started");
    expect(titleOfYear({ ...quiet, busiestHour: 23 }).title).toBe("Night reader");
    expect(titleOfYear({ ...quiet, busiestHour: 5 }).title).toBe("First light");
    expect(titleOfYear({ ...quiet, longestRun: { days: 20, from: "2026-12-01", to: "2026-12-20" } }).title).toBe("Iron streak");
    expect(titleOfYear({ ...quiet, posts: 12, likesReceived: 90 }).title).toBe("Voice of the campus");
  });
});
