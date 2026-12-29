"use client";
import { useState } from "react";
import type { Point } from "./charts";
import { useDesk } from "./context";
import { number, today } from "./format";
import { useRead } from "./read";
import type { Period, Slot } from "./types";
import { Button, Field, People, Pick, Segments, Sheet, Text, Trouble, useAct, type Person } from "./ui";

export const periods = [
  { value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" }, { value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }, { value: "90d", label: "Last 90 days" },
  { value: "month", label: "This month" }, { value: "last_month", label: "Last month" }, { value: "year", label: "This year" }, { value: "all", label: "All time" }, { value: "custom", label: "Choose dates" },
];
const against: Record<string, string> = { today: "yesterday by now", yesterday: "the day before", "7d": "the 7 days before", "30d": "the 30 days before", "90d": "the 90 days before", month: "last month by now", last_month: "the month before" };
export const comparedWith = (period: Period) => against[period.key] ?? "the period before";

/** One period for every chart on the page, kept while moving between rooms. */
export function PeriodPick() {
  const { period, setPeriod } = useDesk(), [choosing, setChoosing] = useState(false), custom = period.includes(".."), [from = "", to = ""] = custom ? period.split("..") : [];
  const [start, setStart] = useState(from || today().slice(0, 8) + "01"), [end, setEnd] = useState(to || today());
  return <><Pick small label="Period" value={custom ? "custom" : period} onChange={(value) => value === "custom" ? setChoosing(true) : setPeriod(value)} options={custom ? periods.map((item) => item.value === "custom" ? { ...item, label: `${from} to ${to}` } : item) : periods} />
    {custom ? <Button small icon="edit" label="Change the dates" onClick={() => setChoosing(true)} /> : null}
    {choosing ? <Sheet title="Choose dates" onClose={() => setChoosing(false)} foot={<Button kind="main" disabled={!start || !end || start > end} onClick={() => { setPeriod(`${start}..${end}`); setChoosing(false); }}>Show these dates</Button>}><div className="d-grid2"><Field label="From"><Text type="date" value={start} onChange={setStart} /></Field><Field label="To"><Text type="date" value={end} onChange={setEnd} /></Field></div></Sheet> : null}</>;
}

const dayMonth = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }), monthOnly = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "short", year: "2-digit" });
/** The API sends only the hours or days on which something happened. The quiet ones are zero, not missing. */
export function fill(slots: readonly Slot[], period: Period, keys: string[]): Point[] {
  const found = new Map(slots.map((slot) => [slot.at, slot])), at = new Date(Date.parse(period.start) + 36e5), end = Date.parse(period.end) + 36e5, points: Point[] = [];
  at.setUTCMinutes(0, 0, 0);
  if (period.bucket !== "hour") at.setUTCHours(0);
  if (period.bucket === "week") at.setUTCDate(at.getUTCDate() - (at.getUTCDay() + 6) % 7);
  if (period.bucket === "month") at.setUTCDate(1);
  while (at.getTime() < end && points.length < 800) {
    const key = at.toISOString().slice(0, 16), slot = found.get(key);
    points.push({ label: period.bucket === "hour" ? key.slice(11) : period.bucket === "month" ? monthOnly.format(at) : dayMonth.format(at), values: keys.map((name) => number(slot?.[name])) });
    if (period.bucket === "hour") at.setUTCHours(at.getUTCHours() + 1); else if (period.bucket === "month") at.setUTCMonth(at.getUTCMonth() + 1); else at.setUTCDate(at.getUTCDate() + (period.bucket === "week" ? 7 : 1));
  }
  // The last day (or hour) is still running, so its low number is not a fall.
  const last = points.at(-1);
  if (last && points.length > 1 && ["7d", "30d", "90d", "month", "year", "all", "today"].includes(period.key)) last.open = true;
  return points;
}

/** An in-app notification to one person, a few people, a school or everyone. */
export function NoticeSheet({ to = [], onClose }: { to?: Person[]; onClose(): void }) {
  const { school, schoolName, access } = useDesk(), [people, setPeople] = useState(to), [who, setWho] = useState(to.length ? "people" : "school"), [title, setTitle] = useState(""), [body, setBody] = useState("");
  const [requestId] = useState(() => crypto.randomUUID()), [sure, setSure] = useState(false), [error, setError] = useState(""), { act, busy } = useAct();
  const everyone = who === "school", target = everyone ? school ? `everyone at ${schoolName(school)}` : "everyone on Campus One" : people.length === 1 ? people[0]!.display_name || people[0]!.email : `${people.length} people`;
  async function send() {
    setError("");
    const failed = await act("POST", "/v1/admin/notices", { requestId, userIds: everyone ? [] : people.map((person) => person.id), schoolId: everyone && school ? school : null, title: title.trim(), body: body.trim() }, "Notice sent", onClose);
    if (failed) { setError(failed); setSure(false); }
  }
  const ready = title.trim().length > 2 && body.trim().length > 2 && (everyone ? Boolean(school) || access.allUniversities : people.length > 0);
  return <Sheet title="Send a notice" lead="It arrives in the app and as a phone notification." onClose={onClose} foot={sure ? <><Button disabled={busy} onClick={() => setSure(false)}>Go back</Button><Button kind="main" busy={busy} onClick={() => void send()}>Send to {target}</Button></> : <Button kind="main" disabled={!ready} onClick={() => setSure(true)}>Check and send</Button>}>
    <Trouble text={error} />
    {sure ? <section className="d-block"><h3>{title}</h3><p className="d-quote">{body}</p><p className="d-hint" style={{ marginTop: 12 }}>This goes to {target}. It cannot be taken back.</p></section> : <>
      <Segments label="Who gets it" value={who} onChange={setWho} options={[{ value: "people", label: "Certain people" }, { value: "school", label: school ? "The whole school" : "Everyone" }]} />
      {everyone ? <p className="d-hint">Goes to {target}. Change the school at the top of the page.</p> : <People label="People" value={people} onChange={setPeople} />}
      <Field label="Title" hint={`${title.length} of 100`}><Text value={title} onChange={setTitle} max={100} /></Field><Field label="Message" hint={`${body.length} of 600`}><Text rows={5} value={body} onChange={setBody} max={600} /></Field></>}
  </Sheet>;
}

type Badge = { badge: { display_name: string | null; verified: boolean; kind: "STANDARD" | "ALUMNI" } };
/** Gives or takes a badge without opening the whole record first. */
export function BadgeSheet({ onClose }: { onClose(): void }) {
  const { act, busy } = useAct(), [who, setWho] = useState<Person[]>([]), [choice, setChoice] = useState("STANDARD"), [reason, setReason] = useState("Known campus figure"), [error, setError] = useState(""), path = who[0] ? `/v1/admin/public-badges/${who[0].id}` : null, read = useRead<Badge>(path), now = read.data?.badge, has = now?.verified ? now.kind : "NONE";
  return <Sheet title="Give a badge" lead="It shows beside the name everywhere in the app. A verified account also reaches further in the feed." onClose={onClose} foot={<Button kind="main" busy={busy} disabled={!now || choice === has || reason.trim().length < 6} onClick={() => { if (!now || !path) return; setError(""); void act("PUT", path, { verified: choice !== "NONE", kind: choice === "ALUMNI" ? "ALUMNI" : "STANDARD", expected: now.verified, expectedKind: now.kind, reason: reason.trim() }, choice === "NONE" ? "Badge removed" : "Badge given", onClose).then((failed) => { if (failed) setError(failed); }); }}>{choice === "NONE" ? "Take the badge away" : "Give the badge"}</Button>}>
    <Trouble text={error || read.error} /><People one label="Who" value={who} onChange={setWho} />
    {now ? <p className="d-hint">{has === "NONE" ? "No badge now." : has === "ALUMNI" ? "Has the alumni badge now." : "Has the verified badge now."}</p> : null}
    <div className="d-field"><span className="d-legend">Badge</span><Segments label="Badge" value={choice} onChange={setChoice} options={[{ value: "STANDARD", label: "Verified" }, { value: "ALUMNI", label: "Alumni" }, { value: "NONE", label: "None" }]} /></div>
    <Field label="Reason" hint="Kept in the audit log."><Text value={reason} onChange={setReason} max={300} /></Field></Sheet>;
}
