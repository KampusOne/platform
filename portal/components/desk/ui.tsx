"use client";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useDesk } from "./context";
import { count, initials, words } from "./format";
import { Icon, type IconName } from "./icons";
import { problem, query, useRead, useSettled, type Read } from "./read";
import { portalApi } from "@/lib/api";

/* ---------- Page structure ---------- */
export function Head({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  return <header className="d-head"><div><h1>{title}</h1>{lead ? <p className="d-head__lead">{lead}</p> : null}</div>{children ? <div className="d-head__do">{children}</div> : null}</header>;
}
export function Block({ title, note, side, className = "", id, children }: { title?: string; note?: ReactNode; side?: ReactNode; className?: string; id?: string; children: ReactNode }) {
  return <section className={`d-block ${className}`} id={id}>
    {title || side ? <div className="d-block__head"><div>{title ? <h2>{title}</h2> : null}{note ? <p>{note}</p> : null}</div>{side ? <div className="d-block__side">{side}</div> : null}</div> : null}
    {children}
  </section>;
}
export type Figure = { label: string; value: ReactNode; note?: ReactNode; now?: number; before?: number; against?: string; lowerIsBetter?: boolean; href?: string };
function Change({ now, before, against = "before", lowerIsBetter }: Figure) {
  if (now === undefined || before === undefined || !now && !before) return null;
  const up = now > before, same = now === before, text = same ? "No change" : before ? `${up ? "+" : "-"}${Math.round(Math.abs(now - before) / before * 100)}%` : "New";
  return <small><span className={same ? "same" : up !== Boolean(lowerIsBetter) ? "up" : "down"}>{text}</span> {same ? "" : `vs ${against}`}</small>;
}
export function Figures({ items }: { items: Figure[] }) {
  return <dl className="d-figs">{items.map((item) => {
    const inside = <><dt>{item.label}</dt><dd>{item.value}<Change {...item} />{item.note ? <small>{item.note}</small> : null}</dd></>;
    return item.href ? <Link key={item.label} href={item.href} className="d-fig" prefetch={false}>{inside}</Link> : <div key={item.label} className="d-fig">{inside}</div>;
  })}</dl>;
}
export function Facts({ items }: { items: [string, ReactNode][] }) {
  return <dl className="d-facts">{items.filter(([, value]) => value !== undefined && value !== null && value !== "").flatMap(([label, value]) => [<dt key={`${label}-t`}>{label}</dt>, <dd key={`${label}-d`}>{value}</dd>])}</dl>;
}

/* ---------- Buttons and fields ---------- */
type ButtonProps = { kind?: "main" | "quiet" | "plain" | "danger" | "stop" | "board"; small?: boolean; busy?: boolean; icon?: IconName; label?: string; children?: ReactNode; onClick?(): void; type?: "button" | "submit"; disabled?: boolean; form?: string };
export function Button({ kind = "quiet", small, busy, icon, label, children, onClick, type = "button", disabled, form }: ButtonProps) {
  const alone = !children;
  return <button type={type} form={form} className={`d-btn${kind === "quiet" ? "" : ` d-btn--${kind}`}${small ? " d-btn--small" : ""}${alone ? " d-btn--square" : ""}`} onClick={onClick} disabled={disabled || busy} aria-label={label} title={alone ? label : undefined} aria-busy={busy || undefined}>
    {busy ? <span className="d-spin" aria-hidden="true" /> : icon ? <Icon name={icon} size={18} /> : null}{children}
  </button>;
}
export function Go({ href, kind = "quiet", small, icon, children }: { href: string; kind?: "main" | "quiet" | "plain" | "board"; small?: boolean; icon?: IconName; children: ReactNode }) {
  const className = `d-btn${kind === "quiet" ? "" : ` d-btn--${kind}`}${small ? " d-btn--small" : ""}`, inside = <>{icon ? <Icon name={icon} size={18} /> : null}{children}</>;
  return /^https?:/.test(href) ? <a href={href} target="_blank" rel="noreferrer" className={className}>{inside}</a> : <Link href={href} className={className} prefetch={false}>{inside}</Link>;
}
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: ReactNode }) {
  return <label className="d-field"><span>{label}</span>{children}{error ? <small className="is-bad" role="alert">{error}</small> : hint ? <small>{hint}</small> : null}</label>;
}
type TextProps = { value: string; onChange(value: string): void; placeholder?: string; type?: string; max?: number; small?: boolean; disabled?: boolean; required?: boolean; rows?: number; autoFocus?: boolean; label?: string; mode?: "text" | "numeric" | "decimal" | "url" | "email" | "search"; complete?: string; bad?: boolean };
export function Text({ value, onChange, placeholder, type = "text", max, small, disabled, required, rows, autoFocus, label, mode, complete = "off", bad }: TextProps) {
  const shared = { className: `d-input${small ? " d-input--small" : ""}`, value, placeholder, maxLength: max, disabled, required, autoFocus, "aria-label": label, "aria-invalid": bad || undefined };
  return rows ? <textarea {...shared} rows={rows} onChange={(event) => onChange(event.target.value)} /> : <input {...shared} type={type} inputMode={mode} autoComplete={complete} onChange={(event) => onChange(event.target.value)} />;
}
export function Amount({ value, onChange, small, disabled, label }: { value: string; onChange(value: string): void; small?: boolean; disabled?: boolean; label?: string }) {
  return <span className="d-with"><i>₦</i><Text value={value} onChange={(next) => onChange(next.replace(/[^\d.]/g, ""))} mode="decimal" small={small} disabled={disabled} label={label} /></span>;
}
export function Unit({ value, onChange, unit, disabled, label }: { value: string; onChange(value: string): void; unit: string; disabled?: boolean; label?: string }) {
  return <span className="d-with d-with--end"><Text value={value} onChange={(next) => onChange(next.replace(/[^\d.]/g, ""))} mode="decimal" disabled={disabled} label={label} /><i>{unit}</i></span>;
}
export type Option = { value: string; label: string };
export const options = (values: readonly string[]): Option[] => values.map((value) => ({ value, label: words(value) }));
export function Pick({ value, onChange, options: list, label, small, disabled }: { value: string; onChange(value: string): void; options: readonly Option[]; label?: string; small?: boolean; disabled?: boolean }) {
  return <select className={`d-input${small ? " d-input--small" : ""}`} value={value} onChange={(event) => onChange(event.target.value)} aria-label={label} disabled={disabled}>{list.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>;
}
export function Segments({ value, onChange, options: list, label }: { value: string; onChange(value: string): void; options: readonly (Option & { count?: number })[]; label: string }) {
  return <div className="d-segs" role="group" aria-label={label}>{list.map((item) => <button key={item.value} type="button" aria-pressed={value === item.value} onClick={() => onChange(item.value)}>{item.label}{item.count ? ` ${count(item.count)}` : ""}</button>)}</div>;
}
export function Search({ value, onChange, placeholder }: { value: string; onChange(value: string): void; placeholder: string }) {
  return <span className="d-with d-search"><Icon name="search" size={17} /><Text small type="search" mode="search" value={value} onChange={onChange} placeholder={placeholder} label={placeholder} /></span>;
}
export function Switch({ on, onChange, title, note, disabled }: { on: boolean; onChange(on: boolean): void; title: string; note?: ReactNode; disabled?: boolean }) {
  return <label className="d-switch"><span><strong>{title}</strong>{note ? <small>{note}</small> : null}</span><input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(event) => onChange(event.target.checked)} /></label>;
}
export function Check({ on, onChange, children, disabled }: { on: boolean; onChange(on: boolean): void; children: ReactNode; disabled?: boolean }) {
  return <label className="d-check"><input type="checkbox" checked={on} disabled={disabled} onChange={(event) => onChange(event.target.checked)} /><span>{children}</span></label>;
}

/* ---------- Small pieces ---------- */
export type Tone = "good" | "warn" | "bad" | "note" | "plain";
const tones: Record<string, Tone> = {};
const mark = (tone: Tone, list: string) => list.split(" ").forEach((name) => { tones[name] = tone; });
mark("good", "ACTIVE APPROVED PUBLISHED VERIFIED MANUALLY_VERIFIED COMPLETED PAID RESOLVED LIVE SUCCEEDED DONE SENT DELIVERED RELEASED ALLOWED KEPT SUCCESS PROCESSED DELIVERING ACCEPTED READY");
mark("warn", "PENDING SUBMITTED IN_REVIEW UNDER_REVIEW OPEN REQUESTED NEEDS_CORRECTION PROCESSING QUEUED REPORTED FLAGGED PREPARING PAUSED SCHEDULED EXPIRING PENDING_PROVIDER DRAFT RUNNING WAITING_ON_STUDENT PAYMENT_PENDING AWAITING_PAYMENT");
mark("bad", "REJECTED SUSPENDED FAILED CANCELLED REMOVED RESTRICTED PROHIBITED DISPUTED EXPIRED BLOCKED REVOKED HIDDEN_BY_MODERATION TAKEN_DOWN REFUNDED BANNED");
mark("note", "IN_DELIVERY READY_FOR_PICKUP DISPATCHED PREPARED CATALOGUED ASSIGNED");
export const toneOf = (status: unknown): Tone => tones[String(status ?? "").toUpperCase()] ?? "plain";
export function Tag({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) { return <span className={`d-tag${tone === "plain" ? "" : ` d-tag--${tone}`}`}>{children}</span>; }
export const Status = ({ value }: { value: unknown }) => value ? <Tag tone={toneOf(value)}>{words(value)}</Tag> : null;
export function Face({ name, src, big }: { name: unknown; src?: string | null; big?: boolean }) {
  const [broken, setBroken] = useState("");
  const className = `d-face${big ? " d-face--big" : ""}`;
  // eslint-disable-next-line @next/next/no-img-element -- member photos come from the API with short-lived addresses
  return src && broken !== src ? <img className={className} src={src} alt="" loading="lazy" onError={() => setBroken(src)} /> : <span className={className} aria-hidden="true">{initials(name)}</span>;
}
/** A person's name that opens their record. */
export const Name = ({ id, children }: { id: string | null | undefined; children: ReactNode }) => id ? <Link className="d-name" href={`/admin/people?person=${id}`} prefetch={false}>{children}</Link> : <>{children}</>;
export function Shot({ src, alt = "", big }: { src?: string | null; alt?: string; big?: boolean }) {
  // eslint-disable-next-line @next/next/no-img-element -- uploaded pictures come from the API
  return src ? <img className={`d-shot${big ? " d-shot--big" : ""}`} src={src} alt={alt} loading="lazy" /> : big ? null : <span className="d-shot" aria-hidden="true" />;
}
/** How full something is. Red from nine tenths. */
export function Meter({ label, value, share, note }: { label: string; value: ReactNode; share: number; note?: ReactNode }) {
  const part = Math.min(1, Math.max(0, share));
  return <div className="d-fill"><div className="d-row d-row--apart"><strong>{label}</strong><span>{value}</span></div><div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}><i style={{ width: `${Math.max(1, part * 100)}%`, background: part > .9 ? "var(--bad)" : part > .7 ? "#c97a14" : "var(--board-3)" }} /></div>{note ? <p className="d-sub">{note}</p> : null}</div>;
}
export function Note({ tone = "note", children }: { tone?: "note" | "good" | "warn" | "bad"; children: ReactNode }) {
  return <div className={`d-note${tone === "note" ? "" : ` d-note--${tone}`}`} role={tone === "bad" ? "alert" : undefined}><Icon name={tone === "good" ? "check" : tone === "note" ? "info" : "alert"} size={19} /><div>{children}</div></div>;
}
export const Trouble = ({ text }: { text: string }) => text ? <Note tone="bad">{text}</Note> : null;
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) { return <div className="d-empty"><strong>{title}</strong>{children}{action ? <div>{action}</div> : null}</div>; }
export function Bones({ rows = 5 }: { rows?: number }) { return <div className="d-bones" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, index) => <i key={index} />)}</div>; }

/** Loading, failure and refreshing are handled in one place for every page. */
export function Show<T>({ read, rows, children }: { read: Read<T>; rows?: number; children(data: T): ReactNode }) {
  if (read.data === undefined) return read.error ? read.status === 403 ? <Empty title="Your access does not include this">Ask the platform administrator to add it to your staff access.</Empty>
    : <Empty title="This did not load" action={<Button icon="refresh" onClick={read.reload}>Try again</Button>}>{read.error}</Empty> : <Bones rows={rows} />;
  return <div className={read.busy ? "is-stale" : undefined} aria-busy={read.busy || undefined}>{read.error ? <Note tone="warn">These figures could not be refreshed. {read.error} <button type="button" onClick={read.reload}>Try again</button></Note> : null}{children(read.data)}</div>;
}
export type Column<T> = { label: string; show(row: T): ReactNode; end?: boolean; phone?: "hide" | "lead" | "full" };
export function Table<T>({ label, rows, columns, keyOf, onOpen, open, empty }: { label: string; rows: readonly T[]; columns: Column<NoInfer<T>>[]; keyOf(row: NoInfer<T>): string; onOpen?(row: NoInfer<T>): void; open?: string | null; empty: ReactNode }) {
  if (!rows.length) return <>{empty}</>;
  return <div className="d-tablebox"><table className="d-table d-table--stack"><caption className="sr">{label}</caption>
    <thead><tr>{columns.map((column) => <th key={column.label} scope="col" className={column.end ? "end" : undefined}>{column.label}</th>)}</tr></thead>
    <tbody>{rows.map((row) => { const id = keyOf(row); return <tr key={id} data-open={onOpen ? "" : undefined} aria-selected={open === id || undefined} onClick={onOpen ? (event) => { if (!(event.target as HTMLElement).closest("button,a,input,label,select")) onOpen(row); } : undefined}>
      {columns.map((column, index) => <td key={column.label} className={column.end ? "end" : undefined} data-phone={column.phone}>{index === 0 && onOpen ? <button type="button" className="d-open" onClick={() => onOpen(row)}>{column.show(row)}</button> : column.show(row)}</td>)}
    </tr>; })}</tbody></table></div>;
}
export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage(page: number): void }) {
  if (total <= size && page === 1) return null;
  return <nav className="d-pager" aria-label="Pages"><span>{count((page - 1) * size + 1)} to {count(Math.min(total, page * size))} of {count(total)}</span><span className="d-row"><Button small icon="left" label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} /><Button small icon="right" label="Next page" disabled={page * size >= total} onClick={() => onPage(page + 1)} /></span></nav>;
}

/* ---------- Popups ---------- */
export function Sheet({ title, lead, onClose, foot, wide, children }: { title: ReactNode; lead?: ReactNode; onClose(): void; foot?: ReactNode; wide?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null), name = useId();
  useEffect(() => {
    const node = box.current, back = document.activeElement as HTMLElement | null;
    if (!node) return;
    node.showModal(); document.body.style.overflow = "hidden";
    return () => { node.close(); if (!document.querySelector("dialog[open]")) document.body.style.overflow = ""; back?.focus?.(); };
  }, []);
  return <dialog ref={box} className={`d-pop${wide ? " d-pop--wide" : ""}`} aria-labelledby={name} onCancel={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); onClose(); } }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <header className="d-pop__head"><div><h2 id={name}>{title}</h2>{lead ? <p>{lead}</p> : null}</div><Button small icon="close" label="Close" onClick={onClose} /></header>
    <div className="d-pop__body">{children}</div>{foot ? <footer className="d-pop__foot">{foot}</footer> : null}
  </dialog>;
}
/** Every decision that affects someone needs a reason; common ones are one tap. */
export function Decide({ title, lead, verb, reasons = [], least = 10, danger, extra, ready = true, label = "Reason", hint = "Kept in the audit log.", onClose, onSend }: { title: string; lead?: ReactNode; verb: string; reasons?: string[]; least?: number; danger?: boolean; extra?: ReactNode; ready?: boolean; label?: string; hint?: string; onClose(): void; onSend(reason: string): Promise<string | undefined | void> }) {
  const [reason, setReason] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function go() { setBusy(true); setError(""); const failed = await onSend(reason.trim()); if (failed) { setError(failed); setBusy(false); } }
  return <Sheet title={title} lead={lead} onClose={onClose} foot={<><Button onClick={onClose} disabled={busy}>Cancel</Button><Button kind={danger ? "stop" : "main"} busy={busy} disabled={!ready || reason.trim().length < least} onClick={() => void go()}>{verb}</Button></>}>
    <Trouble text={error} />{extra}
    {least > 0 ? <div className="d-field">{reasons.length ? <><span className="d-legend">{label}</span><div className="d-chips">{reasons.map((item) => <button key={item} type="button" className="d-chip" aria-pressed={reason === item} onClick={() => setReason(item)}>{item}</button>)}</div></> : null}<Field label={reasons.length ? "Or write it yourself" : label} hint={hint}><Text rows={3} value={reason} onChange={setReason} max={600} /></Field></div> : null}
  </Sheet>;
}

type Toast = { id: number; text: string; bad: boolean };
const ToastContext = createContext<(text: string, bad?: boolean) => void>(() => undefined);
export const useToast = () => useContext(ToastContext);
export function Toasts({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]), box = useRef<HTMLDivElement>(null), next = useRef(1);
  const notify = useCallback((text: string, bad = false) => {
    const id = next.current++;
    setList((old) => [...old.slice(-2), { id, text, bad }]);
    setTimeout(() => setList((old) => old.filter((item) => item.id !== id)), bad ? 9000 : 4500);
  }, []);
  // A popover sits above open sheets, so the message is always visible.
  useEffect(() => { const node = box.current; if (!node?.showPopover) return; if (node.matches(":popover-open")) node.hidePopover(); if (list.length) node.showPopover(); }, [list]);
  return <ToastContext.Provider value={notify}>{children}<div ref={box} popover="manual" className="d-toasts" role="status">{list.map((item) => <div key={item.id} className={`d-toast${item.bad ? " d-toast--bad" : ""}`}><Icon name={item.bad ? "alert" : "check"} size={19} />{item.text}<button type="button" aria-label="Dismiss" onClick={() => setList((old) => old.filter((other) => other.id !== item.id))}><Icon name="close" size={17} /></button></div>)}</div></ToastContext.Provider>;
}
type Method = "POST" | "PUT" | "PATCH" | "DELETE";
type Result = Record<string, unknown>;
/**
 * Saves one change at a time. `act` gives the failure text back to a popup that stays open;
 * `run` shows it as a message and answers whether it worked.
 */
export function useAct() {
  const [busy, setBusy] = useState(false), running = useRef(false), toast = useToast();
  const act = useCallback(async (method: Method, path: string, body: unknown, done: string | null, after?: (result: Result) => void, timeoutMs?: number): Promise<string | undefined> => {
    if (running.current) return "The last change is still saving.";
    running.current = true; setBusy(true);
    try {
      const result = await portalApi<Result>(path, { method, ...(body === undefined ? {} : { body: body instanceof FormData || body instanceof Blob ? body : JSON.stringify(body) }), ...(timeoutMs ? { timeoutMs } : {}) });
      if (done) toast(done);
      after?.(result ?? {}); return undefined;
    } catch (error) { return problem(error); } finally { running.current = false; setBusy(false); }
  }, [toast]);
  const run = useCallback(async (method: Method, path: string, body: unknown, done: string | null, after?: (result: Result) => void, timeoutMs?: number) => {
    const failed = await act(method, path, body, done, after, timeoutMs);
    if (failed) toast(failed, true);
    return !failed;
  }, [act, toast]);
  return { act, run, busy };
}

/* ---------- Pickers ---------- */
export function Schools({ value, onChange, label, hint, everyone }: { value: string[]; onChange(ids: string[]): void; label: string; hint?: string; everyone?: string }) {
  const { schools, schoolName } = useDesk(), [text, setText] = useState("");
  const found = useMemo(() => { const parts = text.toLowerCase().split(/\s+/).filter(Boolean); return parts.length ? schools.filter((school) => !value.includes(school.id) && parts.every((part) => school.name.toLowerCase().includes(part))).slice(0, 7) : []; }, [schools, text, value]);
  return <div className="d-field"><span className="d-legend">{label}</span>
    <div className="d-chips">{value.length ? value.map((id) => <span key={id} className="d-chip">{schoolName(id)}<button type="button" aria-label={`Remove ${schoolName(id)}`} onClick={() => onChange(value.filter((other) => other !== id))}><Icon name="close" size={14} /></button></span>) : everyone ? <span className="d-hint">{everyone}</span> : null}</div>
    <Search value={text} onChange={setText} placeholder="Find a school" />
    {found.length ? <div className="d-chips">{found.map((school) => <button key={school.id} type="button" className="d-chip" onClick={() => { onChange([...value, school.id]); setText(""); }}><Icon name="plus" size={14} />{school.name}</button>)}</div> : null}
    {hint ? <small>{hint}</small> : null}
  </div>;
}
export type Person = { id: string; email: string; display_name: string | null; username: string | null; university_id: string | null; profile_image_url: string | null; status: string };
export function People({ value, onChange, label, one }: { value: Person[]; onChange(people: Person[]): void; label: string; one?: boolean }) {
  const [text, setText] = useState(""), late = useSettled(text.trim());
  const read = useRead<{ users: Person[] }>(late.length > 1 ? query("/v1/admin/users", { q: late }) : null);
  const found = (late.length > 1 ? read.data?.users ?? [] : []).filter((person) => !value.some((other) => other.id === person.id)).slice(0, 6);
  return <div className="d-field"><span className="d-legend">{label}</span>
    {value.length ? <div className="d-chips">{value.map((person) => <span key={person.id} className="d-chip">{person.display_name || person.email}<button type="button" aria-label={`Remove ${person.display_name || person.email}`} onClick={() => onChange(value.filter((other) => other.id !== person.id))}><Icon name="close" size={14} /></button></span>)}</div> : null}
    {one && value.length ? null : <Search value={text} onChange={setText} placeholder="Name, username or email" />}
    {found.length ? <ul className="d-lines">{found.map((person) => <li key={person.id}><button type="button" className="d-line" onClick={() => { onChange(one ? [person] : [...value, person]); setText(""); }}><Face name={person.display_name || person.email} src={person.profile_image_url} /><span className="grow"><strong>{person.display_name || "No name yet"}</strong><span className="d-sub">{person.email}</span></span></button></li>)}</ul> : late.length > 1 && !read.busy ? <small>Nobody matches “{late}”.</small> : null}
  </div>;
}
