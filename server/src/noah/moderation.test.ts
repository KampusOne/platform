import { describe, expect, it } from "vitest";
import { wordFinding } from "./moderation";

const label = (text: string) => wordFinding(text)?.label ?? null;
describe("words that break the rules", () => {
  it("catches the threat that the audit of 30 December missed", () => {
    expect(wordFinding("If adeze catch you in school I'm going to kill you, you are mad and stupid")).toMatchObject({ label: "THREAT", severity: 3 });
  });
  it("knows a threat in many words", () => {
    for (const text of ["I will kill you if you come to my hostel", "I’m gonna stab him after the exam", "If you don't pay me I will shoot you", "I go wound you today", "we dey come kill una", "My guys will beat you tomorrow", "You will die tonight", "I know where you live", "let's lynch him", "I am going to personally slap you", "They will burn your family"]) expect(label(text), text).toBe("THREAT");
  });
  it("knows sport, study, news and kindness from a threat", () => {
    for (const text of ["We will beat you in the final match", "This course will kill me", "I will finish you in FIFA tonight", "I will attack this assignment tonight", "Police warned that they will shoot you if you break the curfew", "I will never hurt you", "I'm going to kill you with laughter", "The kill switch on the lathe is red", "You are the GOAT, big man", "They are animals that live in water", "Stop saying I will kill you, it is not funny", "We go beat una for this league"]) expect(label(text), text).toBeNull();
  });
  it("knows an insult that is aimed at somebody", () => {
    for (const text of ["you are mad and stupid", "You be olodo", "una be mumu", "he is such an idiot", "you're so senseless"]) expect(label(text), text).toBe("HARASSMENT");
    for (const text of ["I feel stupid for missing the test", "Is this a stupid question?", "You are mad funny"]) expect(label(text), text).toBeNull();
  });
});
