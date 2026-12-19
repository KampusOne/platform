"use client";
import Image from "next/image";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { PortalShell } from "@/components/portal-shell";
import { useAdminContext } from "@/components/admin-context";
import { portalApi, portalBlob } from "@/lib/api";
import { formatDate, relativeTime, titleCase } from "./format";
import { OpsIcon } from "./icons";
import { useResource } from "./use-resource";
import type { CalendarDraft, CalendarFlag, CalendarItem, CalendarOverview } from "./types";

const FLAG_LABELS: Record<CalendarFlag, string> = {
  MISSING_DATE: "No date in the source",
  MISSING_YEAR: "Year not stated",
  AMBIGUOUS_DATE: "Day/month unclear",
  INVALID_DATE: "Date does not exist",
  WEEKDAY_MISMATCH: "Weekday disagrees",
  RANGE_ORDER: "Ends before it starts",
  DUPLICATE: "Repeats a row",
  MISSING_TITLE: "No activity name",
};
const CATEGORIES = ["REGISTRATION", "LECTURES", "EXAMINATIONS", "HOLIDAY", "RESUMPTION", "CEREMONY", "DEADLINE", "OTHER"] as const;
const PROVIDER: Record<string, { label: string; tone: string }> = {
  PDF_TEXT: { label: "Read from PDF text", tone: "info" },
  FIXTURE: { label: "Fixture OCR · test data", tone: "attention" },
  MANUAL: { label: "Entered by hand", tone: "muted" },
  UNAVAILABLE: { label: "OCR not connected", tone: "unknown" },
};

function issuesFor(item: CalendarItem) {
  if (item.excluded) return [];
  const out: string[] = [];
  const iso = (v: string | null) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!item.title.trim()) out.push("Add the activity name");
  if (!iso(item.startsOn)) out.push("Add a start date");
  if (!iso(item.endsOn)) out.push("Add an end date");
  if (iso(item.startsOn) && iso(item.endsOn) && item.endsOn! < item.startsOn!) out.push("End is before start");
  if (item.flags.length && !item.reviewed) out.push("Confirm against the source");
  return out;
}

/** Server rows carry computed issues; the editable copy keeps only the stored fields. */
function stripIssues(items: CalendarItem[]): CalendarItem[] {
  return items.map((item) => { const copy = { ...item }; delete copy.issues; return copy; });
}

function draftPath() {
  if (typeof window === "undefined") return null;
  const id = new URLSearchParams(window.location.search).get("draft");
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}
function setDraftPath(id: string | null, push = true) {
  const url = id ? `${window.location.pathname}?draft=${id}` : window.location.pathname;
  if (push) window.history.pushState({ draft: id }, "", url); else window.history.replaceState({ draft: id }, "", url);
}

function SourcePreview({ draft }: { draft: CalendarDraft }) {
  const [url, setUrl] = useState<{ id: string; value?: string; error?: string }>();
  useEffect(() => {
    if (!draft.hasSource) return;
    let objectUrl = "", live = true;
    void portalBlob(`/v1/admin/calendar/drafts/${draft.id}/source`).then((blob) => { objectUrl = URL.createObjectURL(blob); if (live) setUrl({ id: draft.id, value: objectUrl }); })
      .catch((error: unknown) => { if (live) setUrl({ id: draft.id, error: error instanceof Error ? error.message : "The source could not be opened." }); });
    return () => { live = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [draft.id, draft.hasSource]);
  if (!draft.hasSource) return <div className="ops-state"><OpsIcon name="file" size={28} /><h2>No source file</h2><p>This draft was started by hand. Keep the printed calendar beside you while entering dates.</p></div>;
  const current = url?.id === draft.id ? url : undefined;
  if (!current) return <div className="ops-skeleton" aria-busy="true" aria-label="Opening the source"><div className="ops-skeleton__chart" /></div>;
  if (current.error) return <div className="ops-state ops-state--error" role="alert"><p>{current.error}</p></div>;
  return draft.source_content_type === "application/pdf"
    ? <iframe className="ops-source__frame" src={current.value} title={`Source: ${draft.source_file_name || draft.title}`} />
    : <div className="ops-source__image"><Image src={current.value!} alt={`Uploaded calendar source: ${draft.source_file_name || draft.title}`} fill unoptimized sizes="(max-width: 900px) 100vw, 50vw" /></div>;
}

function DraftEditor({ draftId, overview, onClose, onChanged }: { draftId: string; overview: CalendarOverview; onClose(): void; onChanged(): void }) {
  const { access } = useAdminContext();
  const [refresh, setRefresh] = useState(0);
  const [loaded, retry] = useResource<{ draft: CalendarDraft }>(`/v1/admin/calendar/drafts/${draftId}`, refresh);
  const [edit, setEdit] = useState<{ revision: number; title: string; session: string; items: CalendarItem[] } | null>(null);
  const [pane, setPane] = useState<"dates" | "source">("dates");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [checked, setChecked] = useState(false);
  const [note, setNote] = useState("");
  const [onlyIssues, setOnlyIssues] = useState(false);
  const draft = loaded.state === "ready" ? loaded.data.draft : null;
  useEffect(() => {
    if (draft && (!edit || edit.revision !== draft.revision)) queueMicrotask(() => setEdit({ revision: draft.revision, title: draft.title, session: draft.academic_session, items: stripIssues(draft.items) }));
  }, [draft, edit]);
  const dirty = Boolean(draft && edit && (edit.title !== draft.title || edit.session !== draft.academic_session || JSON.stringify(edit.items) !== JSON.stringify(stripIssues(draft.items))));
  const rows = edit?.items ?? [];
  const blocked = rows.filter((item) => issuesFor(item).length).length;
  const included = rows.filter((item) => !item.excluded).length;
  const university = access?.universities?.find((u) => u.id === draft?.institution_id)?.name ?? "this university";
  const editable = draft?.status === "DRAFT" && overview.canEdit;

  function patch(index: number, change: Partial<CalendarItem>) {
    setEdit((current) => current && { ...current, items: current.items.map((item, i) => (i === index ? { ...item, ...change } : item)) });
  }
  async function run(label: string, action: () => Promise<unknown>, success: string) {
    setBusy(label); setError(""); setNotice("");
    try { await action(); setNotice(success); setRefresh((n) => n + 1); onChanged(); return true; }
    catch (caught) { setError(caught instanceof Error ? caught.message : "That did not go through. Try again."); return false; }
    finally { setBusy(""); }
  }
  const save = () => edit && run("save", () => portalApi(`/v1/admin/calendar/drafts/${draftId}`, { method: "PUT", body: JSON.stringify({ revision: edit.revision, title: edit.title, academicSession: edit.session, items: edit.items }) }), "Draft saved");

  if (loaded.state === "loading" || (draft && !edit)) return <div className="ops-skeleton" aria-busy="true" aria-label="Opening the draft"><div className="ops-skeleton__hero" /><div className="ops-skeleton__chart" /></div>;
  if (loaded.state === "error") return <section className="ops-state ops-state--error" role="alert"><h2>This draft could not open</h2><p>{loaded.error}</p><div className="ops-row"><button type="button" className="ops-button ops-button--ghost" onClick={onClose}>Back to calendars</button><button type="button" className="ops-button" onClick={retry}>Try again</button></div></section>;
  if (!draft || !edit) return null;
  const provider = PROVIDER[draft.extraction_provider] ?? PROVIDER.MANUAL!;
  return (
    <div className="ops-stack">
      <div className="ops-row ops-row--between">
        <button type="button" className="ops-back" onClick={onClose}><OpsIcon name="back" size={18} />All calendars</button>
        <span className={`ops-status ops-status--${provider.tone}`}><i aria-hidden="true" />{provider.label}</span>
      </div>
      {draft.extraction_provider === "FIXTURE" && <p className="ops-banner ops-banner--warning"><OpsIcon name="alert" size={16} />These rows come from a synthetic test calendar, not from the uploaded photo. Real OCR is not connected. Do not publish fixture rows to students.</p>}
      {draft.extraction_provider !== "FIXTURE" && <p className="ops-banner ops-banner--info"><OpsIcon name="file" size={16} />{draft.extraction_note}</p>}
      <section className="ops-card ops-draft-meta">
        <label><span>Calendar title</span><input value={edit.title} maxLength={160} disabled={!editable} onChange={(event) => setEdit({ ...edit, title: event.target.value })} /></label>
        <label><span>Academic session</span><input value={edit.session} maxLength={40} placeholder="2026/2027" disabled={!editable} onChange={(event) => setEdit({ ...edit, session: event.target.value })} /></label>
        <div className="ops-draft-meta__facts"><span>{university}</span><span>Last saved {relativeTime(draft.updated_at)} by {draft.updated_by_email ?? "staff"}</span></div>
      </section>
      <div className="ops-readiness" role="status">
        <span className={`ops-status ${blocked ? "ops-status--critical" : "ops-status--clear"}`}><i aria-hidden="true" />{blocked ? `${blocked} of ${included} rows need a decision` : `${included} rows ready`}</span>
        <label className="ops-check"><input type="checkbox" checked={onlyIssues} onChange={(event) => setOnlyIssues(event.target.checked)} />Show only rows that need a decision</label>
      </div>
      <div className="ops-pane-switch" role="tablist" aria-label="Review view">
        <button type="button" role="tab" aria-selected={pane === "dates"} onClick={() => setPane("dates")}>Extracted dates</button>
        <button type="button" role="tab" aria-selected={pane === "source"} onClick={() => setPane("source")}>Source</button>
      </div>
      <div className={`ops-review ops-review--${pane}`}>
        <section className="ops-card ops-source" aria-label="Source document"><SourcePreview draft={draft} /></section>
        <section className="ops-card ops-rows" aria-label="Extracted dates">
          <ol>
            {rows.map((item, index) => {
              const issues = issuesFor(item);
              if (onlyIssues && !issues.length) return null;
              return (
                <li key={item.key} className={`ops-cal-row ${item.excluded ? "ops-cal-row--excluded" : issues.length ? "ops-cal-row--blocked" : ""}`}>
                  <div className="ops-cal-row__grid">
                    <label className="ops-cal-row__title"><span>Activity</span><input value={item.title} maxLength={160} disabled={!editable || item.excluded} onChange={(event) => patch(index, { title: event.target.value })} /></label>
                    <label><span>Starts</span><input type="date" value={item.startsOn ?? ""} disabled={!editable || item.excluded} onChange={(event) => patch(index, { startsOn: event.target.value || null, endsOn: item.endsOn && item.endsOn >= event.target.value ? item.endsOn : event.target.value || item.endsOn })} /></label>
                    <label><span>Ends</span><input type="date" value={item.endsOn ?? ""} disabled={!editable || item.excluded} onChange={(event) => patch(index, { endsOn: event.target.value || null })} /></label>
                    <label><span>Type</span><select value={item.category} disabled={!editable || item.excluded} onChange={(event) => patch(index, { category: event.target.value as CalendarItem["category"] })}>{CATEGORIES.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</select></label>
                    <label><span>Semester</span><input value={item.semester} maxLength={60} disabled={!editable || item.excluded} onChange={(event) => patch(index, { semester: event.target.value })} /></label>
                  </div>
                  {item.sourceText && <p className="ops-cal-row__source"><span>Source:</span> {item.sourceText}</p>}
                  <div className="ops-cal-row__foot">
                    {item.flags.map((flag) => <span key={flag} className="ops-chip ops-chip--warn"><OpsIcon name="alert" size={13} />{FLAG_LABELS[flag]}</span>)}
                    {issues.filter((i) => i !== "Confirm against the source").map((i) => <span key={i} className="ops-chip ops-chip--outline">{i}</span>)}
                    <span className="ops-cal-row__actions">
                      {item.flags.length > 0 && !item.excluded && <label className="ops-check"><input type="checkbox" checked={item.reviewed} disabled={!editable} onChange={(event) => patch(index, { reviewed: event.target.checked })} />Checked against source</label>}
                      <label className="ops-check"><input type="checkbox" checked={item.excluded} disabled={!editable} onChange={(event) => patch(index, { excluded: event.target.checked })} />Leave out</label>
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
          {!rows.length && <div className="ops-state"><h2>No dates yet</h2><p>Add each activity from the source. Nothing is published until an authorised publisher confirms.</p></div>}
          {editable && <button type="button" className="ops-button ops-button--ghost" onClick={() => setEdit({ ...edit, items: [...edit.items, { key: `m${Date.now().toString(36)}`, title: "", startsOn: null, endsOn: null, semester: "", category: "OTHER", flags: [], sourceText: "", excluded: false, reviewed: false }] })}>Add a date</button>}
        </section>
      </div>
      <div className="ops-sticky-actions">
        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && !error && <p className="form-notice" role="status">{notice}</p>}
        {draft.status === "DRAFT" ? (
          <div className="ops-row ops-row--end">
            {overview.canEdit && <button type="button" className="ops-button ops-button--danger" disabled={Boolean(busy)} onClick={() => { if (window.confirm("Discard this draft? The published calendar is not affected.")) void run("discard", () => portalApi(`/v1/admin/calendar/drafts/${draftId}/discard`, { method: "POST", body: JSON.stringify({ revision: edit.revision }) }), "Draft discarded").then((ok) => ok && onClose()); }}>Discard</button>}
            {overview.canEdit && <button type="button" className="ops-button ops-button--ghost" disabled={!dirty || Boolean(busy)} onClick={() => void save()}>{busy === "save" ? "Saving…" : dirty ? "Save draft" : "Saved"}</button>}
            {overview.canPublish ? <button type="button" className="ops-button" disabled={dirty || blocked > 0 || !included || Boolean(busy)} title={dirty ? "Save your changes first" : blocked ? "Resolve or leave out every flagged row" : undefined} onClick={() => { setChecked(false); setConfirming(true); }}>Review and publish</button>
              : <span className="ops-muted">An authorised publisher must confirm publication.</span>}
          </div>
        ) : <p className="ops-muted">This draft was {draft.status.toLowerCase()}. Start a new draft to change the calendar.</p>}
        {(dirty || blocked > 0) && draft.status === "DRAFT" && overview.canPublish && <p className="ops-muted">{dirty ? "Save your changes before publishing." : "Every flagged row must be checked against the source or left out before publishing."}</p>}
      </div>
      {confirming && (
        <div className="ops-dialog-layer" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setConfirming(false); }}>
          <div className="ops-dialog" role="dialog" aria-modal="true" aria-labelledby="publish-title">
            <h2 id="publish-title">Publish the official calendar?</h2>
            <p>{included} dates become the official {university} calendar. Every student at {university} sees the same dates and countdown immediately. Other universities are not affected and personal timetables are not changed.</p>
            {draft.extraction_provider === "FIXTURE" && <p className="ops-banner ops-banner--warning">This draft started from fixture OCR test data.</p>}
            <p className="ops-muted">The current version is kept and can be restored if this publication is wrong. Your name and the time are recorded.</p>
            <label className="ops-field"><span>Note for the history (optional)</span><input value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Senate-approved calendar, 12 Dec" /></label>
            <label className="ops-check"><input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />I checked every included date against the source.</label>
            <div className="ops-row ops-row--end">
              <button type="button" className="ops-button ops-button--ghost" onClick={() => setConfirming(false)}>Cancel</button>
              <button type="button" className="ops-button" disabled={!checked || busy === "publish"} onClick={() => void run("publish", () => portalApi(`/v1/admin/calendar/drafts/${draftId}/publish`, { method: "POST", body: JSON.stringify({ revision: edit.revision, confirm: true, note }) }), "Published. Students now see this calendar.").then((ok) => ok && setConfirming(false))}>{busy === "publish" ? "Publishing…" : "Publish now"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function NewDraft({ onCreated, overview, university, choose }: {
  onCreated(id: string): void; overview: CalendarOverview; university: string; choose(id:string):void;
}) {
  const { access, scope } = useAdminContext();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!file) form.delete("file");
    setBusy(true); setError("");
    try {
      const result = await portalApi<{ draft: { id: string } }>("/v1/admin/calendar/drafts", { method: "POST", body: form });
      onCreated(result.draft.id);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The draft could not be created."); }
    finally { setBusy(false); }
  }
  if (!overview.canEdit) return null;
  return (
    <form id="calendar-upload" className="ops-card ops-upload" onSubmit={submit}>
      <header className="ops-card__head"><div><p className="ops-eyebrow">New draft</p><h2>Upload the official calendar</h2></div></header>
      <label className={`ops-dropzone ${file ? "ops-dropzone--ready" : ""}`}>
        <OpsIcon name="upload" size={26} />
        <strong>{file ? file.name : "Choose the calendar PDF or a clear photo"}</strong>
        <small>{file ? `${(file.size / 1024 / 1024).toFixed(1)} MB` : "PDF, JPEG, PNG or WebP up to 8 MB. Kept privately for review."}</small>
        <input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
      </label>
      <div className="ops-upload__fields">
        {scope ? <input type="hidden" name="universityId" value={scope} /> : (
          <label className="ops-field"><span>University</span><select name="universityId" required value={university} onChange={event=>choose(event.target.value)}>{<option value="" disabled>Choose a university</option>}{access?.universities?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
        )}
        <label className="ops-field"><span>Title</span><input name="title" required minLength={3} maxLength={160} placeholder="2026/2027 Academic Calendar" /></label>
        <label className="ops-field"><span>Session</span><input name="academicSession" maxLength={40} placeholder="2026/2027" /></label>
      </div>
      <p className="ops-muted">PDF text is read automatically. {overview.ocr.provider === "fixture" ? "Photos use clearly labelled fixture OCR in this test environment." : "Photo OCR is not connected yet: photos are kept for side-by-side manual entry."} Nothing reaches students until someone with publish access confirms.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="ops-row ops-row--end"><button className="ops-button" disabled={busy}>{busy ? "Reading…" : file ? "Create draft from file" : "Start a draft by hand"}</button></div>
    </form>
  );
}

function CalendarSchools({overview, choose}: {overview:CalendarOverview; choose(id:string):void}) {
  const [query,filter] = useState("");
  const [missing,showMissing] = useState(false);
  const [limit, setLimit] = useState(8);
  const rows = overview.schools ?? [];
  if (!rows.length) return null;
  const live = rows.filter(row => row.total>0).length;
  const matches = rows.filter(row => (!missing || !row.total) &&
    row.university.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="ops-card">
    <header className="ops-card__head">
      <div><p className="ops-eyebrow">Campus coverage</p><h2>{live} of {rows.length} universities live</h2></div>
      <button type="button" aria-pressed={missing} className="ops-button ops-button--ghost ops-button--small"
        onClick={()=>{showMissing(!missing);setLimit(8);}}>{missing ? "Show all" : `Missing calendars · ${rows.length-live}`}</button>
    </header>
    {rows.length>5 && <label className="ops-field">
      <span>Find a university</span><input type="search" placeholder="University name" value={query} onChange={event=>{filter(event.target.value);setLimit(8);}}/>
    </label>}
    <ul className="ops-draft-list" style={{maxHeight:350,overflowY:"auto"}}>
      {matches.slice(0,limit).map(row=><li key={row.institution_id}>
        <button type="button" disabled={!overview.canEdit} onClick={()=>{choose(row.institution_id);document.getElementById("calendar-upload")?.scrollIntoView({block:"center"});}}>
          <span><strong>{row.university}</strong><small>
            {row.total && row.session_year ? `${row.session_year}/${row.session_year+1} · ${row.total} dates · ${row.first_day} to ${row.last_day}` :
              row.has_draft ? "Waiting for review" : "No published dates"}
            {row.total>0 && row.has_draft ? " · Draft in progress" : ""}
          </small></span>
          <span className={`ops-status ${row.total ? "ops-status--clear" : "ops-status--muted"}`}>
            <i aria-hidden="true"/>{row.total ? "Live" : row.has_draft ? "Draft" : "Missing"}
          </span>
          {overview.canEdit && <span>{row.total ? "Update" : "Upload"}</span>}
        </button>
      </li>)}
    </ul>
    {!matches.length && <p className="ops-empty-inline">{missing && !query.trim() ? "Every university has a live calendar." : "No matching universities."}</p>}
    {matches.length>limit && <button type="button" className="ops-button ops-button--ghost ops-button--small" onClick={()=>setLimit(limit+10)}>Show more universities</button>}
  </section>;
}

export function OpsCalendar() {
  const { scopedPath, can } = useAdminContext();
  const [university, choose] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [overview, retry] = useResource<CalendarOverview>(can("calendar.view") ? scopedPath("/v1/admin/calendar") : null, refresh);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [restoreError, setRestoreError] = useState("");
  useEffect(() => {
    queueMicrotask(() => setDraftId(draftPath()));
    const onPop = () => setDraftId(draftPath());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const byUniversity = useMemo(() => {
    const groups = new Map<string, CalendarOverview["versions"]>();
    if (overview.state === "ready") for (const v of overview.data.versions) groups.set(v.university, [...(groups.get(v.university) ?? []), v]);
    return [...groups.entries()];
  }, [overview]);
  const open = (id: string | null) => { setDraftId(id); setDraftPath(id); };
  return (
    <PortalShell active="admin" eyebrow="Academic" title="Official calendar" description="The university's calendar, published once for every student at that university. Drafts stay private until an authorised publisher confirms.">
      {overview.state === "loading" ? <div className="ops-skeleton" aria-busy="true" aria-label="Loading calendars"><div className="ops-skeleton__hero" /><div className="ops-skeleton__chart" /></div>
        : overview.state === "error" ? <section className="ops-state ops-state--error" role="alert"><h2>{overview.status === 503 ? "The calendar is not connected yet" : "Calendars could not load"}</h2><p>{overview.error}</p><button type="button" className="ops-button" onClick={retry}>Try again</button></section>
        : draftId ? <DraftEditor key={draftId} draftId={draftId} overview={overview.data} onClose={() => { if (window.history.state?.draft) window.history.back(); else open(null); }} onChanged={() => setRefresh((n) => n + 1)} />
        : (
          <div className="ops-stack">
            <CalendarSchools overview={overview.data} choose={choose}/>
            <div className="ops-grid ops-grid--wide-right">
              <NewDraft university={university} choose={choose} overview={overview.data} onCreated={(id) => { setRefresh((n) => n + 1); open(id); }} />
              <section className="ops-card">
                <header className="ops-card__head"><div><p className="ops-eyebrow">Drafts</p><h2>Waiting for review</h2></div></header>
                {overview.data.drafts.length ? (
                  <ul className="ops-draft-list">
                    {overview.data.drafts.map((d) => (
                      <li key={d.id}>
                        <button type="button" onClick={() => open(d.id)}>
                          <span><strong>{d.title}</strong><small>{d.university} · {PROVIDER[d.extraction_provider]?.label ?? d.extraction_provider} · {relativeTime(d.updated_at)}</small></span>
                          {d.status === "DRAFT" ? <span className={`ops-status ${d.readiness.blocked ? "ops-status--critical" : "ops-status--clear"}`}><i aria-hidden="true" />{d.readiness.blocked ? `${d.readiness.blocked} need a decision` : "Ready to publish"}</span> : <span className="ops-status ops-status--muted"><i aria-hidden="true" />Published</span>}
                          <OpsIcon name="chevron" size={16} />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <div className="ops-state"><OpsIcon name="calendar" size={28} /><h2>No drafts</h2><p>Upload the calendar to start. Extracted dates always open as an editable draft.</p></div>}
              </section>
            </div>
            <section className="ops-card">
              <header className="ops-card__head"><div><p className="ops-eyebrow">Published</p><h2>Version history</h2></div></header>
              {byUniversity.length ? byUniversity.map(([university, versions]) => (
                <div key={university} className="ops-versions">
                  <h3>{university}</h3>
                  <ol>
                    {versions.map((v) => (
                      <li key={v.id} className={v.superseded_at ? "" : "ops-versions__current"}>
                        <span className="ops-versions__badge">v{v.version_number}</span>
                        <span className="ops-versions__text"><strong>{v.title}{v.academic_session ? ` · ${v.academic_session}` : ""}</strong><small>{v.rows} dates · published {formatDate(v.published_at, true)} by {v.published_by_email ?? "staff"}{v.restored_from_version_id ? " · restored" : ""}{v.publish_note ? ` · “${v.publish_note}”` : ""}</small></span>
                        {v.superseded_at ? (overview.data.canPublish && <button type="button" className="ops-button ops-button--ghost ops-button--small" onClick={() => { setRestoring(v.id); setReason(""); setRestoreError(""); }}>Restore</button>) : <span className="ops-status ops-status--clear"><i aria-hidden="true" />Live</span>}
                      </li>
                    ))}
                  </ol>
                </div>
              )) : <p className="ops-empty-inline">New publications will appear here. Existing campus dates are listed under coverage.</p>}
            </section>
          </div>
        )}
      {restoring && overview.state === "ready" && (
        <div className="ops-dialog-layer" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setRestoring(null); }}>
          <form className="ops-dialog" role="dialog" aria-modal="true" aria-labelledby="restore-title" onSubmit={(event) => { event.preventDefault(); setRestoreError(""); void portalApi(`/v1/admin/calendar/versions/${restoring}/restore`, { method: "POST", body: JSON.stringify({ reason, confirm: true }) }).then(() => { setRestoring(null); setRefresh((n) => n + 1); }).catch((caught: unknown) => setRestoreError(caught instanceof Error ? caught.message : "Restore failed.")); }}>
            <h2 id="restore-title">Restore this version?</h2>
            <p>It is republished as a new version. The version it replaces stays in the history.</p>
            <label className="ops-field"><span>Why are you restoring it?</span><input required minLength={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
            {restoreError && <p className="form-error" role="alert">{restoreError}</p>}
            <div className="ops-row ops-row--end"><button type="button" className="ops-button ops-button--ghost" onClick={() => setRestoring(null)}>Cancel</button><button className="ops-button" disabled={reason.trim().length < 3}>Restore version</button></div>
          </form>
        </div>
      )}
    </PortalShell>
  );
}
