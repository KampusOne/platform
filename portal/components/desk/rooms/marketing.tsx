"use client";
import { useState } from "react";
import { Ranking, Trend } from "../charts";
import { useDesk } from "../context";
import { count, day, percent, words } from "../format";
import { comparedWith, fill, PeriodPick } from "../parts";
import { useRead } from "../read";
import type { Insights } from "../types";
import { Block, Button, Empty, Figures, Go, Head, Sheet, Show } from "../ui";

export default function Marketing() {
  const { at, period, school } = useDesk(), [levels, setLevels] = useState(false), read = useRead<Insights>(at("/v1/admin/insights", { period }), { every: period === "today" ? 60_000 : undefined, warnOnFailure: true });
  const heard = useRead<{ totals: { context: string; source: string; users: number }[] }>(at("/v1/featured-brands/acquisition"));
  const asked = (heard.data?.totals ?? []).filter((row) => row.context === "STUDENT");
  return <><Head title="Marketing" lead="Who comes to the website, where they come from and how many join."><Button icon="growth" onClick={() => setLevels(true)}>Milestones</Button><PeriodPick /></Head><Show read={read} rows={9}>{(data) => { const web = data.website, against = comparedWith(data.period); return <div className="d-stack">
    <Figures items={[...(web ? [{ label: "Website visitors", value: count(web.visitors), now: web.visitors, before: web.visitorsBefore, against }, { label: "Pages viewed", value: count(web.views), now: web.views, before: web.viewsBefore, against }] : []),
      { label: "People joined", value: count(data.people.joined), now: data.people.joined, before: data.people.joinedBefore, against }, ...(web ? [{ label: "Joined for every 100 visitors", value: web.visitors ? percent(data.people.joined, web.visitors).replace("%", "") : "0", note: "Joining in the app without the website counts too" }] : [])]} />
    {web ? web.views ? <Block><Trend title="Website visits" note="Every view and the different people behind them. Search robots are left out." height={240} series={[{ name: "Pages viewed", color: 2 }, { name: "Visitors", color: 1 }]} points={fill(web.timeline, data.period, ["views", "visitors"])} /></Block> : <Empty title="No website visits counted yet">Counting starts when the new website goes live. Each page view is counted without cookies or personal details.</Empty> : school ? <p className="d-hint">Website visits belong to all schools together. Choose “All schools” at the top to see them.</p> : null}
    {web?.views ? <div className="d-cols"><Block className="w6"><Ranking title="Where visitors come from" items={web.sources.map((row) => ({ label: row.name || "Typed the address", value: row.visitors, note: `${count(row.views)} pages viewed` }))} /></Block><Block className="w6"><Ranking title="Most viewed pages" items={web.pages.map((row) => ({ label: row.name === "/" ? "Home page" : row.name, value: row.views, note: `${count(row.visitors)} visitors` }))} /></Block></div> : null}
    <div className="d-cols"><Block className="w7"><Trend title="People joined" kind="bar" height={220} series={[{ name: "Joined", color: 1 }]} points={fill(data.people.timeline, data.period, ["joined"])} side={<Go href="/admin/people" kind="plain" small>See them</Go>} /></Block>
      <Block className="w5"><Ranking title="Joined by school" items={data.people.schools.filter((row) => row.joined).map((row) => ({ label: row.name, value: row.joined, note: `${count(row.total)} in all` }))} empty="Nobody joined in this period." /></Block></div>
    {asked.length ? <Block><Ranking title="How students heard of KampusOne" note="From the question at sign-up, all time." items={asked.map((row) => ({ label: words(row.source), value: row.users }))} /></Block> : null}
  </div>; }}</Show>{levels ? <Milestones onClose={() => setLevels(false)} /> : null}</>;
}
type Level = { key: string; label: string; definition: string; state: string; message?: string; value: number | null; progress: { next: number | null; previous: number; remaining: number | null; progress: number } | null; reached: { threshold: number; reachedAt: string }[] };
/** Loaded only when it is opened: it counts everything since the first day. */
export function Milestones({ onClose }: { onClose(): void }) {
  const { at } = useDesk(), read = useRead<{ metrics: Level[] }>(at("/v1/admin/reports/milestones/progress"));
  return <Sheet title="Milestones" lead="Since the first day of KampusOne." onClose={onClose}><Show read={read} rows={6}>{({ metrics }) => <ul className="d-lines">{metrics.map((metric) => <li key={metric.key}><div className="d-row d-row--apart"><strong>{metric.label}</strong><strong>{metric.value === null ? "Not counted here" : count(metric.value)}</strong></div>{metric.progress?.next ? <><progress className="d-progress" value={metric.progress.progress} max={1} aria-label={`${metric.label}: on the way to ${count(metric.progress.next)}`} /><p className="d-hint">{count(metric.progress.remaining ?? 0)} to go until {count(metric.progress.next)}.{metric.reached.length ? ` ${count(metric.reached.at(-1)!.threshold)} was reached on ${day(metric.reached.at(-1)!.reachedAt)}.` : ""}</p></> : <p className="d-hint">{metric.message ?? metric.definition}</p>}</li>)}</ul>}</Show></Sheet>;
}
