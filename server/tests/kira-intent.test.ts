import { describe, expect, it } from "vitest";
import { alarmSpeech, campusAlarm, campusSearch, meridiemReply, withMeridiem } from "../src/lib/kira-intent";
import { aiCompletionBudget, aiSystemInstruction } from "../src/lib/ai-provider";

describe("Kira campus intent", () => {
  const morning = Date.parse("2026-12-18T09:30:00+01:00");
  it("proposes the purpose and next time today in Lagos", () => {
    expect(campusAlarm("Set an alarm for me by 12 for church", morning)).toMatchObject({
      alarm: { label: "Church", time: "12:00", days: [], firesAt: "2026-12-18T12:00:00+01:00" },
    });
    expect(campusAlarm("Kira, please set my alarm for lab at 3:20", morning)?.alarm?.time).toBe("15:20");
    expect(campusAlarm("Set an alarm tomorrow at 12 am for revision", morning)?.alarm?.firesAt).toBe("2026-12-19T00:00:00+01:00");
    expect(campusAlarm("Set an alarm at 8am for lab", morning)?.question).toContain("passed");
  });
  it("defers negation, recurring alarms and complex times to the model", () => {
    for (const phrase of ["don't set an alarm by 12 for church","set an alarm at 8am every day for church","set an alarm for lab at 24:90","what if I set an alarm at 1 for tea","Set an alarm for church on Monday at 3"]) expect(campusAlarm(phrase, morning)).toBeUndefined();
  });
  it("extracts a short catalogue topic or product and rejects contact details", () => {
    expect(campusSearch("I'm having struggles studying GT 205, what should I do?")).toEqual({ kind:"lessons", query:"GT205" });
    expect(campusSearch("I'm struggling with computer engineering")).toEqual({ kind:"lessons", query:"computer engineering" });
    expect(campusSearch("Please suggest stationeries from the marketplace")).toEqual({ kind:"products", query:"stationery" });
    expect(campusSearch("I want to buy a calculator from a shop")).toEqual({ kind:"products", query:"calculator" });
    expect(campusSearch("I need stationeries at my address 123456789")).toBeUndefined();
    expect(campusSearch("I'm struggling with anxiety")).toBeUndefined();
    expect(campusSearch("Can you help me with my personal details?")).toBeUndefined();
  });
  it("allocates a deeper lesson without inflating short replies", () => {
    expect(aiCompletionBudget({mode:"study",requestPrompt:"Explain torque"}).maxTokens).toBeGreaterThan(aiCompletionBudget({mode:"study",requestPrompt:"hi"}).maxTokens);
    expect(aiSystemInstruction("study")).toContain("\\frac{a}{b}");
  });
});

describe("local reminder times and shop requests", () => {
  it("uses local evening and infers a label from speech", () => {
    const now=Date.parse("2026-12-18T19:41:00+01:00");
    const result=campusAlarm("I'm cooking spaghetti. Remind me when it's like 8:51.",now,"Africa/Lagos");
    expect(result?.alarm).toMatchObject({label:"Cooking spaghetti", time:"20:51", firesAt:"2026-12-18T20:51:00+01:00"});
    expect(campusAlarm("Remind me at 7:55",now,"Africa/Lagos")?.alarm?.time).toBe("19:55");
  });
  it("recognizes corrected dictation, time words and durations",()=>{
    const now=Date.parse("2026-12-18T19:41:00+01:00");
    const phrase="I am cooking. Remind me when it’s eight o’clock. Oh no, remind me when it's seven fifty five.";
    expect(campusAlarm(phrase,now)?.alarm).toMatchObject({label:"Cooking",time:"19:55"});
    expect(campusAlarm("I need to be reminded at eight oh one",now)?.alarm?.time).toBe("20:01");
    expect(campusAlarm("Remind me in fifteen minutes",now)?.alarm?.time).toBe("19:56");
  });
  it("calculates a regional offset instead of always applying WAT", () => {
    const now=Date.parse("2026-07-12T18:41:00Z");
    expect(campusAlarm("Remind me to call Mum at 4 pm",now,"America/New_York")?.alarm?.firesAt).toBe("2026-07-12T16:00:00-04:00");
    expect(campusAlarm("remind me in 10 minutes",now,"Asia/Kolkata")?.alarm?.firesAt).toBe("2026-07-12T18:51:00.000Z");
    expect(campusAlarm("Remind me at 8pm",now,"bad/region")?.alarm?.time).toBe("20:00");
    expect(campusAlarm("remind me at 2:30 am",Date.parse("2026-03-08T05:00Z"),"America/New_York")?.question).toContain("clocks change");
    expect(campusSearch("I want to shop for clothes")).toEqual({kind:"products",query:"clothing"});
  });
});
it("understands how students say the time of day", () => {
  const now = Date.parse("2026-12-28T09:30:00+01:00"), at = (text: string) => campusAlarm(alarmSpeech(text), now)?.alarm;
  expect(at("Kira abeg set an alarm for me this night by 10 to call mum")).toMatchObject({ label: "Call mum", firesAt: "2026-12-28T22:00:00+01:00" });
  expect(at("wake me up by 5 tomorrow morning")?.firesAt).toBe("2026-12-29T05:00:00+01:00");
  expect(at("Remind me this evening around 7:15 to buy bread")).toMatchObject({ label: "Buy bread", time: "19:15" });
  expect(at("set an alarm for 10pm tonight")?.time).toBe("22:00");
  // Midnight or noon, and an hour that could be either, go to the question.
  expect(at("set an alarm by 12 tonight")).toBeUndefined();
  expect(at("wake me by 2 this night")).toBeUndefined();
  expect(at("set an alarm for 3 friends at 8pm")).toBeUndefined();
  expect(meridiemReply("PM brooo")).toBe("pm"); expect(meridiemReply("it's AM please")).toBe("am"); expect(meridiemReply("I am going")).toBeUndefined();
  expect(withMeridiem("set an alarm for 10", "pm")).toBe("set an alarm for 10 pm");
});
it("names the product, not the marketplace, in a recommendation request", () => {
  expect(campusSearch("I'm planning on buying a new laptop for work and school. What do you recommend from the marketplace?")).toEqual({ kind: "products", query: "laptop" });
});
it("separates laptop budgets, named shops and uploaded lessons from conversation text",()=>{
  expect(campusSearch("I am looking for a laptop with cheap and affordable pricing")).toEqual({kind:"products",query:"laptop",cheapest:true});
  expect(campusSearch("Show me 3 laptops from Benin Tech under ₦240,000")).toEqual({kind:"products",query:"laptop",limit:3,cheapest:true,maxNaira:240000,vendor:"Benin Tech"});
  expect(campusSearch("Find a laptop below 250k from different vendors")).toEqual({kind:"products",query:"laptop",cheapest:true,maxNaira:250000});
  expect(campusSearch("Find any uploaded tutorial for computer engineering courses")).toEqual({kind:"lessons",query:"computer engineering"});
  expect(campusSearch("I don't want a cheap laptop")).toBeUndefined();
});
