"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { portalApi } from "@/lib/api";
import { Ranking, Split, Trend, type ChartUnit } from "./charts";
import { useDesk } from "./context";
import { when } from "./format";
import { Icon } from "./icons";
import { problem } from "./read";
import { RichText } from "./rich-text";
import { Button, Status, useAct } from "./ui";

export type NoahChart = { title: string; type: "bar" | "line" | "pie"; unit?: ChartUnit; points: { label: string; value: number }[] };
export type Action = { id: string; kind: string; title: string; preview: { lines: { label: string; value: string }[]; body?: string; warning?: string }; status: string; result: string | null; createdAt?: string; person?: string | null; decidedBy?: string | null };
type Extra = { charts?: NoahChart[]; actions?: Action[]; sources?: { title: string; url: string }[] };
type Message = { id: string; role: "user" | "assistant"; text: string; data: Extra };
type Noah = { mine: boolean; open: boolean; setOpen(open: boolean): void; ask(text: string): void; messages: Message[]; busy: boolean; error: string; thread: string | null; start(): void; load(id: string): Promise<void>; settle(action: Action): void };
const NoahContext = createContext<Noah | null>(null);
export function useNoah() { const noah = useContext(NoahContext); if (!noah) throw new Error("useNoah needs the dashboard around it"); return noah; }

/** One conversation follows the person from page to page. */
export function NoahProvider({ children }: { children: ReactNode }) {
  // Noah works for the owner alone. The API checks this again.
  const { owner: mine } = useDesk();
  const [open, setOpen] = useState(false), [messages, setMessages] = useState<Message[]>([]), [thread, setThread] = useState<string | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const running = useRef(false), current = useRef<string | null>(null), next = useRef(1);
  const ask = useCallback((text: string) => {
    setOpen(true);
    if (running.current || !text.trim()) return;
    running.current = true; setBusy(true); setError("");
    setMessages((old) => [...old, { id: `q${next.current++}`, role: "user", text: text.trim(), data: {} }]);
    portalApi<{ threadId: string; answer: Extra & { text: string } }>("/v1/admin/noah/chat", { method: "POST", body: JSON.stringify({ threadId: current.current, message: text.trim() }), timeoutMs: 110_000 }).then(
      ({ threadId, answer }) => { current.current = threadId; setThread(threadId); setMessages((old) => [...old, { id: `a${next.current++}`, role: "assistant", text: answer.text, data: answer }]); },
      (caught: unknown) => setError(problem(caught)),
    ).finally(() => { running.current = false; setBusy(false); });
  }, []);
  const start = useCallback(() => { if (running.current) return; current.current = null; setThread(null); setMessages([]); setError(""); }, []);
  const load = useCallback(async (id: string) => {
    if (running.current) return;
    const saved = await portalApi<{ messages: { id: string; role: Message["role"]; content: string; data: Extra | null }[]; actions: Action[] }>(`/v1/admin/noah/threads/${id}`), latest = new Map(saved.actions.map((action) => [action.id, action]));
    current.current = id; setThread(id); setError("");
    setMessages(saved.messages.map((message) => ({ id: message.id, role: message.role, text: message.content, data: { ...message.data, actions: message.data?.actions?.map((action) => latest.get(action.id) ?? action) } })));
  }, []);
  const settle = useCallback((action: Action) => setMessages((old) => old.map((message) => message.data.actions?.some((item) => item.id === action.id) ? { ...message, data: { ...message.data, actions: message.data.actions.map((item) => item.id === action.id ? action : item) } } : message)), []);
  const value = useMemo(() => ({ mine, open: open && mine, setOpen, ask, messages, busy, error, thread, start, load, settle }), [mine, open, ask, messages, busy, error, thread, start, load, settle]);
  return <NoahContext.Provider value={value}>{children}</NoahContext.Provider>;
}

export function NoahDrawing({ chart }: { chart: NoahChart }) {
  if (chart.type === "line") return <Trend title={chart.title} unit={chart.unit} height={170} series={[{ name: chart.title }]} points={chart.points.map((point) => ({ label: point.label, values: [point.value] }))} />;
  return chart.type === "pie" ? <Split title={chart.title} unit={chart.unit} items={chart.points} /> : <Ranking title={chart.title} unit={chart.unit} items={chart.points} />;
}
/** Anything Noah wants to send, publish or change waits here until a person says so. */
export function ActionPaper({ action, onDone }: { action: Action; onDone(action: Action): void }) {
  const { act, busy } = useAct(), [error, setError] = useState(""), [body, setBody] = useState(false), waiting = action.status === "PENDING";
  async function decide(what: "confirm" | "cancel") {
    setError("");
    const failed = await act("POST", `/v1/admin/noah/actions/${action.id}/${what}`, {}, null, (result) => onDone(result.action as Action), 90_000);
    if (failed) setError(failed);
  }
  return <section className={`d-noah__paper${waiting ? " d-act" : ""}`} aria-label={action.title}><div className="d-row d-row--apart"><h3 style={{ margin: 0 }}>{action.title}</h3>{waiting ? null : <Status value={action.status} />}</div>
    <dl className="d-facts">{action.preview.lines.map((line) => [<dt key={`${line.label}-t`}>{line.label}</dt>, <dd key={`${line.label}-d`}>{line.value}</dd>])}</dl>
    {action.preview.body ? <><p className="d-quote" style={body ? undefined : { display: "-webkit-box", WebkitLineClamp: 6, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{action.preview.body}</p>{action.preview.body.length > 260 ? <button type="button" className="d-link" onClick={() => setBody(!body)}>{body ? "Show less" : "Show all of it"}</button> : null}</> : null}
    {action.preview.warning ? <p className="d-hint" style={{ marginTop: 8 }}>{action.preview.warning}</p> : null}{action.result ? <p style={{ marginTop: 8 }}>{action.result}</p> : null}{error ? <p role="alert" style={{ marginTop: 8, color: "var(--bad)" }}>{error}</p> : null}
    {waiting ? <div className="d-row" style={{ marginTop: 12 }}><Button kind="main" busy={busy} onClick={() => void decide("confirm")}>Yes, do it</Button><Button disabled={busy} onClick={() => void decide("cancel")}>No</Button></div> : null}</section>;
}

const tips = ["How are sales doing this month?", "What needs my attention today?", "Find campus news from today and prepare a post", "Look for insults or threats in the last 7 days"];
export function NoahPanel({ onClose, page }: { onClose?(): void; page?: boolean }) {
  const { messages, ask, busy, error, start, settle } = useNoah(), { can } = useDesk(), router = useRouter(), [text, setText] = useState(""), log = useRef<HTMLDivElement>(null), count = messages.length;
  useEffect(() => { const node = log.current; node?.scrollTo({ top: node.scrollHeight }); }, [count, busy, error]);
  const send = () => { if (text.trim() && !busy) { ask(text); setText(""); } };
  return <aside className={`d-noah${page ? " d-noah--page" : ""}`} aria-label="Noah">
    <header className="d-noah__head"><h2>Noah</h2>{messages.length ? <button type="button" aria-label="New chat" title="New chat" onClick={start}><Icon name="edit" size={19} /></button> : null}
      {page ? null : <><Link href="/admin/noah" aria-label="Open Noah on its own page" title="Open on its own page" prefetch={false} onClick={onClose}><Icon name="expand" size={19} /></Link><button type="button" aria-label="Close Noah" onClick={onClose}><Icon name="close" /></button></>}</header>
    <div className="d-noah__log" ref={log} aria-live="polite">
      {messages.length ? null : <><p>Ask about sales, people or anything waiting. I can also prepare emails, posts, notices and take-downs. Nothing goes out until you say yes.</p><div className="d-noah__tips">{tips.filter((_, index) => index !== 0 || can("finance.view")).map((tip) => <button key={tip} type="button" onClick={() => ask(tip)}>{tip}</button>)}</div></>}
      {messages.map((message) => message.role === "user" ? <p key={message.id} className="d-noah__me">{message.text}</p> : <div key={message.id} className="d-noah__it">
        <RichText text={message.text} />{message.data.charts?.map((chart) => <div key={chart.title} className="d-noah__paper"><NoahDrawing chart={chart} /></div>)}
        {message.data.actions?.map((action) => <ActionPaper key={action.id} action={action} onDone={(next) => { settle(next); router.refresh(); }} />)}
        {message.data.sources?.length ? <p className="d-noah__soft">From {message.data.sources.map((source, index) => <span key={source.url}>{index ? ", " : ""}<a href={source.url} target="_blank" rel="noreferrer">{source.title}</a></span>)}</p> : null}</div>)}
      {busy ? <div className="d-noah__wait" role="status" aria-label="Noah is working"><i /><i /><i /></div> : null}
      {error ? <div className="d-noah__it" role="alert"><p>{error}</p></div> : null}
    </div>
    <form className="d-noah__send" onSubmit={(event) => { event.preventDefault(); send(); }}><textarea rows={1} value={text} placeholder="Ask Noah" aria-label="Ask Noah" maxLength={4000} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }} /><button type="submit" aria-label="Send" disabled={busy || !text.trim()}><Icon name="up" /></button></form>
  </aside>;
}
export const alertTime = when;
