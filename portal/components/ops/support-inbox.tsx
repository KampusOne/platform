"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { PortalShell } from "@/components/portal-shell";
import { useAdminContext } from "@/components/admin-context";
import { usePortalAuth } from "@/components/auth-provider";
import { portalApi } from "@/lib/api";
import { formatDate, relativeTime, requestId, titleCase } from "./format";
import { OpsIcon } from "./icons";
import { useResource } from "./use-resource";
import type { SupportList, SupportRow, SupportThread } from "./types";

const QUEUES = [
  { id: "waiting", label: "Waiting" },
  { id: "overdue", label: "Over 24h" },
  { id: "mine", label: "Mine" },
  { id: "unassigned", label: "Unassigned" },
  { id: "resolved", label: "Resolved" },
  { id: "all", label: "All" },
] as const;
type Queue = (typeof QUEUES)[number]["id"];
const CATEGORIES = ["ALL", "ACCOUNT", "ORDER", "TUTORIAL", "DELIVERY", "PAYMENT", "SAFETY", "CONTENT", "APPEAL", "PRIVACY"];
const STATUS_TONE: Record<string, string> = { OPEN: "attention", IN_REVIEW: "info", WAITING_ON_STUDENT: "clear", RESOLVED: "muted" };
const STATUS_LABEL: Record<string, string> = { OPEN: "Open", IN_REVIEW: "In review", WAITING_ON_STUDENT: "Waiting on student", RESOLVED: "Resolved" };

type Filters = { queue: Queue; category: string; q: string; ticket: string | null };
function readFilters(): Filters {
  if (typeof window === "undefined") return { queue: "waiting", category: "ALL", q: "", ticket: null };
  const params = new URLSearchParams(window.location.search);
  const queue = QUEUES.some((q) => q.id === params.get("queue")) ? (params.get("queue") as Queue) : "waiting";
  const category = CATEGORIES.includes(params.get("category") ?? "") ? params.get("category")! : "ALL";
  return { queue, category, q: (params.get("q") ?? "").slice(0, 120), ticket: /^[0-9a-f-]{36}$/i.test(params.get("ticket") ?? "") ? params.get("ticket") : null };
}
function writeFilters(next: Filters, push: boolean) {
  const params = new URLSearchParams();
  if (next.queue !== "waiting") params.set("queue", next.queue);
  if (next.category !== "ALL") params.set("category", next.category);
  if (next.q) params.set("q", next.q);
  if (next.ticket) params.set("ticket", next.ticket);
  const url = `${window.location.pathname}${params.size ? `?${params}` : ""}`;
  if (push) window.history.pushState(next, "", url);
  else window.history.replaceState(next, "", url);
}

function StatusPill({ status }: { status: string }) {
  return <span className={`ops-status ops-status--${STATUS_TONE[status] ?? "muted"}`}><i aria-hidden="true" />{STATUS_LABEL[status] ?? titleCase(status)}</span>;
}

function TicketRow({ row, active, onOpen, now }: { row: SupportRow; active: boolean; onOpen(): void; now: number }) {
  const name = row.display_name ?? row.email;
  return (
    <li>
      <button type="button" className={`ops-ticket ${active ? "ops-ticket--active" : ""}`} aria-current={active ? "true" : undefined} onClick={onOpen}>
        <span className="ops-avatar ops-avatar--soft" aria-hidden="true">{name.slice(0, 2).toUpperCase()}</span>
        <span className="ops-ticket__body">
          <span className="ops-ticket__top"><strong>{row.subject.replace(/^App support · /i, "")}</strong><time dateTime={row.last_message_at} className={row.overdue ? "ops-text-critical" : ""}>{relativeTime(row.last_message_at, now)}</time></span>
          <span className="ops-ticket__who">{name} · {titleCase(row.category)}</span>
          <span className="ops-ticket__preview">{row.last_author === "STAFF" ? "Support: " : ""}{row.preview}</span>
          <span className="ops-ticket__tags">
            <StatusPill status={row.status} />
            {row.overdue && <span className="ops-status ops-status--critical"><i aria-hidden="true" />Over 24h</span>}
            {row.assignee_email ? <span className="ops-chip ops-chip--soft">{row.assignee_email.split("@")[0]}</span> : <span className="ops-chip ops-chip--outline">Unassigned</span>}
          </span>
        </span>
      </button>
    </li>
  );
}

function Conversation({ ticketId, onBack, onChanged, refresh }: { ticketId: string; refresh: number; onBack(): void; onChanged(): void }) {
  const { can, scope } = useAdminContext();
  const { user } = usePortalAuth();
  const [thread, retry, paused] = useResource<SupportThread>(can("support.view") ? `/v1/manage/support/${ticketId}` : null, refresh, 12000);
  const [body, setBody] = useState("");
  const [after, setAfter] = useState<"WAITING_ON_STUDENT" | "RESOLVED" | "IN_REVIEW">("WAITING_ON_STUDENT");
  const [pendingId, setPendingId] = useState(requestId);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const log = useRef<HTMLOListElement>(null);
  const atEnd = useRef(true);
  const previousCount = useRef(0);
  const canReply = can("support.manage");
  const messageCount = thread.state === "ready" ? thread.data.messages.length : 0;
  useLayoutEffect(() => {
    const node = log.current;
    if (node && (!previousCount.current || atEnd.current)) {
      const animate = previousCount.current && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      node.scrollTo({ top: node.scrollHeight, behavior: animate ? "smooth" : "auto" });
    }
    previousCount.current = node ? messageCount : 0;
  }, [messageCount, scope]);

  async function act(label: string, run: () => Promise<unknown>, success: string) {
    setBusy(label); setError(""); setNotice("");
    try { await run(); setNotice(success); onChanged(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "That did not go through. Try again."); }
    finally { setBusy(null); }
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy || body.trim().length < 2) return;
    // The same request ID is reused until the server confirms, so a retry never duplicates the reply.
    await act("send", async () => {
      await portalApi(`/v1/manage/support/${ticketId}/messages`, { method: "POST", body: JSON.stringify({ body: body.trim(), clientRequestId: pendingId, status: after }) });
      atEnd.current = true; setBody(""); setPendingId(requestId());
    }, after === "RESOLVED" ? "Reply sent and ticket resolved" : "Reply sent");
  }

  if (thread.state === "loading") return <section className="ops-thread" aria-busy="true"><div className="ops-skeleton"><div className="ops-skeleton__chart" /></div></section>;
  if (thread.state === "error") return <section className="ops-thread"><button type="button" className="ops-back" onClick={onBack}><OpsIcon name="back" size={18} />Inbox</button><div className="ops-state ops-state--error" role="alert"><h2>This ticket could not load</h2><p>{thread.error}</p><button type="button" className="ops-button" onClick={retry}>Try again</button></div></section>;
  const { ticket, messages, assignees } = thread.data;
  if (scope && ticket.institution_id !== scope) return <section className="ops-state"><h2>This ticket is outside your current university filter.</h2><button type="button" className="ops-button" onClick={onBack}>Back to inbox</button></section>;
  const studentName = ticket.display_name ?? ticket.email;
  return (
    <section className="ops-thread" aria-label={`Ticket: ${ticket.subject}`}>
      <header className="ops-thread__head">
        <div className="ops-thread__toolbar">
          <button type="button" className="ops-back" onClick={onBack}><OpsIcon name="back" size={18} />Inbox</button>
          <button type="button" aria-label="Refresh conversation" className="ops-icon-button" onClick={onChanged}><OpsIcon name="refresh" size={16} /></button>
        </div>
        <div className="ops-thread__title">
          <h2>{ticket.subject.replace(/^App support · /i, "")}</h2>
          <p>{studentName} · {ticket.email} · {ticket.university ?? "No university"} · {titleCase(ticket.category)}</p>
          <p className="ops-thread__id">Ticket {ticket.id.slice(0, 8)} · opened {formatDate(ticket.created_at, true)}{ticket.handler === "AUTOMATED" ? " · handled by automation" : ""}</p>
        </div>
        <StatusPill status={ticket.status} />
      </header>
      {canReply && (
        <div className="ops-thread__controls">
          <label><span>Assigned to</span>
            <select value={ticket.assigned_to ?? ""} disabled={Boolean(busy)} onChange={(event) => void act("assign", () => portalApi(`/v1/manage/support/${ticketId}/assign`, { method: "POST", body: JSON.stringify({ assignee: event.target.value || null }) }), "Assignment saved")}>
              <option value="">Unassigned</option>
              {assignees.map((a) => <option key={a.id} value={a.id}>{a.id === user?.id ? `Me (${a.email})` : a.email}</option>)}
              {ticket.assigned_to && !assignees.some((a) => a.id === ticket.assigned_to) && <option value={ticket.assigned_to} disabled>{ticket.assignee_email ?? "Previous assignee"} (no longer has access to this campus)</option>}
            </select>
          </label>
          {ticket.assigned_to !== user?.id && assignees.some((a) => a.id === user?.id) && <button type="button" className="ops-button ops-button--ghost" disabled={Boolean(busy)} onClick={() => void act("assign", () => portalApi(`/v1/manage/support/${ticketId}/assign`, { method: "POST", body: JSON.stringify({ assignee: "me", takeover: ticket.handler === "AUTOMATED" }) }), ticket.handler === "AUTOMATED" ? "You took over this conversation" : "Assigned to you")}>{ticket.handler === "AUTOMATED" ? "Take over" : "Assign to me"}</button>}
          <label><span>Status</span>
            <select value={ticket.status} disabled={Boolean(busy)} onChange={(event) => void act("status", () => portalApi(`/v1/manage/support/${ticketId}`, { method: "PATCH", body: JSON.stringify({ status: event.target.value }) }), "Status updated")}>
              {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </div>
      )}
      {paused && <button type="button" className="ops-button ops-button--ghost" onClick={retry}>Resume live updates</button>}
      <ol ref={log} className="ops-messages" aria-label="Conversation, oldest first" aria-live="polite" aria-relevant="additions"
        onScroll={({ currentTarget: node }) => { atEnd.current = node.scrollHeight - node.clientHeight - node.scrollTop < 72; }}>
        {messages.map((m) => (
          <li key={m.id} className={`ops-message ops-message--${m.author_role.toLowerCase()}`}>
            {m.author_role === "SYSTEM" ? <p className="ops-message__system">{m.body} · {formatDate(m.created_at, true)}</p> : (
              <>
                <p className="ops-message__meta"><strong>{m.author_role === "STUDENT" ? studentName : m.author_role === "AUTOMATED" ? "Automated reply" : m.staff_email ?? "KampusOne Support"}</strong><time dateTime={m.created_at}>{formatDate(m.created_at, true)}</time></p>
                <p className="ops-message__body">{m.body}</p>
              </>
            )}
          </li>
        ))}
      </ol>
      {canReply ? (
        <form className="ops-composer" onSubmit={send}>
          <label className="sr-only" htmlFor={`reply-${ticketId}`}>Reply to {studentName}</label>
          <textarea id={`reply-${ticketId}`} value={body} maxLength={4000} placeholder={`Reply to ${studentName}…`} disabled={!!busy} onChange={(event) => { setBody(event.target.value); if (error) { setError(""); setPendingId(requestId()); } }} rows={3} />
          <div className="ops-composer__row">
            <label><span className="sr-only">After sending</span>
              <select disabled={!!busy} value={after} onChange={(event) => setAfter(event.target.value as typeof after)}>
                <option value="WAITING_ON_STUDENT">Send and wait for student</option>
                <option value="RESOLVED">Send and resolve</option>
                <option value="IN_REVIEW">Send and keep in review</option>
              </select>
            </label>
            <button type="submit" className="ops-button" disabled={!!busy || body.trim().length < 2}><OpsIcon name="send" size={16} />{busy === "send" ? "Sending…" : error && busy === null && body ? "Retry send" : "Send reply"}</button>
          </div>
          <p className="ops-composer__hint">Students see your approved support name or KampusOne Support.</p>
        </form>
      ) : <p className="ops-banner ops-banner--info">You can read this conversation. Replying needs support management access.</p>}
      <div aria-live="polite">{error && <p className="form-error" role="alert">{error}</p>}{notice && !error && <p className="form-notice">{notice}</p>}</div>
    </section>
  );
}

function LegacyInbox({ rows, onChanged }: { rows: Extract<SupportList, { threaded: false }>["rows"]; onChanged(): void }) {
  const { can } = useAdminContext();
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const current = rows.find((r) => r.id === selected);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    try { await portalApi(`/v1/manage/support/${selected}`, { method: "PATCH", body: JSON.stringify({ reply: form.get("reply"), status: form.get("status") }) }); setSelected(null); onChanged(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "Could not save the reply."); }
  }
  return (
    <div className="ops-stack">
      <p className="ops-banner ops-banner--info"><OpsIcon name="alert" size={16} />Conversations, assignment and alerts switch on once the support database update is applied. Until then each ticket keeps a single reply.</p>
      <ul className="ops-ticket-list">
        {rows.map((r) => <li key={r.id}><button type="button" className={`ops-ticket ${selected === r.id ? "ops-ticket--active" : ""}`} onClick={() => setSelected(r.id)}><span className="ops-ticket__body"><span className="ops-ticket__top"><strong>{r.subject}</strong><time>{formatDate(r.created_at)}</time></span><span className="ops-ticket__who">{r.email} · {titleCase(r.category)}</span><span className="ops-ticket__tags"><StatusPill status={r.status} /></span></span></button></li>)}
      </ul>
      {current && can("support.manage") && (
        <form className="ops-card form-stack" onSubmit={submit}>
          <h2>{current.subject}</h2><p>{current.body}</p>
          <label>Reply<textarea required minLength={3} name="reply" defaultValue={current.reply ?? ""} /></label>
          <label>Status<select name="status" defaultValue="IN_REVIEW"><option>IN_REVIEW</option><option>RESOLVED</option><option>OPEN</option></select></label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions"><button type="button" className="ops-button ops-button--ghost" onClick={() => setSelected(null)}>Cancel</button><button className="ops-button">Save reply</button></div>
        </form>
      )}
    </div>
  );
}

export function OpsSupportInbox() {
  const { scopedPath, scope, can } = useAdminContext();
  const [filters, setFilters] = useState<Filters>(() => ({ queue: "waiting", category: "ALL", q: "", ticket: null }));
  const [search, setSearch] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState(1);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 60000);
    return () => window.clearInterval(timer);
  }, []);
  const listRef = useRef<HTMLDivElement>(null);
  const scrollKey = `k1-support-scroll:${scope}:${filters.queue}:${filters.category}:${filters.q}`;
  useEffect(() => {
    const initial = readFilters();
    queueMicrotask(() => { setFilters(initial); setSearch(initial.q); });
    const onPop = () => { const next = readFilters(); setFilters(next); setSearch(next.q); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    if (search === filters.q) return;
    const timer = window.setTimeout(() => { const next = { ...filters, q: search.trim() }; setFilters(next); setPage(1); writeFilters(next, false); }, 300);
    return () => window.clearTimeout(timer);
  }, [search, filters]);
  const params = new URLSearchParams({ queue: filters.queue, category: filters.category, page: String(page) });
  if (filters.q) params.set("q", filters.q);
  const [list, retry, paused] = useResource<SupportList>(can("support.view") ? scopedPath(`/v1/manage/support?${params}`) : null, refresh, 24000);
  const update = useCallback((patch: Partial<Filters>, push = false) => {
    setFilters((current) => { const next = { ...current, ...patch }; writeFilters(next, push); return next; });
    if (!("ticket" in patch)) setPage(1);
  }, []);
  // Returning from a ticket restores the list where the operator left it.
  useLayoutEffect(() => {
    if (list.state !== "ready" || filters.ticket && window.matchMedia("(max-width: 899px)").matches) return;
    try { const saved = Number(sessionStorage.getItem(scrollKey) ?? 0); if (listRef.current && saved) listRef.current.scrollTop = saved; } catch { /* optional */ }
  }, [list.state, filters.ticket, scrollKey]);
  const rememberScroll = () => { try { sessionStorage.setItem(scrollKey, String(listRef.current?.scrollTop ?? 0)); } catch { /* optional */ } };
  const changed = () => { setNow(Date.now()); setRefresh((n) => n + 1); };

  return (
    <PortalShell active="admin" eyebrow="" title="Support inbox" description="Start with students who have waited the longest."
      actions={<button type="button" className="ops-button ops-button--ghost" onClick={changed}><OpsIcon name="refresh" size={16} />{paused ? "Resume live updates" : "Refresh"}</button>}>
      {list.state === "ready" && !list.data.threaded ? <LegacyInbox rows={list.data.rows} onChanged={changed} /> : (
        <div className={`ops-inbox ${filters.ticket ? "ops-inbox--detail" : ""}`}>
          <div className="ops-inbox__list">
            <div className="ops-queue-tabs" role="tablist" aria-label="Support queues">
              {QUEUES.map((q) => {
                const count = list.state === "ready" && list.data.threaded ? list.data.counts[q.id] : null;
                return <button key={q.id} type="button" role="tab" aria-selected={filters.queue === q.id} className={q.id === "overdue" && count ? "ops-queue-tabs--alert" : ""} onClick={() => update({ queue: q.id, ticket: null })}>{q.label}{count !== null && <span>{count}</span>}</button>;
              })}
            </div>
            <div className="ops-filters">
              <label className="ops-search"><OpsIcon name="search" size={16} /><span className="sr-only">Search tickets</span><input type="search" value={search} placeholder="Search tickets" onChange={(event) => setSearch(event.target.value)} /></label>
              <label className="ops-select"><span className="sr-only">Category</span><select value={filters.category} onChange={(event) => update({ category: event.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{c === "ALL" ? "Categories" : titleCase(c)}</option>)}</select></label>
            </div>
            <div className="ops-inbox__scroll" ref={listRef} onScroll={rememberScroll}>
              {list.state === "loading" ? <div className="ops-skeleton" aria-busy="true" aria-label="Loading tickets"><div className="ops-skeleton__line" /><div className="ops-skeleton__line" /><div className="ops-skeleton__line" /></div>
                : list.state === "error" ? <div className="ops-state ops-state--error" role="alert"><h2>Tickets could not load</h2><p>{list.error}</p><button type="button" className="ops-button" onClick={retry}>Try again</button></div>
                : list.data.threaded && list.data.rows.length ? (
                  <>
                    <ul className="ops-ticket-list">{list.data.rows.map((row) => <TicketRow key={row.id} row={row} now={now} active={filters.ticket === row.id} onOpen={() => { rememberScroll(); update({ ticket: row.id }, true); }} />)}</ul>
                    {(page > 1 || list.data.hasMore) && <div className="ops-pager">{page > 1 && <button type="button" className="ops-button ops-button--ghost" onClick={() => setPage(page - 1)}>Newer</button>}{list.data.hasMore && <button type="button" className="ops-button ops-button--ghost" onClick={() => setPage(page + 1)}>More tickets</button>}</div>}
                  </>
                ) : (
                  <div className="ops-state"><OpsIcon name="check" size={28} /><h2>{filters.q || filters.category !== "ALL" ? "No ticket matches these filters" : filters.queue === "waiting" ? "Nobody is waiting for a reply" : "No tickets here"}</h2><p>{filters.q || filters.category !== "ALL" ? "Clear the search or category to see more." : "New student requests appear here as they arrive."}</p></div>
                )}
            </div>
          </div>
          <div className="ops-inbox__detail">
            {filters.ticket ? <Conversation refresh={refresh} key={filters.ticket} ticketId={filters.ticket} onChanged={changed} onBack={() => { if (window.history.state?.ticket) window.history.back(); else update({ ticket: null }); }} />
              : <div className="ops-state ops-inbox__placeholder"><OpsIcon name="inbox" size={30} /><h2>Choose a ticket</h2><p>The full conversation, assignment and reply box open here.</p></div>}
          </div>
        </div>
      )}
    </PortalShell>
  );
}
