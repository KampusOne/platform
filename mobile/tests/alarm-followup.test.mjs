import test from "node:test";
import assert from "node:assert/strict";
import {
  earliestAlarm,
  getAlarmDate,
  alarmFollowupKind,
  campusDateKey,
  validExamId,
} from "../src/lib/alarm-followup.ts";

const examId = "fa233f80-82d4-4fe1-b952-d8943fef68f8";
test("a class reminder never enters exam awareness, even with a stray exam parameter", () => {
  assert.equal(alarmFollowupKind({ timetableEntryId: "class-123", examId }), "CLASS");
  assert.equal(alarmFollowupKind({ classStartsAt: "08:00", courseCode: "CPE 203" }), "CLASS");
  assert.equal(alarmFollowupKind({ courseCode: "CSC 202", examId: "undefined" }), "CLASS");
});
test("only a real exam identifier enables exam awareness", () => {
  assert.equal(alarmFollowupKind({ examId }), "EXAM");
  for (const value of [undefined, null, "null", "undefined", "", "false"]) {
    assert.equal(validExamId(value), false);
    assert.equal(alarmFollowupKind({ examId: value }), "OTHER");
  }
});
test("day boundaries use Lagos time even when a device is elsewhere", () => {
  assert.equal(campusDateKey(Date.parse("2026-10-09T22:59:00Z")), "2026-10-09");
  assert.equal(campusDateKey(Date.parse("2026-10-09T23:00:00Z")), "2026-10-10");
});

test("the next reminder omits expired and disabled alarms, observing weekdays in Lagos", () => {
  const now = new Date("2026-12-16T22:55:00Z");
  const weekly = { days: [4], time: "00:10", enabled: true };
  const single = { days: [], fires_at: "2026-12-16T23:45:00Z", enabled: true };
  const expired = { ...single, fires_at: now.toISOString() };
  const disabled = { ...single, fires_at: "2026-12-16T23:01:00Z", enabled: false };
  const next = earliestAlarm([expired, disabled, single, weekly], now);
  assert.equal(next.alarm, weekly);
  assert.equal(next.date.toISOString(), "2026-12-16T23:10:00.000Z");
  assert.equal(earliestAlarm([expired, disabled], now), undefined);
  assert.equal(earliestAlarm([weekly, single], next.date).alarm, single);
});
test("muting or pausing a weekly reminder advances by whole weeks", () => {
  const now = new Date("2026-12-16T07:00:00Z");
  const weekly = { days: [3], time: "09:45", enabled: true };
  assert.equal(
    getAlarmDate({ ...weekly, muted_on: "2026-12-16" }, now).toISOString(),
    "2026-12-23T08:45:00.000Z",
  );
  assert.equal(
    getAlarmDate({ ...weekly, pause_from: "2026-12-15", pause_until: "2026-12-30" }, now).toISOString(),
    "2027-01-06T08:45:00.000Z",
  );
});

import { prepareClassAlarms, classSoundAt } from "../src/lib/alarm-followup.ts";
const lecture = (id, time, days = [1], extra = {}) => ({
  id,
  time,
  days,
  timetable_entry_id: id,
  enabled: true,
  vibration: false,
  sound: "silent",
  ...extra,
});

test("each campus weekday has one first class even after a refresh, with silent vibration afterwards", () => {
  const personal = { id: "own", enabled: true, sound: "silent", vibration: false };
  const exam = { ...personal, id: "paper", exam_id: examId, course_code: "CPE" };
  const source = [
    personal,
    exam,
    lecture("a", "09:45", [1, 2]),
    lecture("c", "07:45"),
    lecture("disabled", "06:45", [1, 2], { enabled: false }),
    lecture("b", "09:45"),
  ];
  const [own, paper, later, early, , tie] = prepareClassAlarms(source);
  assert.equal(own, personal);
  assert.equal(paper, exam);
  assert.equal(classSoundAt(early, 1), "default");
  assert.equal(classSoundAt(later, 1), "silent");
  assert.equal(classSoundAt(later, 2), "default");
  assert.equal(classSoundAt(tie, 1), "silent");
  assert.ok(early.vibration && later.vibration);
  assert.equal(source[2].vibration, false);
  const [a, b] = prepareClassAlarms([source[2], source[5]]);
  assert.equal(classSoundAt(a, 1), "default");
  assert.equal(classSoundAt(b, 1), "silent");
});
test("a one-off earlier class displaces only that week's alarm, muting it restores the regular class", () => {
  const single = lecture("one", "05:45", [], { fires_at: "2026-12-21T04:45:00Z" });
  const weekly = lecture("two", "08:45");
  const [one, two] = prepareClassAlarms([single, weekly]);
  assert.equal(classSoundAt(one, -1, "2026-12-21"), "default");
  assert.equal(classSoundAt(two, 1, "2026-12-21"), "silent");
  assert.equal(classSoundAt(two, 1, "2026-12-28"), "default");
  const [muted, second] = prepareClassAlarms([{ ...single, muted_on: "2026-12-21" }, weekly]);
  assert.equal(classSoundAt(muted, -1, "2026-12-21"), "silent");
  assert.equal(classSoundAt(second, 1, "2026-12-21"), "default");
});
test("a reminder just before midnight belongs to the class day, including week boundaries", () => {
  const [before, after, prior] = prepareClassAlarms([
    lecture("midnight", "23:55", [6]),
    lecture("morning", "07:45", [0]),
    lecture("saturday", "16:45", [6]),
  ]);
  assert.equal(classSoundAt(before, 6), "default");
  assert.equal(classSoundAt(after, 0), "silent");
  assert.equal(classSoundAt(prior, 6), "default");
});
