import test from "node:test";
import assert from "node:assert/strict";
import { mathToPlain, splitMath, equationRows } from "../src/lib/kira-math.ts";

test("fractions preserve nested scripts, Greek symbols and roots", () => {
  assert.deepEqual(splitMath("x=\\dfrac {-b \\pm \\sqrt{b^{2}-4ac}} {2a}"), [
    {kind:"text",value:"x="}, {kind:"fraction", numerator:"-b ± √(b²-4ac)",denominator:"2a"},
  ]);
  assert.equal(mathToPlain("\\frac{a^{2}}{x_{i}} \\rightarrow \\infty"), "(a²)/(xᵢ) → ∞");
  assert.equal(mathToPlain("\\sqrt{\\frac{1}{2}}"), "√((1)/(2))");
});
test("common STEM notation and limits remain legible", () => {
  assert.equal(mathToPlain("\\int_0^1 x^2 \\, dx"),"∫₀¹ x² dx");
  assert.equal(mathToPlain("e^{x} \\leq \\pi \\Rightarrow x \\le \\ln(\\pi)"),"eˣ ≤ π ⇒ x ≤ ln(π)");
  assert.equal(mathToPlain("\\theta = 90^{\\circ}"),"θ = 90°");
  assert.equal(mathToPlain("J^{Q}"),"J^Q");
  assert.equal(mathToPlain("P_{gas}"),"P_(gas)");
  assert.deepEqual(equationRows("\\begin{aligned}x &= 3 \\\\ y &= x^2\\end{aligned}"),["x  = 3","y  = x^2"]);
});
test("matrix and binomial entries remain distinct", () => {
  assert.deepEqual(equationRows("A=\\begin{bmatrix}1&0\\\\0&1\\end{bmatrix}"), ["A=[[1, 0], [0, 1]]"]);
  assert.equal(mathToPlain("\\binom{n}{k}"),"C(n, k)");
});
