import { describe, expect, it } from "vitest";
import { drawable } from "../src/lib/answer-text";

/** Installed versions of the app know no quote blocks, no \\boxed and no cases. The server says it in what they know. */
describe("an answer as the app can draw it", () => {
  it("takes quote marks away, and formulas come out of them whole", () => {
    expect(drawable("**New question, in the style of question 2:**\n\n> Solve the quadratic equation\n> \\[\n> x^{2} - 7x + 12 = 0\n> \\]\n>\n> (10 marks)")).toBe("**New question, in the style of question 2:**\n\nSolve the quadratic equation\n\\[\nx^{2} - 7x + 12 = 0\n\\]\n\n(10 marks)");
    expect(drawable("If x > 3 then y > 2.\n```\n> git log\n\\boxed{x}\n```\n>> twice `\\boxed{y}`")).toBe("If x > 3 then y > 2.\n```\n> git log\n\\boxed{x}\n```\ntwice `\\boxed{y}`");
  });
  it("opens frames and puts two cases below each other", () => {
    const answer = drawable("\\[\n\\begin{cases}\nx-2 = 0 \\Rightarrow x = 2,\\\\[4pt]\nx-3 = 0 \\Rightarrow x = 3\n\\end{cases}\n\\]\n\n\\[\n\\boxed{x = 2 \\text{ or } x = \\frac{6}{2}}\n\\]");
    expect(answer).not.toMatch(/cases|boxed|4pt/); expect(answer).toContain("x-2 = 0 \\Rightarrow x = 2,\\\\\nx-3 = 0"); expect(answer).toContain("\\[\nx = 2 \\text{ or } x = \\frac{6}{2}\n\\]");
    expect(drawable("\\(f(x) = \\begin{cases} x^2 & \\text{if } x > 0 \\\\ 0, & \\text{otherwise} \\end{cases}\\)")).toBe("\\(f(x) = x^2, \\text{if } x > 0; 0, \\text{otherwise}\\)");
    expect(drawable("So the answer is \\boxed{\\frac{1}{2}}.")).toBe("So the answer is \\(\\frac{1}{2}\\).");
  });
  it("gives a formula without marks its marks, and words behind a formula their own line", () => {
    expect(drawable("\\begin{align*}\n2x &= 6 \\\\\nx &= \\boxed{3}\n\\end{align*}")).toBe("\\[\n\\begin{align*}\n2x &= 6 \\\\\nx &= 3\n\\end{align*}\n\\]");
    expect(drawable("\\[a = b\\] and so on.\n\\[c = d\\],\nend")).toBe("\\[a = b\\]\nand so on.\n\\[c = d\\],\nend");
  });
  it("writes chemistry, arrays and signs in what the app knows", () => {
    expect(drawable("\\(\\ce{N2 + 3H2 <=> 2NH3}\\) and \\(H_2O \\rightleftharpoons H^+ + OH^-\\)")).toBe("\\(N_{2} + 3H_{2} ⇌ 2NH_{3}\\) and \\(H_2O ⇌ H^+ + OH^-\\)");
    expect(drawable("\\[A = \\left[\\begin{array}{cc} 1 & 2 \\\\ 3 & 4 \\end{array}\\right]\\]")).toBe("\\[A = \\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}\\]");
  });
  it("leaves everything else alone", () => {
    for (const text of ["Plain words, 5 > 3 and a < b.", "It costs $5 and $10.", "\\[ x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a} \\]", "$$\nE = mc^2\n$$\nwhere $m$ is the mass.", "| a | b |\n|---|---|\n| 1 | \\(x^2\\) |", "\\[ \\boxed{x"]) expect(drawable(text)).toBe(text);
  });
});
