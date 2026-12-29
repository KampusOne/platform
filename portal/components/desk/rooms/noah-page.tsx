"use client";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ToolsContext } from "../context";
import { when } from "../format";
import { Icon } from "../icons";
import { NoahPanel, useNoah, type Action } from "../noah";
import { useRead } from "../read";
import { Block, Button, Empty, Field, Go, Sheet, Show, Status, Table, Text, Trouble, useAct } from "../ui";

type Past = { id: string; title: string | null; updated_at: string };
const lagosDay = (value: string | Date) => new Date(new Date(value).getTime() + 36e5).toISOString().slice(0, 10);
/** Today, yesterday, this week, then by month. */
function groups(threads: Past[]) {
  const today = lagosDay(new Date()), yesterday = lagosDay(new Date(new Date().getTime() - 864e5)), week = lagosDay(new Date(new Date().getTime() - 6 * 864e5)), found: { name: string; items: Past[] }[] = [];
  for (const thread of threads) {
    const day = lagosDay(thread.updated_at), name = day === today ? "Today" : day === yesterday ? "Yesterday" : day >= week ? "This week" : new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "Africa/Lagos" }).format(new Date(thread.updated_at));
    if (found.at(-1)?.name === name) found.at(-1)!.items.push(thread); else found.push({ name, items: [thread] });
  }
  return found;
}
export default function NoahPage() {
  const { thread, start, busy, messages } = useNoah(), openTools = useContext(ToolsContext), [side, setSide] = useState(false), [log, setLog] = useState(false), [later, setLater] = useState(false), [mine, setMine] = useState(false);
  const read = useRead<{ threads: Past[]; name: string | null }>(`/v1/admin/noah/threads?n=${thread ?? ""}${messages.length > 1 && !busy ? "&d=1" : ""}`), data = read.data;
  const list = <PastChats threads={data?.threads ?? []} loading={!data} reload={read.reload} onDone={() => setSide(false)} />;
  return <div className="d-chat">
    <aside className="d-chat__past" aria-label="Your chats"><button type="button" className="d-chat__new" disabled={busy} onClick={start}><Icon name="edit" size={18} />New chat</button>{list}<div className="d-chat__more"><button type="button" onClick={() => setMine(true)}><Icon name="list" size={18} />My list</button><button type="button" onClick={() => setLater(true)}><Icon name="clock" size={18} />Reminders</button><button type="button" onClick={() => setLog(true)}><Icon name="history" size={18} />What Noah did</button><Go href="/admin/controls/noah" kind="plain" icon="plug">Slack and alerts</Go></div></aside>
    <NoahPanel page name={data?.name} before={<span className="d-chat__phone"><button type="button" aria-label="Your chats" onClick={() => setSide(true)}><Icon name="history" size={22} /></button></span>} />
    <span className="d-chat__phone d-chat__right"><button type="button" aria-label="New chat" disabled={busy || !messages.length} onClick={start}><Icon name="edit" size={21} /></button><button type="button" aria-label="All tools" onClick={openTools}><Icon name="menu" size={22} /></button></span>
    {side ? <Side onClose={() => setSide(false)}><button type="button" className="d-chat__new" disabled={busy} onClick={() => { start(); setSide(false); }}><Icon name="edit" size={18} />New chat</button>{list}<div className="d-chat__more"><button type="button" onClick={() => { setSide(false); setMine(true); }}><Icon name="list" size={18} />My list</button><button type="button" onClick={() => { setSide(false); setLater(true); }}><Icon name="clock" size={18} />Reminders</button><button type="button" onClick={() => { setSide(false); setLog(true); }}><Icon name="history" size={18} />What Noah did</button><Go href="/admin/controls/noah" kind="plain" icon="plug">Slack and alerts</Go></div></Side> : null}
    {log ? <Sheet wide title="What Noah did" lead="Everything he prepared, and who approved it." onClose={() => setLog(false)}><Actions /></Sheet> : null}
    {mine ? <Sheet title="My list" lead="Noah keeps it for you, here and in Slack. Tell him: put “call the print shop” on my list." onClose={() => setMine(false)}><MyList /></Sheet> : null}
    {later ? <Sheet title="Reminders" lead="What Noah will do later. Tell him in the chat, for example: every Monday at 8, send me the week in numbers." onClose={() => setLater(false)}><Reminders /></Sheet> : null}
  </div>;
}
/** Comes in from the left on a phone, where people expect their chats. */
function Side({ onClose, children }: { onClose(): void; children: React.ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { const node = box.current; node?.showModal(); return () => node?.close(); }, []);
  return <dialog ref={box} className="d-drawer d-drawer--left" aria-label="Your chats" onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>{children}</dialog>;
}
function PastChats({ threads, loading, reload, onDone }: { threads: Past[]; loading: boolean; reload(): void; onDone(): void }) {
  const { load, thread, start, busy } = useNoah(), { run } = useAct(), [text, setText] = useState(""), [sure, setSure] = useState<string | null>(null);
  const shown = useMemo(() => groups(threads.filter((item) => (item.title ?? "Chat").toLowerCase().includes(text.trim().toLowerCase()))), [threads, text]);
  return <>{threads.length > 6 ? <label className="d-chat__find"><Icon name="search" size={17} /><input value={text} placeholder="Search your chats" aria-label="Search your chats" onChange={(event) => setText(event.target.value)} /></label> : null}
    <div className="d-chat__list">{shown.map((group) => <section key={group.name}><h3>{group.name}</h3><ul>{group.items.map((item) => <li key={item.id} className={item.id === thread ? "is-open" : undefined}><button type="button" disabled={busy} aria-current={item.id === thread || undefined} onClick={() => { void load(item.id); onDone(); }}>{item.title || "Chat"}</button>
      {sure === item.id ? <button type="button" className="d-chat__sure" onClick={() => void run("DELETE", `/v1/admin/noah/threads/${item.id}`, undefined, "Chat deleted", () => { if (item.id === thread) start(); setSure(null); reload(); })}>Delete?</button> : <button type="button" className="d-chat__bin" aria-label={`Delete ${item.title || "chat"}`} onClick={() => setSure(item.id)}><Icon name="trash" size={16} /></button>}</li>)}</ul></section>)}
      {loading || threads.length ? threads.length && !shown.length ? <p className="d-hint">No chat has these words.</p> : null : <p className="d-hint">Your chats with Noah show here.</p>}</div></>;
}
function Actions() {
  const read = useRead<{ actions: Action[] }>("/v1/admin/noah/actions");
  return <Block><Show read={read} rows={6}>{(data) => <Table label="Noah's actions" rows={data.actions} keyOf={(action) => action.id} empty={<Empty title="Nothing yet">Ask Noah to send a notice, an email or a news post and it will be listed here.</Empty>} columns={[
    { label: "Action", show: (action) => <>{action.title}{action.result ? <span className="d-sub">{action.result}</span> : null}</>, phone: "full" }, { label: "State", show: (action) => <Status value={action.status} /> }, { label: "Asked by", show: (action) => action.person ?? "Noah", phone: "hide" }, { label: "Approved by", show: (action) => action.decidedBy ?? "", phone: "hide" }, { label: "When", show: (action) => when(action.createdAt), end: true, phone: "lead" }]} />}</Show></Block>;
}
type Item = { id: string; words: string; created_at: string };
function MyList() {
  const read = useRead<{ items: Item[] }>("/v1/admin/noah/list"), { act, run, busy } = useAct(), [text, setText] = useState(""), [error, setError] = useState("");
  const add = async () => { const words = text.trim(); if (words.length < 2) return; const failed = await act("POST", "/v1/admin/noah/list", { words }, null, () => { setText(""); read.reload(); }); setError(failed ?? ""); };
  return <div className="d-stack d-stack--tight"><form className="d-row d-row--fill" onSubmit={(event) => { event.preventDefault(); void add(); }}><Field label="Something to do"><Text value={text} onChange={setText} max={500} placeholder="Call the print shop" /></Field><Button kind="main" busy={busy} disabled={text.trim().length < 2} onClick={() => void add()}>Add</Button></form><Trouble text={error} />
    <Show read={read} rows={3}>{(data) => data.items.length ? <ul className="d-lines">{data.items.map((item) => <li key={item.id} className="d-line"><span className="grow">{item.words}<span className="d-sub">{when(item.created_at)}</span></span><Button small icon="check" disabled={busy} onClick={() => void run("POST", `/v1/admin/noah/list/${item.id}`, { state: "DONE" }, "Done", read.reload)}>Done</Button><Button small kind="plain" disabled={busy} label={`Remove ${item.words}`} onClick={() => void run("POST", `/v1/admin/noah/list/${item.id}`, { state: "DROPPED" }, "Removed", read.reload)}>Remove</Button></li>)}</ul> : <Empty title="Nothing on your list">Add something here, or tell Noah in the chat.</Empty>}</Show></div>;
}
type Reminder = { id: string; task: string; due_at: string; repeats: string | null; runs: number };
const everyWords: Record<string, string> = { DAILY: "every day", WEEKDAYS: "every weekday", WEEKLY: "every week", MONTHLY: "every month" };
function Reminders() {
  const read = useRead<{ reminders: Reminder[] }>("/v1/admin/noah/follow-ups"), { run, busy } = useAct();
  return <Show read={read} rows={3}>{(data) => data.reminders.length ? <ul className="d-lines">{data.reminders.map((item) => <li key={item.id} className="d-line"><span className="grow">{item.task}<span className="d-sub">{when(item.due_at)}{item.repeats ? `, ${everyWords[item.repeats]}` : ""}{item.runs ? `. Done ${item.runs} ${item.runs === 1 ? "time" : "times"}` : ""}</span></span><Button small disabled={busy} onClick={() => void run("DELETE", `/v1/admin/noah/follow-ups/${item.id}`, undefined, "Reminder cancelled", read.reload)}>Cancel</Button></li>)}</ul> : <Empty title="No reminders">Ask Noah for something later or regularly, and it shows here.</Empty>}</Show>;
}
