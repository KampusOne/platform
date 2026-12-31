import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { notificationButton, notificationPath } from "../src/lib/notification-routing.ts";

test("a notice brings the words of its button along", () => {
  assert.equal(notificationButton("/settings?button=Get%20started"), "Get started");
  assert.equal(notificationPath("/settings?button=Get%20started"), "/settings");
  assert.equal(notificationPath("/settings?page=campus&button=Open"), "/settings?page=campus");
  assert.equal(notificationPath("/settings?button=Open&page=campus"), "/settings?page=campus");
});
test("a notice without one, or with a broken or foreign address, has no button", () => {
  assert.equal(notificationButton("/settings"), null);
  assert.equal(notificationButton(null), null);
  assert.equal(notificationButton("//evil.example?button=Open"), null);
  assert.equal(notificationButton("/settings?button=%E0%A4%A"), null);
  assert.equal(notificationPath("/support?button=Write%20to%20us"), "/support?history=1");
});
test("the list shows the button and it opens the same page", async () => {
  const page = await readFile(new URL("../app/notifications.tsx", import.meta.url), "utf8");
  assert.match(page, /button: notificationButton\(raw\.path\)/);
  assert.match(page, /n\.button && \(\s*<Pressable accessibilityRole="button" onPress=\{\(\)=>void open\(n\)\}/);
});
