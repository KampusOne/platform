import test from "node:test";
import assert from "node:assert/strict";
import {
  notificationPath,
  notificationData,
  isAlarmCategory,
  notificationBehavior,
  noticeDate,
} from "../mobile/src/lib/notification-routing.ts";

test("Android cold taps preserve the ticket link, and old help links go to ticket history", () => {
  const path = "/support?request=ebb66800-690b-4f59-9472-e43099192534";
  const content = notificationData({ body: JSON.stringify({ path, notificationId: "n-1" }) });
  assert.equal(notificationPath(content.path), path);
  assert.equal(content.notificationId, "n-1");
  assert.equal(notificationPath("/support"), "/support?history=1");
  assert.equal(notificationPath("/support?ticket=t1"), "/support?ticket=t1");
  assert.equal(notificationData({ body: "new reply" }).path, undefined);
  assert.equal(notificationData({ path: "/events", body: JSON.stringify({ path }) }).path, "/events");
  for (const bad of [
    null,
    "https://example.org",
    "//example.org",
    "javascript:void 0",
    "/\\example.org",
    "/bad\nroute",
  ])
    assert.equal(notificationPath(bad), null);
});

test("the presentation handler leaves silent alarms and data-only pushes silent", () => {
  for (const categoryIdentifier of ["k1-alarm", "k1-class"]) {
    assert.ok(isAlarmCategory(categoryIdentifier));
    const quiet = notificationBehavior({ categoryIdentifier, title: "Read", sound: null });
    assert.equal(quiet.shouldPlaySound, false);
    assert.equal(quiet.shouldSetBadge, false);
    assert.equal(quiet.shouldShowBanner, true);
    assert.equal(notificationBehavior({ categoryIdentifier, sound: "default" }).shouldPlaySound, true);
  }
  assert.equal(isAlarmCategory(null), false);
  assert.deepEqual(notificationBehavior({}), {
    shouldShowBanner: false,
    shouldShowList: false,
    shouldSetBadge: false,
    shouldPlaySound: false,
  });
  assert.deepEqual(notificationBehavior({ title: "Support reply", categoryIdentifier: "messages" }), {
    shouldShowBanner: true,
    shouldShowList: true,
    shouldSetBadge: true,
    shouldPlaySound: true,
  });
});

test("notification age headings follow the handset calendar across midnight and New Year", () => {
  const now = new Date(2026, 0, 1, 0, 3);
  assert.equal(noticeDate(new Date(2026, 0, 1, 0, 1).toISOString(), now).group, "Today");
  assert.equal(noticeDate(new Date(2025, 11, 31, 23, 58).toISOString(), now).group, "Yesterday");
  assert.equal(noticeDate(new Date(2025, 11, 30, 23, 59).toISOString(), now).group, "Earlier");
  assert.equal(noticeDate(null, now).time, "");
});
