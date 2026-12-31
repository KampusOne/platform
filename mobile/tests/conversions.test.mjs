import { test } from "node:test";
import assert from "node:assert/strict";
import { calculate } from "../src/lib/calculator.ts";
import {
  combine,
  measure,
  quantities,
  validateRates,
  fresh,
  convertCurrency,
  rateTTL,
} from "../src/lib/conversions.ts";

test("fractions are reduced, signed and reusable in calculator expressions", () => {
  assert.deepEqual(combine(1, 2, "+", 1, 3), { top: 5, bottom: 6, text: "5 / 6", mixed: "", value: 5 / 6 });
  assert.equal(combine(-7, 3, "−", 1, 6).mixed, "-2 1/2");
  assert.equal(combine(1, -2, "÷", -1, 4).text, "2");
  assert.equal(combine(3, 7, "×", 14, 9).text, "2 / 3");
  assert.equal(combine(1, 2, "−", 1, 2).text, "0");
  assert.throws(() => combine(9, 0, "+", 1, 2), /zero/);
  assert.throws(() => combine(1, 2, "÷", 0, 3), /zero/);
  assert.throws(() => combine(Number.MAX_SAFE_INTEGER, 2, "×", 2, 1), /smaller/);
  assert.equal(calculate("3×(2÷3)+(−1÷2)", { angle: "DEG", values: {} }), 1.5);
});
test("unit factors, absolute zero, and round trips", () => {
  assert.equal(measure("Length", 1, "m", "mm"), 1000);
  assert.equal(measure("Temperature", 32, "°F", "°C"), 0);
  assert.equal(measure("Temperature", -40, "°C", "°F"), -40);
  assert.throws(() => measure("Temperature", -1, "K", "°C"), /absolute/);
  assert.throws(() => measure("Speed", 1, "km/h", "mm"), /units/);
  for (const [family, entries] of Object.entries(quantities))
    for (const name of Object.keys(entries)) {
      const base = Object.keys(entries)[0];
      assert.ok(Math.abs(measure(family, measure(family, 1, base, name), name, base) - 1) < 1e-10);
    }
});
test("rates check provider schema, publication date, cross rates and exact 24h boundary", () => {
  const now = Date.UTC(2026, 11, 28);
  const sample = {
    base_code: "USD",
    result: "success",
    time_last_update_unix: now / 1000,
    rates: { USD: 1, NGN: 20, GBP: 0.5, EUR: 0 },
  };
  const rates = validateRates(sample, now, now);
  assert.equal(convertCurrency(rates, 2, "GBP", "NGN"), 80);
  assert.equal(convertCurrency(rates, 80, "NGN", "GBP"), 2);
  assert.throws(() => convertCurrency(rates, 2, "EUR", "NGN"), /unavailable/);
  assert.equal(fresh(rates, now + rateTTL - 1), true);
  assert.equal(fresh(rates, now + rateTTL), false);
  assert.equal(fresh(rates, now - 1), false);
  assert.throws(() => validateRates({ ...sample, result: "error" }, now, now));
  assert.throws(() => validateRates({ ...sample, time_last_update_unix: (now + 86400000) / 1000 }, now, now));
  assert.throws(() => validateRates({ ...sample, base_code: "GBP" }, now, now));
  assert.throws(() => validateRates({ ...sample, rates: { USD: 1 } }, now, now));
});
