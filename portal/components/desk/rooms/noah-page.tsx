"use client";
import { useState } from "react";
import { useDesk } from "../context";
import { when } from "../format";
import { NoahPanel, useNoah, type Action } from "../noah";
import { useRead } from "../read";
import { Block, Empty, Go, Head, Segments, Show, Status, Table, useAct } from "../ui";

export default function NoahPage() {
  const { owner } = useDesk(), [view, setView] = useState("chat");
  return <><Head title="Noah" lead="Ask for numbers, or hand over a job. Noah prepares it, you approve it."><Segments label="View" value={view} onChange={setView} options={[{ value: "chat", label: "Chat" }, { value: "done", label: "What Noah did" }]} />{owner ? <Go href="/admin/controls/noah" icon="controls">Settings</Go> : null}</Head>{view === "chat" ? <Chat /> : <Actions />}</>;
}
function Chat() {
  const { load, thread, start, busy, messages } = useNoah(), { run } = useAct(), read = useRead<{ threads: { id: string; title: string | null; updated_at: string }[] }>(`/v1/admin/noah/threads?n=${thread ?? ""}`);
  return <div className="d-cols"><div className="w8"><NoahPanel page /></div><Block title="Earlier chats" className="w4"><Show read={read} rows={5}>{(data) => data.threads.length ? <ul className="d-lines">{data.threads.map((item) => <li key={item.id} className="d-line"><button type="button" className="grow" disabled={busy} aria-current={item.id === thread || undefined} onClick={() => void load(item.id)}><strong style={item.id === thread && messages.length ? { color: "var(--clay-2)" } : undefined}>{item.title || "Chat"}</strong><span className="d-sub">{when(item.updated_at)}</span></button><button type="button" className="d-link" aria-label={`Delete ${item.title || "chat"}`} onClick={() => void run("DELETE", `/v1/admin/noah/threads/${item.id}`, undefined, "Chat deleted", () => { if (item.id === thread) start(); read.reload(); })}>Delete</button></li>)}</ul> : <Empty title="No earlier chats">Your chats with Noah are kept here. Only you can see them.</Empty>}</Show></Block></div>;
}
function Actions() {
  const read = useRead<{ actions: Action[] }>("/v1/admin/noah/actions");
  return <Block title="Prepared and carried out" note="Every action names who approved it."><Show read={read} rows={6}>{(data) => <Table label="Noah's actions" rows={data.actions} keyOf={(action) => action.id} empty={<Empty title="Nothing yet">Ask Noah to send a notice, an email or a news post and it will be listed here.</Empty>} columns={[
    { label: "Action", show: (action) => <>{action.title}{action.result ? <span className="d-sub">{action.result}</span> : null}</>, phone: "full" }, { label: "State", show: (action) => <Status value={action.status} /> }, { label: "Asked by", show: (action) => action.person ?? "Noah", phone: "hide" }, { label: "Approved by", show: (action) => action.decidedBy ?? "", phone: "hide" }, { label: "When", show: (action) => when(action.createdAt), end: true, phone: "lead" }]} />}</Show></Block>;
}
