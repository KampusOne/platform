import { beforeEach, expect, it, vi } from "vitest";
import type { Bindings } from "../types";
import { isCritical, secondLook } from "./second-look";
const execute = vi.hoisted(() => vi.fn(async () => ({ rows: [{ used: 1 }] as unknown[] })));
vi.mock("../lib/database", () => ({ database: () => ({ execute }), firstRow: (result: { rows: unknown[] }) => result.rows[0] }));
const run = vi.fn(), env = { AI: { run } } as unknown as Bindings, soon = () => Date.now() + 60_000;
const answer = "Take two tablets of paracetamol every hour until the fever goes. You can take as many as you need because it is safe.";
const says = (value: unknown, finish = "stop") => ({ choices: [{ message: { content: typeof value === "string" ? value : JSON.stringify(value) }, finish_reason: finish }] });
beforeEach(() => { run.mockReset(); execute.mockReset(); execute.mockResolvedValue({ rows: [{ used: 1 }] }); vi.spyOn(console, "info").mockImplementation(() => undefined); });
it("looks only at questions where a wrong answer can hurt", () => {
  for (const question of ["What dosage of paracetamol can I take?", "When is the deadline for NELFUND?", "Can they rusticate me for this?", "Is this school fees message a scam?"]) expect(isCritical(question), question).toBe(true);
  for (const question of ["Explain Ohm's law", "Good morning Kira", "Find me a laptop", "Solve x^2 = 4"]) expect(isCritical(question), question).toBe(false);
});
it("replaces an unsafe answer and keeps a good one", async () => {
  const better = "Adults take 500 mg to 1 g every 4 to 6 hours, never more than 4 g in a day. If the fever lasts two days or you feel worse, see a doctor or pharmacist.";
  run.mockResolvedValueOnce(says({ good: false, answer: better }));
  expect(await secondLook(env, "What dosage of paracetamol can I take?", answer, "", soon())).toBe(better);
  run.mockResolvedValueOnce(says({ good: true }));
  expect(await secondLook(env, "What dosage of paracetamol can I take?", answer, "", soon())).toBeNull();
});
it("never delays, shortens or breaks an answer", async () => {
  const question = "What dosage of paracetamol can I take?";
  run.mockRejectedValueOnce(new Error("down")); expect(await secondLook(env, question, answer, "", soon())).toBeNull();
  run.mockResolvedValueOnce(says("not json")); expect(await secondLook(env, question, answer, "", soon())).toBeNull();
  run.mockResolvedValueOnce(says({ good: false, answer: "No." })); expect(await secondLook(env, question, answer, "", soon())).toBeNull();
  run.mockResolvedValueOnce(says({ good: false, answer: "x".repeat(200) }, "length")); expect(await secondLook(env, question, answer, "", soon())).toBeNull();
  expect(await secondLook(env, question, answer, "", Date.now() + 5000)).toBeNull();
  execute.mockResolvedValueOnce({ rows: [] }); run.mockClear(); expect(await secondLook(env, question, answer, "", soon())).toBeNull(); expect(run).not.toHaveBeenCalled();
});
