import { describe, expect, it } from "vitest";
import { direct, paced, spokenWords } from "./voice-direction";

describe("a lesson before it is spoken", () => {
  it("says signs as words", () => {
    expect(spokenWords("A fee of ₦5,000 is 20% of it, e.g. for 100L.")).toBe("A fee of 5,000 naira is 20 percent of it, for example, for 100 level.");
    expect(spokenWords("F = m × a, so 6 = 2 × 3 and x² ≥ 4")).toBe("F equals m times a, so 6 equals 2 times 3 and x squared is at least 4");
    expect(spokenWords("Your CGPA is **4.52** [3]")).toBe("Your C G P A is 4.52");
    expect(spokenWords("₦2m")).toBe("2 million naira");
  });
  it("leaves ordinary words, dates and ranges alone", () => {
    expect(spokenWords("Exams run from 5 - 9 January 2027 in well-known halls.")).toBe("Exams run from 5 to 9 January 2027 in well-known halls.");
    expect(spokenWords("9 - 5 = 4")).toBe("9 minus 5 equals 4");
    expect(spokenWords("the 2020–2024 session")).toBe("the 2020 to 2024 session");
    expect(spokenWords("The Vice-Chancellor said so.")).toBe("The Vice-Chancellor said so.");
  });
  it("marks a pause after a question and before the point, and laughs once", () => {
    const told = direct("Why do leaves look green? Because of chlorophyll. Here’s the trick: it reflects green light. Haha, simple. 😂", "alba");
    expect(told.text).toBe("Why do leaves look green? <short pause> Because of chlorophyll. <short pause> Here’s the trick: it reflects green light. <laugh> simple.");
  });
  it("chooses how the passage should sound", () => {
    expect(direct("Careful, this is a common mistake.", "alba").style).toContain("serious");
    expect(direct("Welcome! Today we look at cells.", "marius").style).toContain("smile");
    expect(direct("Imagine you are an electron.", "alba").style).toContain("story");
  });
  it("gives the standard voice no marks that it would read aloud", () => {
    const words = paced("Ready? Now, look at this. However, there is more. <b>x</b> 😂 (laughs)");
    expect(words).not.toMatch(/[<>]|laugh|😂/);
    expect(words).toContain("... However");
  });
});
