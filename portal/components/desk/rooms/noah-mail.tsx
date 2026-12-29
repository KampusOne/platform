"use client";
import { useState } from "react";
import { ago, plural, when } from "../format";
import { useRead } from "../read";
import { Block, Button, Decide, Field, Note, Sheet, Show, Tag, Text, useAct, useToast } from "../ui";

type Mail = { address: string | null; connected: boolean; hasKey: boolean; webhook: string; state: { at?: string; problem?: string | null; received?: number } };
/** People may answer our emails. These steps bring their answers here. */
export function MailSetup() {
  const read = useRead<Mail>("/v1/admin/noah/mail"), { run, busy } = useAct(), toast = useToast(), [keys, setKeys] = useState(false), [leave, setLeave] = useState(false);
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => toast("Copied"), () => toast("Copying is blocked here. Select the address instead.", true));
  return <Block title="Answers by email" note="When somebody replies to an email from Campus One, for example to appeal, it opens a support request and Noah tells you." side={read.data ? read.data.connected ? <Tag tone={read.data.state.problem ? "warn" : "good"}>{read.data.state.problem ? "Needs a look" : "Connected"}</Tag> : <Tag tone="warn">Not connected</Tag> : null}>
    <Show read={read} rows={4}>{(data) => <>
      {data.state.problem ? <div style={{ marginBottom: 14 }}><Note tone="bad"><strong>The last email did not get through.</strong> {data.state.problem}{data.state.at ? ` ${when(data.state.at)}.` : ""}</Note></div> : null}
      <ol className="d-steps">
        <li className={data.connected ? "is-done" : ""}><h3>Find your receiving address</h3><p>In Resend, open “Emails”, then “Receiving”. Resend shows an address that ends with .resend.app. Any name in front of the @ works, for example support@.</p><div className="d-row" style={{ marginTop: 10 }}><a className="d-btn" href="https://resend.com/emails/receiving" target="_blank" rel="noreferrer">Open Resend</a></div></li>
        <li className={data.connected ? "is-done" : ""}><h3>Tell Resend where to send them</h3><p>In Resend, open “Webhooks” and add one with this address. Choose only the event “email.received”.</p><div className="d-row" style={{ marginTop: 10 }}><span className="d-copy">{data.webhook}</span><Button small onClick={() => copy(data.webhook)}>Copy</Button></div></li>
        <li className={data.connected ? "is-done" : ""}><h3>Paste the address and the secret here</h3><p>{data.connected ? <>Replies go to <strong>{data.address}</strong>.{data.state.received ? ` ${plural(data.state.received, "email")} so far. Last one: ${when(data.state.at)}.` : " Nothing has arrived yet. Reply to any email from Campus One to try it."}</> : "Resend shows the signing secret after you add the webhook. It is encrypted before it is saved."}</p><div className="d-row" style={{ marginTop: 10 }}><Button kind={data.connected ? undefined : "main"} onClick={() => setKeys(true)}>{data.connected ? "Change" : "Paste them"}</Button>{data.connected ? <Button kind="danger" small onClick={() => setLeave(true)}>Disconnect</Button> : null}</div></li>
      </ol>
      {keys ? <MailKeys now={data} onClose={() => setKeys(false)} onDone={() => { setKeys(false); read.reload(); }} /> : null}
      {leave ? <Decide danger title="Stop taking emails" lead="Replies go to the old support mailbox again. The saved secret is deleted here. Remove the webhook in Resend too." verb="Disconnect" least={0} onClose={() => setLeave(false)} onSend={() => run("PUT", "/v1/admin/noah/mail", null, "Disconnected", () => { setLeave(false); read.reload(); }).then(() => undefined)} /> : null}
    </>}</Show>{busy ? <span className="d-hint" role="status">Saving</span> : null}</Block>;
}
function MailKeys({ now, onClose, onDone }: { now: Mail; onClose(): void; onDone(): void }) {
  const { act, busy } = useAct(), [address, setAddress] = useState(now.address ?? ""), [secret, setSecret] = useState(""), [key, setKey] = useState(""), [error, setError] = useState("");
  const goodAddress = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address.trim()), goodSecret = secret.trim() ? /^whsec_[A-Za-z0-9+/=]{20,}$/.test(secret.trim()) : now.connected, goodKey = !key.trim() || /^re_[A-Za-z0-9_]{10,}$/.test(key.trim());
  const save = () => { setError(""); void act("PUT", "/v1/admin/noah/mail", { address: address.trim(), secret: secret.trim() || null, key: key.trim() || null }, "Saved", onDone).then((failed) => { if (failed) setError(failed); }); };
  return <Sheet title="Email address and secret" lead="Both come from Resend." onClose={onClose} foot={<Button kind="main" busy={busy} disabled={!goodAddress || !goodSecret || !goodKey} onClick={save}>Save</Button>}>
    {error ? <Note tone="bad">{error}</Note> : null}
    <Field label="Receiving address" hint="For example support@cool-hedgehog.resend.app" error={address && !goodAddress ? "This is not an email address." : undefined}><Text type="email" mode="email" value={address} onChange={setAddress} /></Field>
    <Field label="Signing secret" hint={now.connected ? "Leave it empty to keep the saved one. It starts with whsec_." : "It starts with whsec_."} error={secret.trim() && !goodSecret ? "A signing secret starts with whsec_." : undefined}><Text type="password" value={secret} onChange={setSecret} /></Field>
    <Field label="Key with full access (only when asked)" hint={now.hasKey ? "One is saved. Leave this empty to keep it." : "Leave it empty first. If this page says that the key may only send, make a key with full access in Resend and paste it here."} error={!goodKey ? "A Resend key starts with re_." : undefined}><Text type="password" value={key} onChange={setKey} /></Field>
  </Sheet>;
}

type Stray = { id: string; sender: string; sender_name: string | null; subject: string; body: string; trusted: boolean; state: string; received_at: string };
/** Mail from people without an account. It has no request to join, so it is answered here. */
export function StrayMails({ first }: { first: string | null }) {
  const read = useRead<{ mails: Stray[] }>("/v1/admin/noah/mails", { every: 60_000 }), [open, setOpen] = useState<string | null>(first), mails = read.data?.mails ?? [], waiting = mails.filter((mail) => mail.state === "NEW").length, shown = mails.find((mail) => mail.id === open);
  if (!mails.length) return null;
  return <Block title="Emails from people without an account" note={waiting ? plural(waiting, "email waits", "emails wait") : "All answered."}>
    <ul className="d-lines">{mails.map((mail) => <li key={mail.id}><button type="button" className="d-line" onClick={() => setOpen(mail.id)}><span className="grow"><strong>{mail.subject || "No subject"}</strong><span className="d-sub">{mail.sender_name ? `${mail.sender_name}, ` : ""}{mail.sender}, {ago(mail.received_at)}</span></span>{mail.state === "ANSWERED" ? <Tag tone="good">Answered</Tag> : <Tag tone="warn">New</Tag>}</button></li>)}</ul>
    {shown ? <MailSheet key={shown.id} mail={shown} onClose={() => setOpen(null)} onDone={() => { setOpen(null); read.reload(); }} /> : null}</Block>;
}
function MailSheet({ mail, onClose, onDone }: { mail: Stray; onClose(): void; onDone(): void }) {
  const { act, run, busy } = useAct(), [message, setMessage] = useState(""), [error, setError] = useState("");
  const send = () => { setError(""); void act("POST", `/v1/admin/noah/mails/${mail.id}/answer`, { message: message.trim() }, "Sent", onDone, 20_000).then((failed) => { if (failed) setError(failed); }); };
  return <Sheet wide title={mail.subject || "No subject"} lead={`${mail.sender_name ? `${mail.sender_name}, ` : ""}${mail.sender}, ${when(mail.received_at)}`} onClose={onClose} foot={<div style={{ width: "100%", display: "grid", gap: 10 }}><Text rows={3} value={message} onChange={setMessage} max={3900} label="Your answer" placeholder="Write your answer" /><div className="d-row"><Button kind="main" busy={busy} disabled={message.trim().length < 2} onClick={send}>Send by email</Button><Button disabled={busy} onClick={() => void run("POST", `/v1/admin/noah/mails/${mail.id}/close`, {}, "Closed", onDone)}>Close without an answer</Button></div></div>}>
    {error ? <Note tone="bad">{error}</Note> : null}{mail.trusted ? null : <Note tone="warn">The mail service could not confirm who sent this. Do not share account details in your answer.</Note>}
    <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: 14 }}>{mail.body}</p></Sheet>;
}
