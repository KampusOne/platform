import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { imageProcessorURL } from "../src/lib/remote-timetable-image";
import { againPrompt, copyPrompt, othersPrompt, partPrompt, readResultPage, readResultPicture, rowsPrompt, uprightPrompt } from "../src/services/read-result";
import type { Bindings } from "../src/types";

/** Every picture has its own letter, so a test can say what the model sees on it. */
const picture = (letter: string) => ({ mimeType: "image/jpeg", data: "/9j/" + letter.repeat(600) });
const env = (run: unknown) => ({ AI: { run }, AI_ASSISTANT_ENABLED: "true", JWT_SECRET: "private-image-test-secret-".repeat(3), TIMETABLE_IMAGE_PROCESSOR_URL: imageProcessorURL }) as unknown as Bindings;
type Seen = { prompt: string; pictures: string[] };
const model = (answer: (seen: Seen) => string | Promise<string>) => {
  const looks: Seen[] = [], run = vi.fn(async (_model: string, request: { messages: { content: { text?: string; image_url?: { url: string } }[] }[] }) => {
    const content = request.messages.at(-1)!.content, seen = { prompt: content[0]!.text!, pictures: content.slice(1).map((part) => part.image_url!.url.split("base64,")[1]!.slice(4, 5)) };
    looks.push(seen);
    return { choices: [{ message: { content: await answer(seen) } }] };
  });
  return { looks, env: env(run) };
};
const cutting = (cut: (turn?: number) => unknown) => { const turns: (number | undefined)[] = []; vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => { const body = JSON.parse(String(init.body)) as { operation: string; turn?: number }; expect(body.operation).toBe("strips"); turns.push(body.turn); return Response.json({ cut: cut(body.turn) }); }); return turns; };
const strips = (...letters: string[]) => ({ page: { ...picture("P"), from: 0, to: 9 }, strips: letters.map((letter) => ({ ...picture(letter), from: 0, to: 5 })) });
const codes = (read: Awaited<ReturnType<typeof readResultPicture>>) => read!.sheet.terms.flatMap((term) => term.courses.map((course) => `${course.code} ${course.units ?? "?"}${course.grade ?? "?"}`));
const options = () => ({ deadline: Date.now() + 60_000, school: null });

const head = "S/N | CODE | TITLE | UNITS | SCORE | GRADE";
const rows = ["1 | MTH 110 | Algebra | 3 | 72 | A", "2 | PHY 111 | Mechanics | 3 | 61 | B", "3 | PHY 113 | Waves | 3 | 53 | C", "4 | PHY 109 | Practical | 2 | 70 | A", "5 | CHM 111 | Chemistry | 3 | 55 | C"], everything = ["MTH 110 3A", "PHY 111 3B", "PHY 113 3C", "PHY 109 2A", "CHM 111 3C"];
const total = "TOTAL UNITS: 14 | GPA: 3.93";
const page = (lines: string[], end = "") => ["2025/2026 FIRST SEMESTER", head, ...lines, end].filter(Boolean).join("\n");
beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

it("finds the courses that one look at the whole page leaves out", async () => {
  cutting(() => strips("Q", "R"));
  const { env, looks } = model(({ pictures }) => pictures[0] === "P" ? page([rows[0]!, rows[3]!, rows[4]!]) : pictures[0] === "Q" ? page(rows.slice(0, 3)) : rows.slice(2).join("\n"));
  const read = await readResultPicture(env, picture("O"), options());
  expect(codes(read)).toEqual(everything);
  expect(looks.slice(0, 3).map((look) => [look.pictures[0], look.prompt === copyPrompt || look.prompt === partPrompt])).toEqual([["P", true], ["Q", true], ["R", true]]);
});
it("does not wait for the other copy when the strips meet every printed total", async () => {
  cutting(() => strips("Q", "R"));
  const { env, looks } = model(({ pictures }) => pictures[0] === "P" ? new Promise<string>(() => undefined) : pictures[0] === "Q" ? page(rows.slice(0, 3)) : rows.slice(2).join("\n") + "\n" + total);
  const read = await readResultPicture(env, picture("O"), options());
  expect(codes(read)).toEqual(everything); expect(read).not.toHaveProperty("unsure"); expect(looks).toHaveLength(3);
});
it("asks about a disputed course again, on the strip that shows it", async () => {
  cutting(() => strips("Q", "R"));
  const { env, looks } = model(({ pictures, prompt }) => prompt.startsWith("Look at the picture again") ? "PHY 109 | 2 | A" : pictures[0] === "P" ? page([...rows.slice(0, 3), rows[3]!.replace("| 2 |", "| 3 |"), rows[4]!]) : pictures[0] === "Q" ? page(rows.slice(0, 3)) : rows.slice(2).join("\n"));
  const read = await readResultPicture(env, picture("O"), options());
  expect(codes(read)).toEqual(everything); expect(read).not.toHaveProperty("unsure");
  expect(looks.at(-1)).toEqual({ prompt: againPrompt(["PHY 109"]), pictures: ["R"] });
});
it("tells the student which course stayed unclear", async () => {
  cutting(() => strips("Q", "R"));
  const { env } = model(({ pictures, prompt }) => prompt.startsWith("Look at the picture again") ? "PHY 109 | 4 | A" : pictures[0] === "P" ? page([...rows.slice(0, 3), rows[3]!.replace("| 2 |", "| 3 |"), rows[4]!]) : pictures[0] === "Q" ? page(rows.slice(0, 3)) : rows.slice(2).join("\n"));
  expect((await readResultPicture(env, picture("O"), options()))!.unsure).toEqual(["PHY 109"]);
});
it("goes back for a printed line that both copies skipped", async () => {
  cutting(() => strips("Q", "R"));
  const missing = [rows[0]!, rows[1]!, rows[3]!, rows[4]!], { env, looks } = model(({ pictures, prompt }) => prompt === rowsPrompt([3]) ? rows[2]! : pictures[0] === "P" ? page(missing) : pictures[0] === "Q" ? page(missing.slice(0, 2)) : missing.slice(1).join("\n"));
  const read = await readResultPicture(env, picture("O"), options());
  expect(codes(read)).toEqual(everything); expect(read).not.toHaveProperty("holes");
  expect(looks.at(-1)!.pictures).toEqual(["Q"]);
});
it("looks for a missing course when the printed total is larger", async () => {
  cutting(() => strips("Q"));
  const bare = (list: string[]) => list.map((row) => row.replace(/^\d \| /, "")), lines = ["2025/2026 FIRST SEMESTER", "CODE | TITLE | UNITS | SCORE | GRADE", ...bare(rows.slice(0, 4)), "TOTAL UNITS: 14"].join("\n"), known = ["MTH 110", "PHY 111", "PHY 113", "PHY 109"];
  const { env } = model(({ prompt }) => prompt === othersPrompt(known) ? "CHM 111 | Chemistry | 3 | C\nGST 119 | Invented | 2 | B" : prompt.startsWith("Look at the picture again") ? known.map((code, index) => `${code} | ${[3, 3, 3, 2][index]} | ${["A", "B", "C", "A"][index]}`).join("\n") : lines);
  const read = await readResultPicture(env, picture("O"), options());
  // The invented one does not fit into the total any more.
  expect(codes(read)).toEqual(everything); expect(read).not.toHaveProperty("short");
  const silent = model(({ prompt }) => prompt === othersPrompt(known) ? "NONE" : prompt.startsWith("Look at the picture again") ? "" : lines);
  expect((await readResultPicture(silent.env, picture("O"), options()))!.short).toMatchObject([{ read: 11, said: 14 }]);
});
it("turns a page that lies on its side, after asking which way is up", async () => {
  const turns = cutting((turn) => turn === undefined ? { sideways: [90, 270], copies: [picture("X"), picture("Y")] } : strips("Q"));
  const { env, looks } = model(({ prompt }) => prompt === uprightPrompt ? "2" : page(rows, total));
  expect(codes(await readResultPicture(env, picture("O"), options()))).toEqual(everything);
  expect(turns).toEqual([undefined, 270]); expect(looks[0]).toEqual({ prompt: uprightPrompt, pictures: ["X", "Y"] });
});
it("reads the picture as it is when it cannot be cut", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  const { env, looks } = model(() => page(rows, total));
  expect(codes(await readResultPicture(env, picture("O"), options()))).toEqual(everything);
  expect(looks.map((look) => look.pictures)).toEqual([["O"]]);
});
it("asks a second time when an answer is late or fails", async () => {
  // Only the waiting is pretended. The signature for the picture service is real work and needs real turns.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const until = async (done: () => boolean) => { for (let turn = 0; turn < 20_000 && !done(); turn++) await new Promise((next) => setImmediate(next)); };
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  let asked = 0; const { env } = model(() => ++asked === 1 ? new Promise<string>(() => undefined) : page(rows, total));
  const late = readResultPicture(env, picture("O"), options());
  await until(() => asked === 1); await vi.advanceTimersByTimeAsync(8_100);
  expect(codes(await late)).toEqual(everything); expect(asked).toBe(2);
  asked = 0; const failing = model(() => { if (++asked === 1) throw new Error("capacity"); return page(rows, total); });
  expect(codes(await readResultPicture(failing.env, picture("O"), options()))).toEqual(everything);
});
it("reads a scanned page of a transcript with the same care and keeps its other words", async () => {
  cutting(() => strips("Q", "R"));
  const { env } = model(({ pictures }) => pictures[0] === "Q" ? page(rows.slice(0, 3)) : rows.slice(2).join("\n") + "\n" + total);
  const text = await readResultPage(env, picture("O"), "SAMPLE UNIVERSITY\nRemark: good standing\n" + page([rows[0]!, rows[1]!, rows[3]!], total), Date.now() + 50_000);
  for (const code of ["MTH 110", "PHY 111", "PHY 113", "PHY 109", "CHM 111"]) expect(text.split(code)).toHaveLength(2);
  expect(text).toContain("Remark: good standing"); expect(text).toContain("2025/2026 SESSION, FIRST SEMESTER");
});
