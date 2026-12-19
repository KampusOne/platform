import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { plans, planTotal } from "../src/lib/plan-cards.ts";
import { receiptTable, csv, excel } from "../src/lib/contribution-file.ts";
import { cacheScopeForUser } from "../src/lib/request-policy.ts";
import { nativeTransport } from "../../tests/helpers/native-transport.mjs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

test("KampusOne prices apply yearly savings to all twelve months", () => {
  assert.deepEqual(
    plans.map((p) => p.id),
    ["free", "squad", "standard", "pro", "premium"],
  );
  assert.deepEqual(
    plans.map((p) => planTotal(p, false)),
    [0, 2000, 5500, 12000, 19000],
  );
  assert.deepEqual(
    plans.map((p) => planTotal(p, true)),
    [0, 24000, 59400, 122400, 152760],
  );
});

const table = receiptTable(
  [{ label: "Matric number" }, { label: "Notes" }],
  [
    {
      receipt_no: 31,
      payer: "Chika, O.",
      answers: ["0012", ' =A1&"<B>"'],
      price: 2500,
      paid_at: "2026-12-17T11:00:00+01:00",
    },
  ],
);
test("CSV keeps the receipt number, quotes, time zone and neutralises formulas", () => {
  assert.equal(table[1][0], "31");
  assert.equal(table[1].at(-1), "2026-12-17T10:00:00.000Z");
  assert.match(csv(table), /"31","Chika, O\.","0012","' =A1&""<B>"""/);
  assert.equal(csv([["@test", "+test", "-test"]]), '\ufeff"\'@test","\'+test","\'-test"');
});
test("Excel preserves matric IDs and stores answers as text, never formulas", () => {
  const files = unzipSync(excel(table));
  const xml = strFromU8(files["xl/worksheets/sheet1.xml"]);
  assert.ok(files["xl/workbook.xml"]);
  assert.match(xml, />0012<\/t>/);
  assert.match(xml, /\s=A1&amp;"&lt;B&gt;"/);
  assert.doesNotMatch(xml, /<f[ >]/);
});

test("a late 401 from the previous access token reuses the successful rotation", async () => {
  const user = {
    id: "student",
    email: "test@example.org",
    universityId: "campus",
    roles: ["student"],
    operatorRoles: [],
  };
  let attempts = 0,
    release;
  const denied = () =>
    Response.json({ error: { code: "UNAUTHENTICATED", message: "Expired" } }, { status: 401 });
  const api = nativeTransport(
    async (url, init) => {
      if (url.endsWith("/v1/auth/refresh")) {
        attempts++;
        return Response.json({
          user,
          accessToken: "fresh",
          refreshToken: "rotated",
          expiresIn: 900,
          refreshExpiresIn: 36000,
        });
      }
      if (init.headers.get("Authorization") === "Bearer fresh") return Response.json({ ok: true });
      if (url.endsWith("/slow"))
        return new Promise((resolve) => {
          release = () => resolve(denied());
        });
      return denied();
    },
    Date,
    { readRefreshToken: async () => "test-original" },
  );
  api.setAccessToken("old", user.id, cacheScopeForUser(user));
  const slow = api.api("/v1/slow", { cache: "no-store" });
  try {
    assert.equal((await api.api("/v1/quick", { cache: "no-store" })).ok, true);
  } finally {
    release();
  }
  assert.equal((await slow).ok, true);
  assert.equal(attempts, 1);
});
test("a late 401 cannot replay a write for another user", async () => {
  let finish;
  let requests = 0;
  const api = nativeTransport(() => {
    requests++;
    return new Promise((resolve) => {
      finish = () => resolve(Response.json({ error: { code: "UNAUTHENTICATED" } }, { status: 401 }));
    });
  });
  api.setAccessToken("old", "first");
  const response = api.api("/v1/campus/circles", { method: "POST", body: "{}" });
  api.setAccessToken("new", "second");
  finish();
  await assert.rejects(response, (e) => e.code === "SESSION_CHANGED");
  assert.equal(requests, 1);
});
test("Kira hides workspace controls on send, including while waiting", () => {
  const page = read("app/ai.tsx");
  assert.match(page, /!turns\.length\s*&&\s*!pending\s*\?\s*<KiraSwitch/);
  assert.doesNotMatch(page, /Open notebooks/);
  // The only stop control belongs to the active audio reader.
  assert.match(page, /reading===turn.requestId\?'stop-circle-outline':'volume-medium-outline'/);
  assert.equal(page.match(/stop-circle-outline/g)?.length, 1);
  assert.match(page, /Switch to Study/);
  assert.match(page, /Switch to Chat/);
});
test("the academic trail uses magnetic stops and respects motion settings", () => {
  const page = read("src/components/academic-roadmap.tsx");
  assert.match(page, /trailProgress\(now - begun/);
  assert.match(page, /selectionAsync\(\)/);
  assert.match(page, /requestAnimationFrame\(drive\)/);
  assert.match(page, /if \(reduced \|\|/);
  assert.match(page, /Finish line/);
  assert.match(read("app/exam-countdown.tsx"), /25\s*\*\s*86400000/);
});
