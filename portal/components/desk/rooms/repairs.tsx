"use client";
import { useState } from "react";
import { portalApi } from "@/lib/api";
import { useNoah } from "../noah";
import { ago, count } from "../format";
import { problem as said, useRead } from "../read";
import { Block, Button, Decide, Empty, Field, Head, Note, Pick, Sheet, Show, Tag, Text, useAct, useToast } from "../ui";

type Place = { place: string; label: string; bytes: number; items: number | null; limit: number | null; note: string; measured: string };
type Storage = { places: Place[]; files: { used: number; limit: number; left: number } | null };
type Kit = { id: string; name: string; helps: string };
const since = (at: string) => { const said = ago(at); return said === "now" ? "just now" : /\d (?:min|h|d)$/.test(said) ? `${said} ago` : said; };
const GB = 1024 ** 3, size = (bytes: number) => bytes >= GB ? `${(bytes / GB).toFixed(2)} GB` : bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
const jobNames = ["lessons.prepare", "push.delivery", "mail.notifications", "mail.broadcasts", "noah.alerts", "commerce.expiry", "payouts.reconcile", "reviews.queue", "materials.release", "reports.daily", "noah.content", "elections.close", "upkeep.tidy", "push.receipts"];

export default function Repairs() {
  const storage = useRead<Storage>("/v1/admin/noah/storage"), repairs = useRead<{ kits: Kit[]; code: { connected: boolean; repo: string | null } }>("/v1/admin/noah/repairs"), { act, run } = useAct(), { ask } = useNoah(), toast = useToast(), [measuring, setMeasuring] = useState(false);
  const [working, setWorking] = useState(""), [results, setResults] = useState<Record<string, { text: string; bad: boolean }>>({}), [job, setJob] = useState(jobNames[0]!), [key, setKey] = useState(false), [leave, setLeave] = useState(false), [problem, setProblem] = useState("");
  const measure = async () => { setMeasuring(true); try { await portalApi("/v1/admin/noah/storage?fresh=1", { cache: "no-store", timeoutMs: 60_000 }); storage.reload(); } catch (caught) { toast(said(caught), true); } finally { setMeasuring(false); } };
  const start = async (kit: Kit) => { setWorking(kit.id); const failed = await act("POST", "/v1/admin/noah/repairs", { kit: kit.id, detail: kit.id === "background_job" ? job : null }, null, (result) => setResults((old) => ({ ...old, [kit.id]: { text: String(result.result), bad: false } })), 90_000); if (failed) setResults((old) => ({ ...old, [kit.id]: { text: failed, bad: true } })); setWorking(""); };
  return <><Head title="Storage and repairs" lead="How much room is left, tested fixes for the usual problems, and Noah’s way into the code." />
    <div className="d-stack"><Block title="Storage" side={<Button small icon="refresh" busy={measuring} onClick={() => void measure()}>Measure again</Button>}><Show read={storage} rows={4}>{(data) => <div className="d-stack d-stack--tight">
      {data.files ? <Meter label="Files in R2" used={data.files.used} limit={data.files.limit} note={`${size(data.files.left)} left of the ${size(data.files.limit)} that costs nothing`} /> : null}
      {data.places.filter((place) => place.limit && !place.place.startsWith("r2:")).map((place) => <Meter key={place.place} label={place.label} used={place.bytes} limit={place.limit!} note={`${size(Math.max(0, place.limit! - place.bytes))} left. ${place.note}`} />)}
      <ul className="d-lines">{data.places.map((place) => <li key={place.place} className="d-line"><span className="grow">{place.label}<span className="d-sub">{place.items === null ? "" : `${count(place.items)} files, `}measured {since(place.measured)}{place.note && !place.limit ? `. ${place.note}` : ""}</span></span><strong>{size(place.bytes)}</strong></li>)}</ul></div>}</Show></Block>
      <Block title="Repairs" note="Each one is tested, changes no money and deletes nothing. You can also ask Noah to run one."><Show read={repairs} rows={6}>{(data) => <ul className="d-lines">{data.kits.map((kit) => { const result = results[kit.id]; return <li key={kit.id} className="d-fixline"><div className="grow"><strong>{kit.name}</strong><p className="d-sub">{kit.helps}</p>{kit.id === "background_job" ? <div style={{ marginTop: 8, maxWidth: 260 }}><Pick small label="Job" value={job} onChange={setJob} options={jobNames.map((name) => ({ value: name, label: name }))} /></div> : null}{result ? <p role="status" style={{ marginTop: 8, color: result.bad ? "var(--bad)" : "var(--good)", fontWeight: 500 }}>{result.text}</p> : null}</div><Button small busy={working === kit.id} disabled={Boolean(working)} onClick={() => void start(kit)}>Run</Button></li>; })}</ul>}</Show></Block>
      <Block title="Code repairs" side={repairs.data ? repairs.data.code.connected ? <Tag tone="good">Connected</Tag> : <Tag tone="warn">Not connected</Tag> : null}><Show read={repairs} rows={3}>{(data) => data.code.connected ? <><p style={{ maxWidth: "68ch" }}>Noah can read {data.code.repo}, find a fault and prepare a repair. You confirm it, the project’s own checks run, and it goes live only when you release it.</p>
        <form className="d-row" style={{ marginTop: 14 }} onSubmit={(event) => { event.preventDefault(); if (problem.trim()) { ask(`Look into the code and fix this: ${problem.trim()}`); setProblem(""); } }}><div style={{ flex: "1 1 320px" }}><Text label="What is broken?" value={problem} onChange={setProblem} placeholder="What is broken, and where did you see it?" max={1500} /></div><Button type="submit" kind="main" disabled={!problem.trim()}>Ask Noah to fix it</Button></form>
        <div className="d-row" style={{ marginTop: 14 }}><Button small onClick={() => setKey(true)}>Replace the key</Button><Button small kind="danger" onClick={() => setLeave(true)}>Disconnect</Button></div></>
        : <Empty title="Noah cannot see the code yet" action={<Button kind="main" onClick={() => setKey(true)}>Add a GitHub key</Button>}>With a key he can find faults and prepare repairs even when no other AI subscription is running.</Empty>}</Show></Block></div>
    {key ? <Key onClose={() => setKey(false)} onDone={() => { setKey(false); repairs.reload(); }} /> : null}
    {leave ? <Decide danger title="Disconnect the code" lead="The key is deleted here. Remove it on GitHub too." verb="Disconnect" least={0} onClose={() => setLeave(false)} onSend={() => run("DELETE", "/v1/admin/noah/code", undefined, "Disconnected", () => { setLeave(false); repairs.reload(); }).then(() => undefined)} /> : null}</>;
}
function Meter({ label, used, limit, note }: { label: string; used: number; limit: number; note: string }) {
  const share = Math.min(1, used / limit);
  return <div className="d-meter"><div className="d-row d-row--apart"><strong>{label}</strong><span>{size(used)}</span></div><div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}><i style={{ width: `${Math.max(1, share * 100)}%`, background: share > .9 ? "var(--bad)" : share > .7 ? "#c97a14" : "var(--board-3)" }} /></div><p className="d-sub">{note}</p></div>;
}
function Key({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const { act, busy } = useAct(), [repo, setRepo] = useState("KampusOne/platform"), [token, setToken] = useState(""), [error, setError] = useState(""), good = /^(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{20,}$/.test(token.trim());
  return <Sheet title="GitHub key" lead="Only you can make one. It is encrypted before it is saved, and nobody can read it back." onClose={onClose} foot={<Button kind="main" busy={busy} disabled={!good || !/^[\w.-]+\/[\w.-]+$/.test(repo.trim())} onClick={() => { setError(""); void act("PUT", "/v1/admin/noah/code", { repo: repo.trim(), token: token.trim() }, "Noah can see the code", onDone, 30_000).then((failed) => { if (failed) setError(failed); }); }}>Save</Button>}>{error ? <Note tone="bad">{error}</Note> : null}
    <ol className="d-steps"><li><h3>Open GitHub</h3><p>Settings, Developer settings, Personal access tokens, Fine-grained tokens, Generate new token.</p></li><li><h3>Choose the project</h3><p>Only select repositories, then {repo}.</p></li><li><h3>Give three permissions</h3><p>Contents: read and write. Pull requests: read and write. Checks: read.</p></li></ol>
    <Field label="Project"><Text value={repo} onChange={setRepo} max={160} /></Field><Field label="Key" hint="It starts with github_pat_." error={token && !good ? "This does not look like a GitHub key." : undefined}><Text type="password" value={token} onChange={setToken} /></Field></Sheet>;
}
