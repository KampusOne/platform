"use client";
import { useState } from "react";
import { downloadCsv } from "@/lib/csv";
import { useDesk } from "../context";
import { plural, when } from "../format";
import { useRead } from "../read";
import { Block, Button, Empty, Facts, Field, Go, Head, Note, Sheet, Show, Switch, Table, Tag, Text, useAct } from "../ui";

type Settings = { waitlist_enabled: boolean; ios_url: string; play_store_url: string };
type Entry = { id: string; email: string; full_name: string; university_name: string; faculty: string; department: string; current_level: string; platform: string; created_at: string };
export default function Website() {
  const { can, school } = useDesk(), settings = useRead<Settings>(school ? null : "/v1/website/admin/settings"), list = useRead<{ entries: Entry[]; total: number }>(school ? null : "/v1/website/admin/waitlist"), [edit, setEdit] = useState(false);
  if (school) return <><Head title="Website" /><Empty title="The website belongs to every school">Choose “All schools” at the top to manage it.</Empty></>;
  return <><Head title="Website" lead="Download buttons and the waiting list on kampusone.app."><Go href="https://kampusone.app" icon="expand">Open the website</Go><Go href="/admin/content/blog" icon="edit">Blog</Go><Go href="/admin/content/team" icon="people">Team</Go></Head><div className="d-stack">
    <Block title="Download buttons" side={can("content.manage") && settings.data ? <Button small icon="edit" onClick={() => setEdit(true)}>Change</Button> : null}><Show read={settings} rows={3}>{(data) => <Facts items={[["Google Play", data.play_store_url || "No link yet, so the button opens the waiting list"], ["App Store", data.ios_url || "No link yet, so the button opens the waiting list"], ["Waiting list", data.waitlist_enabled ? <Tag key="w" tone="good">Open</Tag> : <Tag key="w">Closed</Tag>]]} />}</Show></Block>
    <Block title="Waiting list" note={list.data ? plural(list.data.total, "person", "people") : undefined} side={list.data?.entries.length ? <Button small icon="down" onClick={() => downloadCsv("kampusone-waiting-list.csv", ["created_at", "full_name", "email", "university_name", "faculty", "department", "current_level", "platform"], list.data!.entries)}>Download</Button> : null}><Show read={list} rows={5}>{(data) => <Table label="Waiting list" rows={data.entries} keyOf={(row) => row.id} empty={<Empty title="Nobody has joined the list yet">People join it from the website when a store link is missing.</Empty>} columns={[{ label: "Name", show: (row) => <>{row.full_name}<span className="d-sub">{row.email}</span></>, phone: "full" }, { label: "School", show: (row) => <>{row.university_name}<span className="d-sub">{[row.department, row.current_level].filter(Boolean).join(", ")}</span></> }, { label: "Phone", show: (row) => row.platform, phone: "hide" }, { label: "Joined", show: (row) => when(row.created_at), end: true, phone: "hide" }]} />}</Show></Block></div>
    {edit && settings.data ? <Edit now={settings.data} onClose={() => setEdit(false)} onDone={() => { setEdit(false); settings.reload(); }} /> : null}</>;
}
function Edit({ now, onClose, onDone }: { now: Settings; onClose(): void; onDone(): void }) {
  const { act, busy } = useAct(), [play, setPlay] = useState(now.play_store_url), [ios, setIos] = useState(now.ios_url), [open, setOpen] = useState(now.waitlist_enabled), [error, setError] = useState("");
  return <Sheet title="Download buttons" onClose={onClose} foot={<Button kind="main" busy={busy} onClick={() => void act("PUT", "/v1/website/admin/settings", { waitlistEnabled: open, iosUrl: ios.trim(), playStoreUrl: play.trim() }, "Website saved", onDone).then((failed) => setError(failed ?? ""))}>Save</Button>}>{error ? <Note tone="bad">{error}</Note> : null}<Field label="Google Play link"><Text value={play} onChange={setPlay} mode="url" placeholder="https://play.google.com/store/apps/details?id=…" /></Field><Field label="App Store or TestFlight link"><Text value={ios} onChange={setIos} mode="url" placeholder="https://apps.apple.com/…" /></Field><Switch on={open} onChange={setOpen} title="Waiting list is open" note="People can leave their email when a store link is missing." /></Sheet>;
}
