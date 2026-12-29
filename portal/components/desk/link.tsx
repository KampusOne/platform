"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useDesk } from "./context";
import { count, plural, when } from "./format";
import { GroupSheet, type GroupRow } from "./group-sheet";
import { useNoah } from "./noah";
import { Pictures, kindNames, parts, rulesBroken } from "./posted";
import { query, useRead } from "./read";
import { Block, Button, Decide, Facts, Name, Note, Sheet, Show, Tag, Text, useAct } from "./ui";

/** A link that was copied in the app with Share, or an address of the web app. */
export const isAppLink = (text: string) => /^(?:https:\/\/(?:[a-z]+\.)?kampusone\.app\/\S+|kampusone:\/\/\S+)$/i.test(text.trim());
type Content = { kind: string; id: string; title: string; text: string; visible: boolean; status: string; author_id: string | null; author: string | null; username: string | null; school: string | null; at: string; decision: string | null; decided_reason: string | null; earlier: number; image: string | null; views: number | null; likes: number | null; reports: string[] | null };
type Opened = { type: "content"; content: Content } | { type: "group"; group: GroupRow } | { type: "person"; id: string };

/** Shows what is behind a link and lets staff act on it at once. */
export function LinkSheet({ link, onClose }: { link: string; onClose(): void }) {
  const { can, at } = useDesk(), router = useRouter(), { mine, ask } = useNoah(), read = useRead<Opened>(query("/v1/admin/desk/open", { link })), { act } = useAct(), [task, setTask] = useState<"REMOVE" | "RESTORE" | null>(null), data = read.data, item = data?.type === "content" ? data.content : null, person = data?.type === "person" ? data.id : null;
  useEffect(() => { if (person) { router.push(`/admin/people?person=${person}`); onClose(); } }, [person, router, onClose]);
  if (data?.type === "group") return <GroupSheet row={data.group} onClose={onClose} />;
  const said = item ? parts({ title: item.title, excerpt: item.text, kind: item.kind }) : null, name = item ? (kindNames[item.kind] ?? "Item") : "Link";
  return <Sheet title={item ? `${name}${item.author ? ` by ${item.author}` : ""}` : "Opening the link"} lead={item ? [item.school, when(item.at)].filter(Boolean).join(", ") : undefined} onClose={onClose} foot={item && can("content.manage") ? <>{item.visible ? <Button kind="danger" onClick={() => setTask("REMOVE")}>Take it down</Button> : item.decision === "REMOVED" ? <Button kind="main" onClick={() => setTask("RESTORE")}>Put it back</Button> : null}{mine ? <Button onClick={() => { ask(`Look at this and tell me if it breaks our rules: ${link}`); onClose(); }}>Ask Noah about it</Button> : null}</> : undefined}>
    <Show read={read} rows={6}>{() => item && said ? <div className="d-stack d-stack--tight">
      <div className="d-row"><Tag tone={item.visible ? "good" : "bad"}>{item.visible ? "In the app" : item.decision === "REMOVED" ? "Taken down" : "Not in the app"}</Tag>{item.earlier ? <Tag tone="warn">{plural(item.earlier, "earlier takedown")}</Tag> : null}{item.reports?.length ? <Tag tone="warn">{plural(item.reports.length, "open report")}</Tag> : null}</div>
      {item.decision === "REMOVED" && item.decided_reason ? <Note><strong>Reason given:</strong> {item.decided_reason}</Note> : null}
      <p className="d-quote">{said.title ? <strong>{said.title} </strong> : null}{said.text || (said.title ? "" : "No words")}</p>
      {item.image ? <Pictures files={[{ url: item.image, type: "image/jpeg" }]} clear={item.visible && !item.reports?.length} /> : null}
      {item.reports?.length ? <Block title="What was reported"><ul className="d-lines">{item.reports.map((report, index) => <li key={index}>{report}</li>)}</ul></Block> : null}
      <Facts items={[["Posted by", item.author_id ? <Name key="a" id={item.author_id}>{item.author ?? "Someone"}{item.username ? ` (@${item.username})` : ""}</Name> : item.author], ["Views", item.views === null ? null : count(item.views)], ["Likes", item.likes === null ? null : count(item.likes)]]} /></div> : null}</Show>
    {item && task ? <Decide danger={task === "REMOVE"} title={task === "REMOVE" ? `Take down this ${name.toLowerCase()}` : `Put this ${name.toLowerCase()} back`} lead={task === "REMOVE" ? "It disappears from the app. The person who posted it is told why and can appeal." : "It shows in the app again and the person is told."} verb={task === "REMOVE" ? "Take it down" : "Put it back"} least={5} label="What the person will read" hint="Sent to them as a notification." reasons={task === "REMOVE" ? rulesBroken : ["We looked again and it is fine."]} onClose={() => setTask(null)} onSend={(reason) => act("POST", at("/v1/admin/desk/open/decide"), { link, action: task, reason }, task === "REMOVE" ? "Taken down" : "Put back", () => { setTask(null); read.reload(); })} /> : null}</Sheet>;
}

/** Paste a link, see what it is, act on it. */
export function LinkBox({ title = "Open a link", note = "In the app, press Share on a post, product, group or profile and copy the link." }: { title?: string; note?: string }) {
  const [text, setText] = useState(""), [open, setOpen] = useState<string | null>(null), good = isAppLink(text);
  return <Block title={title} note={note}><form className="d-row" onSubmit={(event) => { event.preventDefault(); if (good) setOpen(text.trim()); }}><span style={{ flex: "1 1 240px" }}><Text value={text} onChange={setText} placeholder="https://kampusone.app/s/post/…" label="Link from the app" mode="url" /></span><Button type="submit" kind="main" disabled={!good}>Open it</Button></form>
    {text.trim().length > 12 && !good ? <p className="d-hint" style={{ marginTop: 8 }}>That is not a Campus One link.</p> : null}{open ? <LinkSheet key={open} link={open} onClose={() => { setOpen(null); setText(""); }} /> : null}</Block>;
}
