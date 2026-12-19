import test from "node:test";
import assert from "node:assert/strict";
import {
  academicChoices,
  admissionChoices,
  birthDateIso,
  graduationChoices,
  parentalPermission,
  studentAge,
} from "../src/lib/student-setup.ts";
import { studentAvatarId, isStudentAvatar } from "../src/lib/student-avatars.ts";
import { portraits } from "../src/lib/student-portraits.ts";

test("setup checks birthdays in Lagos and requires explicit permission before 18", () => {
  assert.equal(birthDateIso("29/02", "2011"), null);
  assert.equal(birthDateIso("31/04", "2011"), null);
  assert.equal(birthDateIso("29/02", "2008"), "2008-02-29");
  const before = new Date("2026-12-17T22:59:59Z"),
    birthday = new Date("2026-12-17T23:00:00Z");
  assert.equal(studentAge("2010-12-18", before), 15);
  assert.equal(studentAge("2010-12-18", birthday), 16);
  for (const age of [null, 0, 15]) assert.equal(parentalPermission(age, true), false);
  for (const age of [16, 17]) {
    assert.equal(parentalPermission(age, false), false);
    assert.equal(parentalPermission(age, true), true);
  }
  assert.equal(parentalPermission(18, false), true);
});
test("academic controls cannot reuse departments or programmes across universities", () => {
  const catalog = {
    universities: [{ id: "A" }, { id: "B" }],
    faculties: [
      { id: "F", university_id: "A" },
      { id: "G", university_id: "B" },
    ],
    departments: [{ id: "D", faculty_id: "F" }],
    courses: [{ id: "C", department_id: "D" }],
  };
  const match = academicChoices(catalog, "A", "F", "D");
  assert.equal(match.courses[0].id, "C");
  const switched = academicChoices(catalog, "B", "F", "D");
  assert.equal(switched.faculties[0].id, "G");
  assert.deepEqual(switched.departments, []);
  assert.deepEqual(switched.courses, []);
  assert.equal(admissionChoices(2026).at(-1).id, "1950");
  assert.equal(graduationChoices("2027", 2026)[0].id, "2027");
});
test("thirty-one offline portraits use stable identifiers, filters and valid PNG payloads", () => {
  assert.equal(portraits.length, 31);
  assert.equal(new Set(portraits.map((row) => row.source.uri)).size, 31);
  for (const [i, row] of portraits.entries()) {
    assert.equal(row.id, i + 1);
    assert.equal(studentAvatarId("k1:avatar:" + row.id, "Ada"), row.id);
    assert.match(row.source.uri, /^data:image\/png;base64,/);
    const bytes = Buffer.from(row.source.uri.split(",")[1], "base64");
    assert.equal(bytes.readUInt32BE(16), 256);
    assert.equal(bytes.readUInt32BE(20), 256);
  }
  for (const key of ["gender", "tone", "personality"])
    assert.ok(new Set(portraits.map((p) => p[key])).size >= 2);
  for (const invalid of ["k1:avatar:0", "k1:avatar:32", "k1:avatar:1.png", "https://example.org/1"])
    assert.equal(isStudentAvatar(invalid), false);
  assert.equal(studentAvatarId(undefined, "Ada"), studentAvatarId(null, " ada "));
});
