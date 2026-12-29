"use client";
import { useState, type ReactNode } from "react";
import { downloadCsv } from "@/lib/csv";
import { useDesk } from "../context";
import { plural, when, words } from "../format";
import { useRead, useSettled } from "../read";
import { Block, Button, Empty, Facts, Head, Name, Pager, Search, Sheet, Show, Status, Switch, Table } from "../ui";

type Entry = { id: string; at: string; action: string; targetType: string; target: string | null; outcome: string; metadata: Record<string, unknown> | null; person: string; personId: string | null; school: string | null };
const sentence = (action: string) => words(action.replace(/[._]/g, " "));
const plain = (value: unknown): string => value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
export default function Audit() {
  const { at } = useDesk(), [text, setText] = useState(""), q = useSettled(text.trim()), [views, setViews] = useState(false), [page, setPage] = useState(1), [open, setOpen] = useState<Entry | null>(null), read = useRead<{ rows: Entry[]; total: number; page: number; size: number }>(at("/v1/admin/desk/audit", { q, views: views ? "yes" : "", page: String(page) }));
  return <><Head title="Audit log" lead="Everything staff, Noah and the system changed. Nothing here can be edited or deleted."><Button icon="down" disabled={!read.data?.rows.length} onClick={() => downloadCsv("campus-one-audit.csv", ["at", "person", "action", "targetType", "target", "outcome", "school"], read.data!.rows)}>Download this page</Button></Head>
    <Block><div className="d-row" style={{ marginBottom: 8 }}><Search value={text} onChange={(value) => { setText(value); setPage(1); }} placeholder="Person, action or ID" /><Switch on={views} onChange={(on) => { setViews(on); setPage(1); }} title="Show when records were only opened" /></div>
      <Show read={read} rows={10}>{(data) => <><Table label="Audit log" rows={data.rows} keyOf={(row) => row.id} onOpen={setOpen} empty={<Empty title={q ? "Nothing matches" : "Nothing recorded yet"}>{q ? "Try a name, or a word such as payment or staff." : "Changes made by staff show here."}</Empty>} columns={[{ label: "What", show: (row) => <>{sentence(row.action)}{row.target ? <span className="d-sub">{words(row.targetType)} {row.target.length > 30 ? `${row.target.slice(0, 8)}…` : row.target}</span> : null}</>, phone: "full" }, { label: "Who", show: (row) => row.person }, { label: "School", show: (row) => row.school ?? "All", phone: "hide" }, { label: "Result", show: (row) => <Status value={row.outcome} />, phone: "hide" }, { label: "When", show: (row) => when(row.at), end: true, phone: "lead" }]} /><Pager {...data} onPage={setPage} /></>}</Show></Block>
    {open ? <Sheet title={sentence(open.action)} lead={when(open.at)} onClose={() => setOpen(null)}><Facts items={[["Person", <Name key="n" id={open.personId}>{open.person}</Name>], ["School", open.school], ["Result", <Status key="s" value={open.outcome} />], ["Record", open.target ? `${words(open.targetType)} ${open.target}` : null], ...Object.entries(open.metadata ?? {}).slice(0, 40).map(([key, value]) => [words(key.replace(/([a-z])([A-Z])/g, "$1 $2")), <span key={key} style={{ overflowWrap: "anywhere" }}>{plain(value)}</span>] as [string, ReactNode])]} />{open.metadata && Object.keys(open.metadata).length > 40 ? <p className="d-hint">{plural(Object.keys(open.metadata).length - 40, "more detail")} not shown.</p> : null}</Sheet> : null}</>;
}
