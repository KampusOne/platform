import { describe, expect, it } from "vitest";
import { calculate } from "../src/kira/calculate";
import { mentioned } from "../src/lib/student-ai-tools";
import { wavHeader } from "../src/services/kira-voice";

describe("Kira's calculator", () => {
  it.each([["(12*12)/(6+12)", 8], ["6*12/(6+12)", 4], ["2^10", 1024], ["-3^2", -9], ["5!", 120], ["1,250 * 3", 3750], ["10%", 0.1], ["mean(2,4,9)", 5], ["1.6e-19*2", 3.2e-19], ["2(3+4)", 14]])("works out %s", (sum, answer) => {
    expect(calculate(sum)).toBeCloseTo(answer, 10);
  });
  it("uses degrees only when asked", () => { expect(calculate("sin(30)", true)).toBeCloseTo(0.5, 10); expect(calculate("sin(180)", true)).toBe(0); expect(calculate("asin(1)", true)).toBeCloseTo(90, 9); });
  it.each(["process.exit()", "constructor(1)", "1/0", "2+", "(1", "x+1", "a".repeat(500)])("refuses %s", (text) => { expect(() => calculate(text)).toThrow(); });
});
it("shows the cards Kira talked about, and the first three when she named none", () => {
  const card = (title: string) => ({ id: title, kind: "event" as const, title, subtitle: "", path: "" }), cards = ["Hack Night Benin", "Faculty dinner", "Football final", "Poetry evening"].map(card);
  expect(mentioned(cards, "Go for **Hack Night Benin** on Friday.").map((entry) => entry.title)).toEqual(["Hack Night Benin"]);
  expect(mentioned(cards, "There are a few this week.")).toHaveLength(3);
});
it("writes an audio header whose text joins the audio's text exactly", () => {
  const head = wavHeader(48_000); expect(head).toHaveLength(80); expect(head.endsWith("=")).toBe(false);
  const bytes = Uint8Array.from(atob(head), (letter) => letter.charCodeAt(0)); expect(String.fromCharCode(...bytes.slice(0, 4), ...bytes.slice(8, 12), ...bytes.slice(52, 56))).toBe("RIFFWAVEdata");
});
