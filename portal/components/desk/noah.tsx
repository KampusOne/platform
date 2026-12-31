"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { portalApi } from "@/lib/api";
import { Ranking, Split, Trend, type ChartUnit } from "./charts";
import { useDesk } from "./context";
import { when } from "./format";
import { shrink, upload, type Uploaded } from "./files";
import { Icon } from "./icons";
import { problem, useRead } from "./read";
import { RichText } from "./rich-text";
import { Button, Go, Status, useAct, useToast } from "./ui";

export type NoahChart = { title: string; type: "bar" | "line" | "pie"; unit?: ChartUnit; points: { label: string; value: number }[] };
export type Action = { id: string; kind: string; title: string; preview: { lines: { label: string; value: string }[]; body?: string; warning?: string; campaign?: string }; status: string; result: string | null; createdAt?: string; person?: string | null; decidedBy?: string | null };
type Extra = { charts?: NoahChart[]; /** What Noah drew. */ pictures?: { url: string; words: string }[]; actions?: Action[]; sources?: { title: string; url: string }[]; /** Pages of the dashboard that belong to the answer. */ links?: { title: string; path: string }[] };
type Message = { id: string; role: "user" | "assistant"; text: string; data: Extra };
type Saved = { working: { step: string } | null; messages: { id: string; role: Message["role"]; content: string; data: Extra | null }[] | null; actions: Action[] | null };
type Noah = { mine: boolean; open: boolean; step: string; setOpen(open: boolean): void; ask(text: string): void; messages: Message[]; busy: boolean; error: string; thread: string | null; start(): void; load(id: string): Promise<void>; settle(action: Action): void; listen(): Promise<void>; /** Words waiting in the writing field, such as the start of a change. */ hint: string; setHint(words: string): void };
const NoahContext = createContext<Noah | null>(null);
export function useNoah() { const noah = useContext(NoahContext); if (!noah) throw new Error("useNoah needs the dashboard around it"); return noah; }

/** One conversation follows the person from page to page. */
export function NoahProvider({ children }: { children: ReactNode }) {
  // Noah works for the owner alone. The API checks this again.
  const { owner: mine } = useDesk();
  const [open, setOpen] = useState(false), [messages, setMessages] = useState<Message[]>([]), [thread, setThread] = useState<string | null>(null), [busy, setBusy] = useState(false), [step, setStep] = useState(""), [error, setError] = useState(""), [hint, setHint] = useState("");
  const running = useRef(false), current = useRef<string | null>(null), next = useRef(1), last = useRef("");
  /** Messages on their way, in the order they were written, and the one watch over his work. */
  const sending = useRef<Promise<void>>(Promise.resolve()), waiting = useRef(0), watching = useRef<Promise<void> | null>(null);
  const show = useCallback((saved: Saved) => {
    last.current = saved.messages?.at(-1)?.id ?? last.current;
    const latest = new Map((saved.actions ?? []).map((action) => [action.id, action]));
    setMessages((saved.messages ?? []).map((message) => ({ id: message.id, role: message.role, text: message.content, data: { ...message.data, actions: message.data?.actions?.flatMap((action) => { const now = latest.get(action.id) ?? action; return now.preview ? [now] : []; }) } })));
  }, []);
  /** Noah works on the server. The page asks how far he is, so closing it or losing the network never loses the answer. */
  const watch = useCallback(async (id: string) => {
    for (let lost = 0, from = Date.now(); Date.now() - from < 12 * 60_000;) {
      await new Promise((done) => setTimeout(done, lost ? 3000 : 900));
      try {
        const saved = await portalApi<Saved>(`/v1/admin/noah/threads/${id}?wait=1`, { timeoutMs: 15_000, cache: "no-store" });
        lost = 0;
        if (current.current !== id) return;
        if (saved.working) { setStep(saved.working.step); continue; }
        show(saved); return;
      } catch (caught) { if (++lost > 20) throw caught; }
    }
  }, [show]);
  const follow = useCallback(async (id: string) => {
    while (watching.current) await watching.current.catch(() => undefined);
    const mine = watch(id).finally(() => { watching.current = null; });
    watching.current = mine;
    await mine;
  }, [watch]);
  /** He may write again while Noah is busy. The messages go out one after the other and are answered in that order. */
  const ask = useCallback((text: string) => {
    const words = text.trim();
    setOpen(true);
    if (!words) return;
    if (!running.current) setStep("");
    running.current = true; waiting.current++; setBusy(true); setError("");
    setMessages((old) => [...old, { id: `q${next.current++}`, role: "user", text: words, data: {} }]);
    const sent = sending.current.then(() => portalApi<{ threadId: string; working?: boolean; answer?: Extra & { text: string } }>("/v1/admin/noah/chat", { method: "POST", body: JSON.stringify({ threadId: current.current, message: words }), timeoutMs: 110_000 })).then((reply) => { current.current = reply.threadId; setThread(reply.threadId); return reply; });
    sending.current = sent.then(() => undefined, () => undefined);
    sent.then(async ({ threadId, answer }) => {
      if (answer) setMessages((old) => [...old, { id: `a${next.current++}`, role: "assistant", text: answer.text, data: answer }]);
      else await follow(threadId);
    }).catch((caught: unknown) => setError(problem(caught))).finally(() => { if (--waiting.current) return; running.current = false; setBusy(false); setStep(""); });
  }, [follow]);
  const start = useCallback(() => { if (running.current) return; current.current = null; setThread(null); setMessages([]); setError(""); }, []);
  const load = useCallback(async (id: string) => {
    if (running.current) return;
    const saved = await portalApi<Saved>(`/v1/admin/noah/threads/${id}`, { cache: "no-store" });
    current.current = id; setThread(id); setError(""); show(saved);
    // The chat was left while he was still busy: pick it up again.
    if (saved.working) { running.current = true; setBusy(true); setStep(saved.working.step); await follow(id).catch((caught: unknown) => setError(problem(caught))).finally(() => { running.current = false; setBusy(false); setStep(""); }); }
  }, [show, follow]);
  /** Noah may speak first: an email has reached everyone, a reminder is due. Nothing is read again unless he did. */
  const listen = useCallback(async () => {
    const id = current.current;
    if (!id || running.current || document.visibilityState !== "visible") return;
    const saved = await portalApi<Saved>(`/v1/admin/noah/threads/${id}?wait=1${/^\d+$/.test(last.current) ? `&since=${last.current}` : ""}`, { timeoutMs: 15_000, cache: "no-store" }).catch(() => null);
    if (saved?.messages && current.current === id && !running.current) show(saved);
  }, [show]);
  const settle = useCallback((action: Action) => setMessages((old) => old.map((message) => message.data.actions?.some((item) => item.id === action.id) ? { ...message, data: { ...message.data, actions: message.data.actions.map((item) => item.id === action.id ? action : item) } } : message)), []);
  const value = useMemo(() => ({ mine, open: open && mine, setOpen, ask, messages, busy, step, error, thread, start, load, settle, listen, hint, setHint }), [mine, open, ask, messages, busy, step, error, thread, start, load, settle, listen, hint]);
  return <NoahContext.Provider value={value}>{children}</NoahContext.Provider>;
}

export function NoahDrawing({ chart }: { chart: NoahChart }) {
  if (chart.type === "line") return <Trend title={chart.title} unit={chart.unit} height={170} series={[{ name: chart.title }]} points={chart.points.map((point) => ({ label: point.label, values: [point.value] }))} />;
  return chart.type === "pie" ? <Split title={chart.title} unit={chart.unit} items={chart.points} /> : <Ranking title={chart.title} unit={chart.unit} items={chart.points} />;
}
/** Anything Noah wants to send, publish or change waits here until a person says so. */
export function ActionPaper({ action, onDone }: { action: Action; onDone(action: Action): void }) {
  const { act, busy } = useAct(), { setHint } = useNoah(), [error, setError] = useState(""), [body, setBody] = useState(false), [seen, setSeen] = useState(false), waiting = action.status === "PENDING", email = action.kind === "email" ? action.preview.campaign : undefined;
  const banner=action.kind==="notice"?action.preview.lines.find(item=>item.label==="Banner")?.value:null;
  async function decide(what: "confirm" | "cancel") {
    setError("");
    const failed = await act("POST", `/v1/admin/noah/actions/${action.id}/${what}`, {}, null, (result) => onDone(result.action as Action), 90_000);
    if (failed) setError(failed);
  }
  return <section className={`d-paper${waiting ? " d-act" : ""}`} aria-label={action.title}><div className="d-row d-row--apart"><h3 style={{ margin: 0 }}>{action.title}</h3>{waiting ? null : <Status value={action.status} />}</div>
    {/* eslint-disable-next-line @next/next/no-img-element -- public image uploaded for this notice */}
    {banner && /^[a-f0-9-]{36}$/i.test(banner) && <img alt="Notice banner" src={"/api/v1/media/"+banner} style={{maxWidth:"100%",maxHeight:175,borderRadius:14}}/>}
    <dl className="d-facts">{action.preview.lines.filter(item=>item.label!=="Banner").map((line) => [<dt key={`${line.label}-t`}>{line.label}</dt>, <dd key={`${line.label}-d`}>{line.value}</dd>])}</dl>
    {action.preview.body ? <><p className="d-quote" style={body ? undefined : { display: "-webkit-box", WebkitLineClamp: 6, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{action.preview.body}</p>{action.preview.body.length > 260 ? <button type="button" className="d-link" onClick={() => setBody(!body)}>{body ? "Show less" : "Show all of it"}</button> : null}</> : null}
    {email ? <div className="d-row" style={{ marginTop: 10 }}><Button small icon="mail" onClick={() => setSeen(!seen)}>{seen ? "Hide the email" : "See how it looks"}</Button></div> : null}{email && seen ? <EmailLook id={email} /> : null}
    {action.preview.warning ? <p className="d-hint" style={{ marginTop: 8 }}>{action.preview.warning}</p> : null}{action.result ? <p style={{ marginTop: 8 }}>{action.result}</p> : null}{error ? <p role="alert" style={{ marginTop: 8, color: "var(--bad)" }}>{error}</p> : null}
    {waiting ? <div className="d-row" style={{ marginTop: 12 }}><Button kind="main" busy={busy} onClick={() => void decide("confirm")}>{email ? "Send it" : "Yes, do it"}</Button><Button disabled={busy} onClick={() => setHint("Change it: ")}>Change something</Button><Button disabled={busy} kind="plain" onClick={() => void decide("cancel")}>No</Button></div> : null}</section>;
}

/** The finished email in a frame of its own, exactly as it will arrive. */
function EmailLook({ id }: { id: string }) {
  const { at } = useDesk(), read = useRead<{ html: string }>(at(`/v1/admin/broadcasts/${id}/look`));
  return read.data ? <div className="d-mail__frame is-wide" style={{ position: "static", height: 460, marginTop: 10 }}><iframe title="How the email looks" sandbox="" srcDoc={read.data.html} /></div> : <p className="d-hint" style={{ marginTop: 10 }}>{read.error || "Opening the email"}</p>;
}

const tips = ["What needs my attention today?", "How is my last email doing?", "How much did we make this month?", "Who is waiting for an answer from support?", "Find campus news from today and prepare a post", "Every Monday at 8, send me the week in numbers", "What is trending on campus?"];

/* Speaking instead of typing uses the browser's own ear, where it has one. */
type Heard = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type Ear = { lang: string; continuous: boolean; interimResults: boolean; onresult: ((event: Heard) => void) | null; onend: (() => void) | null; onerror: ((event: { error: string }) => void) | null; start(): void; stop(): void };
const earOf = () => { const all = window as unknown as Record<string, (new () => Ear) | undefined>; return all.SpeechRecognition ?? all.webkitSpeechRecognition; };
function Composer({ big }: { big?: boolean }) {
  const [banner,attach]=useState<Uploaded|null>(null), [uploading,wait]=useState(false), choose=useRef<HTMLInputElement>(null);
  const { ask, hint, setHint } = useNoah(), toast = useToast(), [text, setText] = useState(""), [hears] = useState(() => typeof window !== "undefined" && Boolean(earOf())), [listening, setListening] = useState(false), ear = useRef<Ear | null>(null), field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (big && window.matchMedia("(min-width: 1021px)").matches) field.current?.focus(); return () => ear.current?.stop(); }, [big]);
  // "Change something" on a card puts the first words here and the cursor behind them.
  if (hint && text !== hint) { setText(hint); setHint(""); }
  useEffect(() => { if (/^Change it: $/.test(text)) { const node = field.current; node?.focus(); node?.setSelectionRange(text.length, text.length); } }, [text]);
  async function select(file: File){
    if(uploading)return;
    wait(true);
    try{attach(await upload(await shrink(file,1440),"post"));}
    catch(error){toast(problem(error),true);}
    finally{wait(false);}
  }
  const send = () => {
    if (!text.trim()||uploading)return;
    const message=text+(banner?"\n\nNotice banner /v1/media/"+banner.id:"");
    if(message.length>4000){toast("Shorten the request before adding a banner.",true);return;}
    ear.current?.stop();ask(message);setText("");attach(null);
  };
  const listen = () => {
    if (listening) { ear.current?.stop(); return; }
    const Made = earOf();
    if (!Made) return;
    const before = text.trim() ? `${text.trim()} ` : "", now = new Made();
    // Chrome on Android repeats itself when it listens on and on, so there it stops at a pause.
    now.lang = "en-NG"; now.interimResults = true; now.continuous = !/android/i.test(navigator.userAgent);
    now.onresult = (event) => setText(before + Array.from(event.results, (part) => part[0]?.transcript.trim() ?? "").filter(Boolean).join(" "));
    now.onerror = (event) => { if (event.error === "not-allowed" || event.error === "service-not-allowed") toast("The browser did not allow the microphone. You can allow it in the address bar.", true); };
    now.onend = () => { setListening(false); ear.current = null; field.current?.focus(); };
    ear.current = now;
    try { now.start(); setListening(true); } catch { setListening(false); }
  };
  return <form className={`d-write${listening ? " is-listening" : ""}`} onSubmit={(event) => { event.preventDefault(); send(); }}>
    <textarea ref={field} rows={1} value={text} placeholder={listening ? "Listening" : "Ask Noah, or paste a link and tell him what to do"} aria-label="Ask Noah" maxLength={4000} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !/android|iphone|ipad/i.test(navigator.userAgent)) { event.preventDefault(); send(); } }} />
    <input hidden type="file" ref={choose} accept="image/jpeg,image/png,image/webp" onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void select(file);}}/>
    <div>
     {banner?<div style={{display:"flex",alignItems:"center",marginRight:"auto",gap:6}}>
       {/* eslint-disable-next-line @next/next/no-img-element -- preview an uploaded notice */}
       <img src={banner.url} alt="Notice banner" style={{width:60,height:40,objectFit:"cover",borderRadius:9}}/>
       <button type="button" aria-label="Remove notice banner" onClick={()=>attach(null)}><Icon name="close" size={18}/></button>
     </div>:<button type="button" style={{marginRight:"auto"}} disabled={uploading} title="Upload a public notice banner" aria-label="Upload a public notice banner" onClick={()=>choose.current?.click()}><Icon name={uploading?"clock":"image"} size={20}/></button>}
     {hears ? <button type="button" className="d-write__mic" aria-pressed={listening} aria-label={listening ? "Stop listening" : "Speak instead of typing"} title={listening ? "Stop" : "Speak"} onClick={listen}><Icon name={listening ? "stop" : "mic"} size={20} /></button> : null}<button type="submit" className="d-write__go" aria-label="Send" disabled={!text.trim()||uploading}><Icon name="up" size={20} /></button></div></form>;
}
function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="d-chat__copy" onClick={() => void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1600); })}><Icon name={done ? "check" : "copy"} size={16} />{done ? "Copied" : "Copy"}</button>;
}
const hello = () => { const hour = (new Date().getUTCHours() + 1) % 24; return hour < 5 ? "Still awake" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"; };

/** The conversation itself. It fills its own page, or stands beside any other page. */
export function NoahPanel({ onClose, page, name, before }: { onClose?(): void; page?: boolean; name?: string | null; before?: ReactNode }) {
  const { messages, ask, busy, step, error, start, settle, listen } = useNoah(), router = useRouter(), log = useRef<HTMLDivElement>(null), count = messages.length, empty = !count && !busy;
  useEffect(() => { const node = log.current; node?.scrollTo({ top: node.scrollHeight }); }, [count, busy, error]);
  useEffect(() => { const timer = setInterval(() => void listen(), 20_000); return () => clearInterval(timer); }, [listen]);
  return <section className={`d-chat__now${page ? "" : " d-chat__now--side"}${empty ? " is-empty" : ""}`} aria-label="Noah">
    <header className="d-chat__head">{before}<h2>Noah</h2><Link href="/admin/controls/noah" prefetch={false} aria-label="Noah connections" title="Connect Noah to Slack" onClick={onClose}><Icon name="plug" size={19}/></Link>{page ? null : <button type="button" aria-label="New chat" title="New chat" disabled={busy || !count} onClick={start}><Icon name="edit" size={19} /></button>}
      {page ? null : <><Link href="/admin/noah" aria-label="Open Noah on his own page" title="Open on his own page" prefetch={false} onClick={onClose}><Icon name="expand" size={19} /></Link><button type="button" aria-label="Close Noah" onClick={onClose}><Icon name="close" /></button></>}</header>
    <div className="d-chat__log" ref={log} aria-live="polite"><div>
      {empty ? <div className="d-chat__hello"><h1>{hello()}{name ? `, ${name}` : ""}</h1><p>Paste a link and say “take this down”, ask for a number, or give me a job for later. Nothing goes out to people until you say yes.</p></div> : null}
      {messages.map((message) => message.role === "user" ? <p key={message.id} className="d-chat__me">{message.text}</p> : <div key={message.id} className="d-chat__it">
        <RichText text={message.text} />{message.data.charts?.map((chart) => <div key={chart.title} className="d-paper"><NoahDrawing chart={chart} /></div>)}
        {message.data.pictures?.map((picture) => <a key={picture.url} className="d-chat__pic" href={picture.url} target="_blank" rel="noreferrer" title="Open the picture">
          {/* eslint-disable-next-line @next/next/no-img-element -- a drawing that comes from the API */}
          <img src={picture.url} alt={picture.words} width={1024} height={1024} loading="lazy" decoding="async" /></a>)}
        {message.data.actions?.map((action) => <ActionPaper key={action.id} action={action} onDone={(next) => { settle(next); router.refresh(); }} />)}
        {message.data.links?.length ? <div className="d-row">{message.data.links.map((link) => <Go key={link.path} href={link.path} small>{link.title}</Go>)}</div> : null}
        <div className="d-chat__foot"><Copy text={message.text} />{message.data.sources?.length ? <span>From {message.data.sources.map((source, index) => <span key={source.url}>{index ? ", " : ""}<a href={source.url} target="_blank" rel="noreferrer">{source.title}</a></span>)}</span> : null}</div></div>)}
      {busy ? <div className="d-chat__wait" role="status"><i /><i /><i /><span>{step || "Thinking"}</span></div> : null}
      {error ? <div className="d-chat__it" role="alert"><p className="is-bad">{error}</p></div> : null}
    </div></div>
    <div className="d-chat__foot-in"><Composer big={page} />{empty ? <div className="d-chat__tips">{tips.map((tip) => <button key={tip} type="button" onClick={() => ask(tip)}>{tip}</button>)}</div> : null}</div>
  </section>;
}
export const alertTime = when;
