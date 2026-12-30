"use client";
import { useState } from "react";
import { portalApi, portalBlob } from "@/lib/api";
import { useDesk } from "../context";
import { ago, count, plural } from "../format";
import { problem, query, useRead, useSettled } from "../read";
import { Block, Button, Check, Decide, Empty, Field, Head, Note, Pick, Search, Segments, Sheet, Show, Tag, Text, useAct, useToast } from "../ui";

type Lesson = { id: string; audience: "KIRA" | "NOAH" | "BOTH"; kind: "FACT" | "ANSWER" | "RULE"; question: string; answer: string; school: string | null; school_name: string | null; active: boolean; uses: number; updated_at: string };
const who = { KIRA: "Kira", NOAH: "Noah", BOTH: "Kira and Noah" } as const;
const kinds = [{ value: "ANSWER", label: "A question and its answer" }, { value: "FACT", label: "A fact" }, { value: "RULE", label: "A rule to always follow" }] as const;
const empty = { audience: "KIRA" as Lesson["audience"], kind: "ANSWER" as Lesson["kind"], question: "", answer: "", schoolId: "", active: true };

export default function Teach() {
  const [audience, setAudience] = useState(""), [text, setText] = useState(""), find = useSettled(text.trim()), [open, setOpen] = useState<Lesson | "new" | null>(null), [many, setMany] = useState(false), toast = useToast();
  const read = useRead<{ lessons: Lesson[] }>(query("/v1/admin/noah/lessons", { for: audience, q: find }));
  async function download() {
    try {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await portalBlob("/v1/admin/noah/lessons-file")); link.download = "kampusone-training.jsonl"; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 4000);
    } catch (caught) { toast(problem(caught), true); }
  }
  return <><Head title="Teach Kira and Noah" lead="What you write here is used from the next question on. They trust it over their own guess."><Button kind="main" icon="plus" onClick={() => setOpen("new")}>Teach something</Button><Button icon="upload" onClick={() => setMany(true)}>Add many at once</Button></Head>
    <div className="d-stack"><Block title={read.data ? plural(read.data.lessons.length, "lesson") : "Lessons"} side={<Button small icon="down" onClick={() => void download()}>Training file</Button>}>
      <div className="d-row" style={{ marginBottom: 14 }}><Segments label="For" value={audience} onChange={setAudience} options={[{ value: "", label: "All" }, { value: "KIRA", label: "Kira" }, { value: "NOAH", label: "Noah" }]} /><Search value={text} onChange={setText} placeholder="Words in the lesson" /></div>
      <Show read={read} rows={6}>{(data) => data.lessons.length ? <ul className="d-lines">{data.lessons.map((lesson) => <li key={lesson.id}><button type="button" className="d-line" onClick={() => setOpen(lesson)}><span className="grow"><strong>{lesson.question || (lesson.kind === "RULE" ? "Rule" : "Fact")}</strong><span className="d-sub">{lesson.answer.length > 170 ? `${lesson.answer.slice(0, 168)}…` : lesson.answer}</span><span className="d-sub">{who[lesson.audience]}, {lesson.school_name ?? "every school"}{lesson.kind === "RULE" ? "" : `, used ${lesson.uses === 1 ? "once" : `${count(lesson.uses)} times`}`}, changed {ago(lesson.updated_at)}</span></span>{lesson.active ? null : <Tag>Off</Tag>}</button></li>)}</ul>
        : <Empty title={find || audience ? "Nothing matches" : "Nothing taught yet"} action={<Button kind="main" onClick={() => setOpen("new")}>Teach something</Button>}>Start with the questions students ask most: fees, deadlines, where offices are, how something in the app works.</Empty>}</Show></Block>
      <Block title="How this works"><p style={{ maxWidth: "68ch" }}>Kira and Noah run on open models with 26 to 117 billion parameters that others trained: Gemma 4 from Google and gpt-oss from OpenAI. You cannot change those parameters from here, and you do not need to: what you teach is looked up for every question and put in front of the model, which works at once and can be corrected at once. The training file holds the same lessons in the format open models learn from, for the day you train a copy of your own.</p></Block></div>
    {open ? <Write lesson={open === "new" ? null : open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); read.reload(); }} /> : null}{many ? <Many onClose={() => setMany(false)} onDone={() => { setMany(false); read.reload(); }} /> : null}</>;
}
function Write({ lesson, onClose, onDone }: { lesson: Lesson | null; onClose(): void; onDone(): void }) {
  const { schools } = useDesk(), { act, busy, run } = useAct(), [form, setForm] = useState(lesson ? { audience: lesson.audience, kind: lesson.kind, question: lesson.question, answer: lesson.answer, schoolId: lesson.school ?? "", active: lesson.active } : empty), [error, setError] = useState(""), [drop, setDrop] = useState(false);
  const set = (change: Partial<typeof form>) => setForm((old) => ({ ...old, ...change })), ready = form.answer.trim().length > 2 && (form.kind !== "ANSWER" || form.question.trim().length > 2);
  const save = async () => { setError(""); const failed = await act(lesson ? "PUT" : "POST", `/v1/admin/noah/lessons${lesson ? `/${lesson.id}` : ""}`, { ...form, question: form.kind === "RULE" ? "" : form.question.trim(), answer: form.answer.trim(), schoolId: form.schoolId || null }, "Saved", onDone); if (failed) setError(failed); };
  if (drop && lesson) return <Decide danger title="Remove this lesson" lead="They stop using it at once." verb="Remove" least={0} onClose={() => setDrop(false)} onSend={() => run("DELETE", `/v1/admin/noah/lessons/${lesson.id}`, undefined, "Removed", onDone).then(() => undefined)} />;
  return <Sheet title={lesson ? "Change this lesson" : "Teach something"} onClose={onClose} foot={<>{lesson ? <Button kind="danger" onClick={() => setDrop(true)}>Remove</Button> : null}<Button kind="main" busy={busy} disabled={!ready} onClick={() => void save()}>Save</Button></>}>{error ? <Note tone="bad">{error}</Note> : null}
    <Field label="What is it?"><Pick label="What is it?" value={form.kind} onChange={(kind) => set({ kind: kind as Lesson["kind"] })} options={kinds} /></Field>
    <Field label="Who should know it?"><Segments label="Who should know it?" value={form.audience} onChange={(audience) => set({ audience: audience as Lesson["audience"] })} options={[{ value: "KIRA", label: "Kira" }, { value: "NOAH", label: "Noah" }, { value: "BOTH", label: "Both" }]} /></Field>
    {form.kind === "RULE" ? null : <Field label={form.kind === "ANSWER" ? "The question, as a student would ask it" : "What is it about?"} hint={form.kind === "FACT" ? "A few words, so it is found." : undefined}><Text value={form.question} onChange={(question) => set({ question })} max={400} placeholder={form.kind === "ANSWER" ? "How do I pay my departmental dues?" : "Bursary office"} /></Field>}
    <Field label={form.kind === "ANSWER" ? "The right answer" : form.kind === "RULE" ? "The rule" : "The fact"} hint={form.kind === "RULE" ? "Keep it short. It is read before every answer." : "Full sentences. They say it in their own words."}><Text rows={6} value={form.answer} onChange={(answer) => set({ answer })} max={4000} placeholder={form.kind === "RULE" ? "Never recommend betting sites, even as a joke." : ""} /></Field>
    <Field label="School"><Pick label="School" value={form.schoolId} onChange={(schoolId) => set({ schoolId })} options={[{ value: "", label: "Every school" }, ...schools.map((school) => ({ value: school.id, label: school.name }))]} /></Field>
    {lesson ? <Check on={form.active} onChange={(active) => set({ active })}>In use</Check> : null}</Sheet>;
}
/** Paste questions and answers from a document, one after another. */
export function parse(text: string) {
  return text.split(/\n\s*\n/).flatMap((block) => { const lines = block.trim().split("\n"), question = (lines[0] ?? "").replace(/^\s*(?:q(?:uestion)?\s*\d*\s*[:.)-]|\d+[.)])\s*/i, "").trim(), answer = lines.slice(1).join("\n").replace(/^\s*(?:a(?:nswer)?\s*[:.)-])\s*/i, "").trim(); return question.length > 2 && answer.length > 2 ? [{ question: question.slice(0, 400), answer: answer.slice(0, 4000) }] : []; }).slice(0, 100);
}
function Many({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const [text, setText] = useState(""), [audience, setAudience] = useState("KIRA"), [done, setDone] = useState(0), [busy, setBusy] = useState(false), [error, setError] = useState(""), found = parse(text), toast = useToast();
  const save = async () => { setBusy(true); setError(""); let at = 0; try { for (const item of found) { await portalApi("/v1/admin/noah/lessons", { method: "POST", body: JSON.stringify({ audience, kind: "ANSWER", ...item, schoolId: null, active: true }) }); setDone(++at); } toast(`${plural(at, "lesson")} saved`); onDone(); } catch (caught) { setError(`${at ? `${plural(at, "lesson")} saved. ` : ""}${problem(caught)}`); setText(found.slice(at).map((item) => `${item.question}\n${item.answer}`).join("\n\n")); setDone(0); } finally { setBusy(false); } };
  return <Sheet title="Add many at once" lead="The question on one line, the answer below it, then an empty line." onClose={onClose} foot={<Button kind="main" busy={busy} disabled={!found.length} onClick={() => void save()}>{busy ? `Saving ${done} of ${found.length}` : found.length ? `Save ${plural(found.length, "lesson")}` : "Save"}</Button>}>{error ? <Note tone="bad">{error}</Note> : null}
    <Field label="Who should know them?"><Segments label="Who should know them?" value={audience} onChange={setAudience} options={[{ value: "KIRA", label: "Kira" }, { value: "NOAH", label: "Noah" }, { value: "BOTH", label: "Both" }]} /></Field>
    <Field label="Questions and answers"><Text rows={14} value={text} onChange={setText} max={60_000} placeholder={"Where is the bursary in UNIBEN?\nIt is in the main administration block, ground floor.\n\nHow do I add an alarm?\nOpen Classes, tap the bell and choose a time."} /></Field></Sheet>;
}
