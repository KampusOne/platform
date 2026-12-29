"use client";
import { useState } from "react";
import { plural, when } from "../format";
import { useRead } from "../read";
import { Block, Button, Decide, Empty, Field, Head, Show, Switch, Tag, Text, useAct } from "../ui";
import type { Setting } from "./fees";

type Controls = { marketplace: boolean; kira: boolean; feedPosting: boolean; stories: boolean; voiceRooms: boolean; signups: boolean; payments: boolean; notice: string };
type Key = Exclude<keyof Controls, "notice">;
/** What people notice when each one is off. Reading and finished payments always keep working. */
const parts: { key: Key; title: string; off: string }[] = [
  { key: "signups", title: "New sign-ups", off: "Nobody can open a new account. People who have one can still sign in." },
  { key: "payments", title: "Payments", off: "Nothing new can be paid for: orders, Kira plans, dues or lessons. Nobody is charged." },
  { key: "marketplace", title: "Marketplace", off: "No new orders and no new products. Orders already paid carry on." },
  { key: "kira", title: "Kira", off: "Kira stops answering and making audio. Old chats stay readable." },
  { key: "feedPosting", title: "Posting to the feed", off: "People can read the feed but not post or comment." },
  { key: "stories", title: "Stories", off: "No new stories. The ones already up stay until they expire." },
  { key: "voiceRooms", title: "Voice calls", off: "Nobody can start or answer a voice call." },
];
export default function Switches() {
  const read = useRead<Setting<Controls>>("/v1/admin/settings/app_controls");
  return <><Head title="App switches" lead="Turn a part of Campus One off and on again without a new app version. A change reaches every phone within a minute." /><Show read={read} rows={7}>{(setting) => <Board key={setting.revision} setting={setting} onSaved={read.reload} />}</Show></>;
}
function Board({ setting, onSaved }: { setting: Setting<Controls>; onSaved(): void }) {
  const { act } = useAct(), [value, setValue] = useState(setting.value), [ask, setAsk] = useState(false);
  const changed = parts.filter((part) => value[part.key] !== setting.value[part.key]), notice = value.notice.trim() !== setting.value.notice, off = parts.filter((part) => !setting.value[part.key]), changes = changed.length + (notice ? 1 : 0), closing = changed.filter((part) => !value[part.key]);
  return <div className="d-stack">
    <Block title="Parts of the app" side={off.length ? <Tag tone="warn">{plural(off.length, "part")} off now</Tag> : <Tag tone="good">Everything is on</Tag>}><div className="d-lines">{parts.map((part) => <Switch key={part.key} title={part.title} note={value[part.key] ? `If it is off, ${/^Kira/.test(part.off) ? part.off : part.off.charAt(0).toLowerCase() + part.off.slice(1)}` : part.off} on={value[part.key]} onChange={(on) => setValue({ ...value, [part.key]: on })} />)}</div></Block>
    <Block title="Message at the top of the app" note="Use it when something is down or a big change is coming."><Field label="Message" hint={value.notice.trim() ? `${value.notice.length} of 300. Everyone sees it until you empty this box.` : "Empty, so nobody sees a message."}><Text rows={2} max={300} value={value.notice} onChange={(notice) => setValue({ ...value, notice })} placeholder="Payments are back. Thank you for waiting." /></Field></Block>
    <Block title="What changed before">{setting.history.length ? <ul className="d-lines">{setting.history.map((row, index) => <li key={index} className="d-line"><span className="grow">{row.reason}<span className="d-sub">{row.person ?? "Staff"}</span></span><time>{when(row.changed_at)}</time></li>)}</ul> : <Empty title="Nothing was changed yet">Each change shows here with the reason and the person.</Empty>}</Block>
    {changes ? <div className="d-save" role="status"><span>{plural(changes, "change")} not saved</span><Button onClick={() => setValue(setting.value)}>Undo</Button><Button kind="main" onClick={() => setAsk(true)}>Save</Button></div> : null}
    {ask ? <Decide danger={closing.length > 0} title={closing.length ? `Turn off: ${closing.map((part) => part.title.toLowerCase()).join(", ")}` : "Save the switches"} lead={closing.length ? closing.map((part) => part.off).join(" ") : "This reaches every phone within a minute."} verb={closing.length ? "Turn it off" : "Save"} least={5} reasons={closing.length ? ["Fixing a problem", "Planned maintenance"] : ["The problem is fixed", "Maintenance is over"]} onClose={() => setAsk(false)} onSend={(reason) => act("PUT", "/v1/admin/settings/app_controls", { value: { ...value, notice: value.notice.trim() }, revision: setting.revision, reason }, "Saved", onSaved)} /> : null}</div>;
}
