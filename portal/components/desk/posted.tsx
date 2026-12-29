"use client";
import { useState } from "react";
import { useDesk } from "./context";
import { count, plural, when, words } from "./format";
import { useRead, useSettled } from "./read";
import { Block, Button, Decide, Empty, Name, Pager, Pick, Search, Segments, Show, Tag, useAct } from "./ui";

export type Shown = { url: string; type: string };
export const kindNames: Record<string, string> = { POST: "Post", COMMENT: "Comment", PRODUCT: "Product", STORE: "Shop", MATERIAL: "Study material", TUTORIAL: "Lesson", STORY: "Story", EVENT: "Event", PRODUCT_REVIEW: "Product review", PROFILE: "Profile" };
export type Posted = { kind: string; id: string; authorId: string | null; author: string | null; school: string | null; title: string | null; text: string | null; status: string; visible: boolean; at: string; review: string | null; note: string | null; views: number | null; likes: number | null; files: Shown[] };
type Listing = { rows: Posted[]; total: number; page: number; size: number };
/** The stored text often starts with the title. Show it once. */
export const parts = (item: { title: string | null; excerpt: string | null; kind?: string }) => { const title = item.title?.trim() ?? "", text = item.excerpt?.trim() ?? "", own = title && title !== kindNames[item.kind ?? ""] ? title : ""; return { title: own, text: own && text.toLowerCase().startsWith(own.toLowerCase()) ? text.slice(own.length).replace(/^[\s.,:;–-]+/, "") : text }; };
export const rulesBroken = ["This breaks the Campus One community rules.", "This threatens or insults another person.", "This has sexual content, which is not allowed on Campus One.", "This looks like a scam."];

/** Blurred until pressed when it was flagged, because it may be hard to look at. */
export function Pictures({ files, clear = false }: { files?: Shown[]; clear?: boolean }) {
  const [open, setOpen] = useState<string[]>([]);
  return files?.length ? <div className={`d-row d-seen${clear ? " is-clear" : ""}`}>{files.slice(0, 6).map(({ url, type }, index) => {
    const video = type.startsWith("video/"), shown = open.includes(url), name = `${video ? "Video" : "Picture"} ${index + 1}`;
    if (shown && video) return <video key={url} src={url} controls playsInline aria-label={name} />;
    // eslint-disable-next-line @next/next/no-img-element -- a reviewed upload with an address that expires
    return <button key={url} type="button" aria-pressed={shown} onClick={() => setOpen(open.includes(url) ? open.filter((item) => item !== url) : [...open, url])}>{type.startsWith("image/") ? <img src={url} alt={shown || clear ? name : ""} loading="lazy" /> : null}{shown || clear && !video ? null : <span>{video ? "Play video" : `Show ${name.toLowerCase()}`}</span>}</button>;
  })}</div> : null;
}

/** Everything posted, by one person or by everyone, with a way to take each thing down or put it back. */
export function PostedList({ person, title = "Everything posted", note }: { person?: string; title?: string; note?: string }) {
  const { at, can } = useDesk(), { act } = useAct(), [text, setText] = useState(""), [kind, setKind] = useState(""), [shown, setShown] = useState(""), [page, setPage] = useState(1), [task, setTask] = useState<{ item: Posted; action: "REMOVE" | "RESTORE" } | null>(null), q = useSettled(text.trim());
  const read = useRead<Listing>(at("/v1/admin/desk/posted", { q, kind, shown, person, page: page > 1 ? page : "" })), first = <T,>(set: (value: T) => void) => (value: T) => { set(value); setPage(1); };
  return <Block title={title} note={note}>
    <div className="d-row" style={{ marginBottom: 12 }}><Search value={text} onChange={first(setText)} placeholder={person ? "Words in it" : "Words in it, or who posted it"} /><Pick small label="Kind" value={kind} onChange={first(setKind)} options={[{ value: "", label: "Every kind" }, ...Object.entries(kindNames).filter(([value]) => value !== "PROFILE").map(([value, label]) => ({ value, label }))]} /><Segments label="State" value={shown} onChange={first(setShown)} options={[{ value: "", label: "All" }, { value: "live", label: "In the app" }, { value: "down", label: "Not shown" }]} /></div>
    <Show read={read} rows={6}>{(data) => data.rows.length ? <><ul className="d-lines">{data.rows.map((item) => { const said = parts({ title: item.title, excerpt: item.text, kind: item.kind }); return <li key={`${item.kind}${item.id}`}><div className="d-line"><div className="grow">
      <div className="d-row" style={{ gap: "4px 14px" }}><Tag tone={item.visible ? "good" : "plain"}>{item.visible ? "In the app" : item.review === "REMOVED" ? "Taken down" : words(item.status)}</Tag><span className="d-hint">{kindNames[item.kind]}{person ? "" : <> by <Name id={item.authorId}>{item.author ?? "someone"}</Name></>}{item.school ? `, ${item.school}` : ""}</span></div>
      <p className="d-quote" style={{ margin: "6px 0 4px" }}>{said.title ? <strong>{said.title} </strong> : null}{said.text}</p><Pictures files={item.files} clear={item.visible && !item.review} />
      <p className="d-hint">{when(item.at)}{item.views !== null ? `, ${plural(item.views, "view")}` : ""}{item.likes !== null ? `, ${count(item.likes)} ${item.likes === 1 ? "like" : "likes"}` : ""}{item.review === "REMOVED" && item.note ? `. Reason given: ${item.note}` : ""}</p>
      {can("content.manage") && (item.visible || item.review === "REMOVED") ? <div className="d-row" style={{ marginTop: 10 }}>{item.visible ? <Button small kind="danger" onClick={() => setTask({ item, action: "REMOVE" })}>Take it down</Button> : <Button small onClick={() => setTask({ item, action: "RESTORE" })}>Put it back</Button>}</div> : null}</div></div></li>; })}</ul><Pager page={data.page} size={data.size} total={data.total} onPage={setPage} /></> : <Empty title="Nothing here">{q || kind || shown ? "Try other words, or choose “Every kind”." : person ? "This person has not posted anything." : "Nothing has been posted yet."}</Empty>}</Show>
    {task ? <Decide danger={task.action === "REMOVE"} title={`${task.action === "REMOVE" ? "Take down" : "Put back"}: ${(kindNames[task.item.kind] ?? "item").toLowerCase()}`} lead={task.action === "REMOVE" ? "It disappears from the app. The person who posted it is told why and can appeal." : "It shows in the app again and the person is told."} verb={task.action === "REMOVE" ? "Take it down" : "Put it back"} least={5} label="What the person will read" hint="Sent to them as a notification." reasons={task.action === "REMOVE" ? rulesBroken : ["We looked again and it is fine."]} onClose={() => setTask(null)}
      onSend={(reason) => act("POST", at("/v1/admin/moderation/decide"), { items: [{ kind: task.item.kind, id: task.item.id }], action: task.action, reason }, task.action === "REMOVE" ? "Taken down" : "Put back", () => { setTask(null); read.reload(); })} /> : null}
  </Block>;
}
