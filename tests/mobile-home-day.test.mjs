import test from "node:test";
import assert from "node:assert/strict";
import { campusNow, homeForDate, scheduleAt, greetingAt, courseName } from "../mobile/src/lib/home-day.ts";

const campusClock = { date: "2026-12-16", timeZone: "Africa/Lagos" };
const classA = {
  id: "a",
  starts_at: "08:00",
  ends_at: "09:00",
  title: "Mechanics",
  course_code: "MEE211 / GET207",
};
const classB = { id: "b", starts_at: "09:00", ends_at: "10:00", title: "Programming", course_code: null };

test("home advances at midnight in Lagos, independent of device time zone", () => {
  assert.deepEqual(campusNow(new Date("2026-12-16T22:59:59Z")), {
    date: "2026-12-16",
    time: "23:59",
    hour: 23,
  });
  const midnight = campusNow(new Date("2026-12-16T23:00:00Z"));
  assert.deepEqual(midnight, { date: "2026-12-17", time: "00:00", hour: 0 });
  assert.equal(homeForDate({ campusClock, today: [classA] }, midnight.date), null);
});
test("only well formed classes for this day appear in chronological order", () => {
  const input = [
    classB,
    null,
    { ...classA, starts_at: "8:00" },
    { ...classB, ends_at: "21:92" },
    { ...classB, ends_at: "08:50" },
    classA,
  ];
  assert.deepEqual(homeForDate({ campusClock, today: input }, campusClock.date).today, [classA, classB]);
  assert.equal(input[0], classB);
  assert.equal(homeForDate({}, campusClock.date), null);
  assert.equal(courseName(classB), "Programming");
});
test("a new class replaces the previous one at the exact minute it finishes", () => {
  const classes = [classA, classB];
  assert.equal(scheduleAt(classes, "07:59").inProgress, false);
  assert.equal(scheduleAt(classes, "08:00").inProgress, true);
  assert.equal(scheduleAt(classes, "08:59").subject, "MEE211 / GET207");
  const nine = scheduleAt(classes, "09:00");
  assert.equal(nine.next, classB);
  assert.equal(nine.inProgress, true);
  assert.deepEqual(nine.remaining, [classB]);
  const done = scheduleAt(classes, "10:00");
  assert.equal(done.remaining.length, 0);
  assert.equal(done.subject, "Programming");
  assert.equal(scheduleAt([], "08:00").subject, "");
});
test("the greeting changes language and time of day and never displays the surname", () => {
  assert.equal(greetingAt(8, 0, "  Gideon Aisosa"), "Good morning, Gideon!");
  assert.equal(greetingAt(12, 0, "Gideon"), "Good afternoon, Gideon!");
  assert.equal(greetingAt(17, 0, "Gideon"), "Good evening, Gideon!");
  assert.equal(greetingAt(9, 1, "Gideon"), "Ụtụtụ ọma, Gideon!");
  assert.equal(greetingAt(13, 1, "Gideon Aisosa"), "Ehihie ọma, Gideon!");
  assert.equal(greetingAt(19, 1, "Gideon"), "Mgbede ọma, Gideon!");
  assert.equal(greetingAt(9, 2, "Gideon"), "Ẹ káàárọ̀, Gideon!");
  assert.equal(greetingAt(9, 6, "Gideon"), "Bonjour, Gideon!");
  assert.equal(greetingAt(19, 6, "Gideon"), "Bonsoir, Gideon!");
  assert.equal(greetingAt(9, 5, ""), "How your morning dey?");
  assert.equal(greetingAt(9, 10, ""), "Good morning!");
});
