"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useDesk } from "../context";
import { ago, when, words } from "../format";
import { useRead, useSettled } from "../read";
import { Block, Bones, Button, Empty, Head, Note, Pick, Search, Segments, Sheet, Show, Status, Tag, Text, Trouble, useAct } from "../ui";
import { StrayMails } from "./noah-mail";
import { PersonSheet } from "./people";

type Ticket = { id: string; user_id: string; email: string; display_name: string | null; category: string; subject: string; status: string; awaiting: string; handler: string; assigned_to: string | null; assignee_email: string | null; created_at: string; last_message_at: string; overdue: boolean; message_count: number; preview: string | null; last_author: string | null };
type Queue = { rows: Ticket[]; hasMore: boolean; page: number; counts: Record<string, number> };
const queues = [["waiting", "Waiting"], ["mine", "Mine"], ["unassigned", "Unassigned"], ["overdue", "Over a day"], ["resolved", "Resolved"], ["all", "All"]] as const;
const topics = [["ALL", "Every topic"], ["ACCOUNT", "Account"], ["ORDER", "Orders"], ["PAYMENT", "Payments"], ["DELIVERY", "Delivery"], ["TUTORIAL", "Lessons"], ["CONTENT", "Content"], ["SAFETY", "Safety"], ["APPEAL", "Appeals"], ["PRIVACY", "Privacy"]].map(([value, label]) => ({ value: value!, label: label! }));

export default function Support() { return <Suspense fallback={<Bones rows={7} />}><Inbox /></Suspense>; }
function Inbox() {
  const { at, owner } = useDesk(), params = useSearchParams(), first = params.get("ticket") ?? params.get("request"), [queue, setQueue] = useState("waiting"), [topic, setTopic] = useState("ALL"), [text, setText] = useState(""), [page, setPage] = useState(1), [open, setOpen] = useState<string | null>(first), q = useSettled(text.trim());
  const read = useRead<Queue>(at("/v1/manage/support", { queue, category: topic === "ALL" ? "" : topic, q, page: page > 1 ? page : "" }), { every: 40_000 });
  return <><Head title="Support" lead="Messages from people who need help. Answers arrive in their app. People who wrote by email get them by email too." />{owner ? <StrayMails first={params.get("mail")} /> : null}
    <Block><div className="d-row" style={{ marginBottom: 6 }}><Segments label="Queue" value={queue} onChange={(value) => { setQueue(value); setPage(1); }} options={queues.map(([value, label]) => ({ value, label, count: value === "all" || value === "resolved" ? undefined : read.data?.counts?.[value] }))} /><Pick small label="Topic" value={topic} onChange={(value) => { setTopic(value); setPage(1); }} options={topics} /><Search value={text} onChange={(value) => { setText(value); setPage(1); }} placeholder="Name, email or subject" /></div>
      <Show read={read} rows={8}>{(data) => data.rows.length ? <><ul className="d-lines">{data.rows.map((ticket) => <li key={ticket.id}><button type="button" className="d-line" onClick={() => setOpen(ticket.id)}><span className="grow"><strong>{ticket.subject}</strong><span className="d-sub">{ticket.display_name || ticket.email}, {words(ticket.category).toLowerCase()}{ticket.preview ? `: ${ticket.preview}` : ""}</span><span className="d-row" style={{ marginTop: 5 }}>{ticket.overdue ? <Tag tone="bad">Waiting over a day</Tag> : <Status value={ticket.status} />}{ticket.assignee_email ? <span className="d-hint">{ticket.assignee_email}</span> : ticket.status !== "RESOLVED" ? <span className="d-hint">Nobody has it</span> : null}</span></span><time>{ago(ticket.last_message_at)}</time></button></li>)}</ul>
        {page > 1 || data.hasMore ? <nav className="d-pager"><span>Page {page}</span><span className="d-row"><Button small icon="left" label="Previous page" disabled={page < 2} onClick={() => setPage(page - 1)} /><Button small icon="right" label="Next page" disabled={!data.hasMore} onClick={() => setPage(page + 1)} /></span></nav> : null}</> : <Empty title={queue === "waiting" ? "Nobody is waiting" : "Nothing here"}>{queue === "waiting" ? "New messages will show here as they arrive." : "Choose another queue to see more."}</Empty>}</Show></Block>
    {open ? <Thread key={open} id={open} onClose={() => setOpen(null)} onChanged={read.reload} /> : null}</>;
}
type Detail = { ticket: Ticket & { university: string | null; resolved_at: string | null }; messages: { id: string; author_role: string; body: string; created_at: string; staff_email: string | null }[]; assignees: { id: string; email: string }[] };
const quick = ["Thanks for writing in. I am checking this now and will come back to you here.", "This is fixed. Please close the app, open it again and tell me if it still happens.", "Please send the order number and a screenshot so I can check it."];
function Thread({ id, onClose, onChanged }: { id: string; onClose(): void; onChanged(): void }) {
  const { can } = useDesk(), read = useRead<Detail>(`/v1/manage/support/${id}`, { every: 20_000 }), { act, run, busy } = useAct(), [reply, setReply] = useState(""), [error, setError] = useState(""), [requestId, setRequestId] = useState(() => crypto.randomUUID()), [person, setPerson] = useState(false);
  const data = read.data, ticket = data?.ticket, manage = can("support.manage"), after = () => { read.reload(); onChanged(); };
  async function send(status: string) {
    setError("");
    const failed = await act("POST", `/v1/manage/support/${id}/messages`, { body: reply.trim(), clientRequestId: requestId, status }, status === "RESOLVED" ? "Sent and resolved" : "Sent", () => { setReply(""); setRequestId(crypto.randomUUID()); after(); });
    if (failed) setError(failed);
  }
  return <Sheet wide title={ticket?.subject ?? "Message"} lead={ticket ? `${ticket.display_name || ticket.email}${ticket.university ? `, ${ticket.university}` : ""}` : undefined} onClose={onClose}
    foot={manage && ticket ? <div style={{ width: "100%", display: "grid", gap: 10 }}><Text rows={3} value={reply} onChange={setReply} max={4000} label="Your answer" placeholder="Write your answer" /><div className="d-row"><Button kind="main" busy={busy} disabled={reply.trim().length < 2} onClick={() => void send("WAITING_ON_STUDENT")}>Send</Button><Button busy={busy} disabled={reply.trim().length < 2} onClick={() => void send("RESOLVED")}>Send and resolve</Button>{ticket.status === "RESOLVED" ? <Button disabled={busy} onClick={() => void run("PATCH", `/v1/manage/support/${id}`, { status: "IN_REVIEW" }, "Opened again", after)}>Open again</Button> : <Button disabled={busy} onClick={() => void run("PATCH", `/v1/manage/support/${id}`, { status: "RESOLVED" }, "Resolved", after)}>Resolve without a reply</Button>}</div></div> : undefined}>
    <Trouble text={error} /><Show read={read} rows={6}>{({ ticket: item, messages, assignees }) => <div className="d-stack d-stack--tight">
      <div className="d-row"><Status value={item.status} /><span className="d-hint">{words(item.category)}, sent {when(item.created_at)}</span>{can("users.view") ? <Button small kind="plain" onClick={() => setPerson(true)}>Open their record</Button> : null}</div>
      {manage ? <div className="d-row"><span className="d-hint">Who has it</span><Pick small label="Who has it" value={item.assigned_to ?? ""} onChange={(value) => void run("POST", `/v1/manage/support/${id}/assign`, { assignee: value || null }, value ? "Assigned" : "Unassigned", after)} options={[{ value: "", label: "Nobody" }, ...assignees.map((staff) => ({ value: staff.id, label: staff.email }))]} />{item.assigned_to ? null : <Button small onClick={() => void run("POST", `/v1/manage/support/${id}/assign`, { assignee: "me" }, "It is yours", after)}>I’ll take it</Button>}{item.handler === "AI" ? <Button small onClick={() => void run("POST", `/v1/manage/support/${id}/assign`, { assignee: "me", takeover: true }, "You took over from Kira", after)}>Take over from Kira</Button> : null}</div> : null}
      <ol className="d-lines">{messages.map((message) => <li key={message.id}><div className="d-row d-row--apart"><strong>{message.author_role === "STAFF" ? message.staff_email ?? "Staff" : message.author_role === "AI" ? "Kira" : item.display_name || item.email}</strong><span className="d-hint">{when(message.created_at)}</span></div><p className="d-quote" style={{ marginTop: 4 }}>{message.body}</p></li>)}</ol>
      {messages.length ? null : <Note>This request has no message text. The subject is all that was sent.</Note>}
      {manage ? <div className="d-chips">{quick.map((text) => <button key={text} type="button" className="d-chip" style={{ textAlign: "left" }} onClick={() => setReply(text)}>{text}</button>)}</div> : null}
    </div>}</Show>
    {person && ticket ? <PersonSheet id={ticket.user_id} onClose={() => setPerson(false)} /> : null}
  </Sheet>;
}
