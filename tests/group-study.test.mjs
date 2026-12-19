import { test } from "node:test";
import assert from "node:assert/strict";
import {
  elapsedStudy,
  studyClock,
  duration,
  groupBase,
  tagAtCursor,
  insertTag,
  mentionsKira,
} from "../mobile/src/lib/group-study.ts";

test("study time uses the server clock across background, Kira and device clock skew", () => {
  const session = {
    id: "session",
    started_at: "2026-12-15T12:00:00Z",
    server_time: "2026-12-15T12:04:12Z",
    goal_minutes: 25,
  };
  const lastSync = Date.parse("2026-12-15T11:04:12Z");
  assert.equal(studyClock(elapsedStudy(session, lastSync, lastSync)), "00:04:12");
  assert.equal(studyClock(elapsedStudy(session, lastSync + 3_600_000, lastSync)), "01:04:12");
  assert.equal(duration(elapsedStudy(session, lastSync - 5_000_000, lastSync)), "0s");
  assert.equal(duration(elapsedStudy(session, lastSync + 24 * 3_600_000, lastSync)), "12h 0m");
  assert.equal(elapsedStudy({ ...session, started_at: "invalid" }, lastSync, lastSync), 0);
  assert.equal(groupBase("id", true), "/v1/communities/groups/id");
  assert.equal(groupBase("id"), "/v1/campus/circles/id");
});
test("member suggestions replace only the tag at the cursor and never an email address", () => {
  const draft = "Ask @ad to help";
  assert.equal(tagAtCursor(draft, 7), "ad");
  assert.equal(insertTag(draft, 7, "ada"), "Ask @ada to help");
  assert.equal(tagAtCursor("@", 1), "");
  assert.equal(tagAtCursor("b@x", 3), undefined);
  assert.equal(insertTag("@hi", 0, "ada"), "@hi");
  assert.equal(tagAtCursor("@hi", 4), undefined);
});
test("only an explicit mention of Kira initiates group help", () => {
  for (const text of ["@Kira.", "Hey @KIRA, help", "Ask\n@kira about this"])
    assert.equal(mentionsKira(text), true);
  for (const text of ["@all @Kira", "@Kira @ALL!", "Kira", "student@kira.edu", "@kira1", "@kira.b", "@kira_engineering"])
    assert.equal(mentionsKira(text), false);
});
