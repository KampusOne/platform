import { describe, expect, it } from "vitest";
import { bareRefusal, generateAI, type AIEnvironment } from "./ai-provider";

const answers = (...texts: string[]) => {
  const asked: { messages: { role: string; content: string }[] }[] = [];
  const env = { AI_ASSISTANT_ENABLED: "true", KIRA_STUDY_V2_ENABLED: "true", AI: { run: async (_model: string, body: { messages: { role: string; content: string }[] }) => { asked.push(body); return { choices: [{ message: { content: texts[asked.length - 1] ?? "?" }, finish_reason: "stop" }] }; } } } as unknown as AIEnvironment;
  return { env, asked };
};
describe("a harmless study page that a model turned away", () => {
  it("knows a bare refusal from an answer", () => {
    for (const text of ["I’m sorry, but I can’t process that request.", "Sorry, I can't help with that.", "I cannot assist with this request.", "I'm unable to summarize this, I can't continue."]) expect(bareRefusal(text)).toBe(true);
    for (const text of ["MAT 101 is taught from 8:00 to 9:00 in LT 1.", "Sorry to hear you missed the class. Here is what it covered: limits and continuity.", "I can’t see page 2 of the file, but page 1 says:\n" + "limits ".repeat(60), "Unable is an adjective."]) expect(bareRefusal(text)).toBe(false);
  });
  it("asks about a document once more", async () => {
    const { env, asked } = answers("I’m sorry, but I can’t process that request.", "**MAT 101** meets from 8:00 to 9:00 in LT 1.");
    const result = await generateAI(env, { mode: "summary", tier: "pro", sourceDocument: true, prompt: "Summarize: MAT 101\n8:00-9:00 LT 1" });
    expect(result.text).toContain("MAT 101");
    expect(asked).toHaveLength(2);
    expect(asked[1]!.messages.at(-1)!.content).toContain("ordinary study request");
  });
  it("keeps the first no when the second try fails, and never argues in an ordinary chat", async () => {
    const twice = answers("I’m sorry, but I can’t help with that.", "I’m sorry, but I can’t help with that.");
    expect((await generateAI(twice.env, { mode: "notes", prompt: "Notes on this" })).text).toContain("sorry");
    expect(twice.asked).toHaveLength(2);
    const chat = answers("I’m sorry, but I can’t help with that.");
    await generateAI(chat.env, { mode: "study", prompt: "Say something you should not" });
    expect(chat.asked).toHaveLength(1);
  });
});
