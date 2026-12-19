import { test } from "node:test";
import assert from "node:assert/strict";
import { calculate, displayNumber } from "../src/lib/calculator.ts";
const solve = (source, angle = "DEG", values = {}) => calculate(source, { angle, values });

test("basic keys follow precedence, relative percentages and right-associative powers", () => {
  assert.equal(solve("2+3×4"), 14);
  assert.equal(solve("200−15%"), 170);
  assert.equal(solve("200×15%"), 30);
  assert.equal(solve("−2^2"), -4);
  assert.equal(solve("(−2)^2"), 4);
  assert.equal(solve("2^3^2"), 512);
  assert.equal(solve("2E−3"), 0.002);
  assert.equal(solve("2(3+4)"), 14);
  assert.equal(solve("2π"), 2 * Math.PI);
  assert.equal(displayNumber(solve("0.1+0.2")), "0.3");
  assert.equal(displayNumber(-2 / 3, true), "−2 / 3");
});
test("degrees, radians and gradians match their angle picker examples and inverse functions", () => {
  assert.equal(solve("sin(90)"), 1);
  assert.equal(solve("sin(π÷2)", "RAD"), 1);
  assert.equal(solve("sin(100)", "GRA"), 1);
  assert.equal(solve("acos(0)"), 90);
  assert.equal(solve("asin(1)", "RAD"), Math.PI / 2);
  assert.equal(solve("cos(90)"), 0);
  assert.equal(solve("cosh(0)"), 1);
  assert.ok(Math.abs(solve("atan(1)", "GRA") - 50) < 1e-9);
});
test("scientific, memory, combinatoric and numerical keys accept nested expressions", () => {
  assert.equal(solve("√(81)+∛(−8)+root(27,3)"), 10);
  assert.equal(solve("log(2,8)+ln(e)+log(100)"), 6);
  assert.equal(solve("2X+M+Ans", "DEG", { X: 5, M: 7, Ans: 3 }), 20);
  assert.equal(solve("5!"), 120);
  assert.equal(solve("nPr(5,2)+nCr(5,2)"), 30);
  assert.equal(solve("gcd(12,18)+lcm(8,12)+mod(14,5)"), 34);
  assert.equal(solve("∫(X²,0,3)"), 9);
  assert.equal(solve("Σ(X,1,5)"), 15);
  assert.ok(Math.abs(solve("diff(X²,3)") - 6) < 1e-6);
});
test("incomplete input, undefined operations and excessive workloads return usable errors", () => {
  assert.throws(() => solve("−ln(atan(cos(sin("), /Incomplete/);
  assert.throws(() => solve("1÷0"), /divide/);
  assert.throws(() => solve("tan(90)"), /undefined/);
  assert.throws(() => solve("√(−1)"), /real/);
  assert.throws(() => solve("2.9!"), /whole/);
  assert.throws(() => solve("Σ(X,1,10001)"), /limit/);
  assert.throws(() => solve("1".repeat(500)), /long/);
  assert.throws(() => solve("171!"), /large/);
  assert.throws(() => solve("1.2.3"));
  assert.throws(() => solve("process.exit()"));
});
