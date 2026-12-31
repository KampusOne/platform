"use client";
import { Ranking, Split, Trend } from "../charts";
import { useDesk } from "../context";
import { count, minutes, percent, words } from "../format";
import { comparedWith, fill, PeriodPick } from "../parts";
import { useRead } from "../read";
import type { Insights } from "../types";
import { Block, Empty, Figures, Go, Head, Show } from "../ui";

const platforms: Record<string, string> = { android: "Android", ios: "iPhone", web: "Web", unknown: "Not recorded" };
const screen = (name: string) => words(name.replace(/^\//, "").replace(/\//g, " ").replace(/\[|\]|\(tabs\)/g, "")) || "Home";
export default function Product() {
  const { at, period } = useDesk(), read = useRead<Insights>(at("/v1/admin/insights", { period }), { every: period === "today" ? 60_000 : undefined, warnOnFailure: true });
  const back = useRead<{ retention?: { eligible_users: number; returned_users: number } }>(at("/v1/admin/reports/engagement", { days: 90 })), stay = back.data?.retention;
  return <><Head title="Product" lead="See time in the app, study activity and Kira requests."><PeriodPick /></Head><Show read={read} rows={9}>{(data) => { const use = data.activity, against = comparedWith(data.period), kira = data.kira; if (!use) return <Empty title="Your access does not include app activity">Ask the platform administrator for the analytics permission.</Empty>; return <div className="d-stack">
    <Figures items={[{ label: "People active", value: count(use.active), now: use.active, before: use.activeBefore, against, note: `${percent(use.active, data.people.total)} of everyone` }, { label: "Sessions", value: count(use.sessions), now: use.sessions, before: use.sessionsBefore, against }, { label: "Time in the app", value: minutes(use.minutes), note: use.sessions ? `${(use.minutes / use.sessions).toFixed(1)} min a session` : undefined }, { label: "Screens viewed", value: count(use.views), now: use.views, before: use.viewsBefore, against }]} />
    {use.notes && <Block title="Study activity" note="New items saved during the selected period on devices that reported activity. Edits do not count.">
      <Figures items={[{label:"Notes created",value:count(use.notes.created)},{label:"Notebooks created",value:count(use.notes.books)},{label:"People creating",value:count(use.notes.creators)}]}/>
    </Block>}
    <Block><Trend title="Sessions and screens viewed" note="A session ends after 30 quiet minutes." height={240} series={[{ name: "Screens viewed", color: 2 }, { name: "Sessions", color: 1 }]} points={fill(use.timeline, data.period, ["views", "sessions"])} /></Block>
    <div className="d-cols"><Block className="w7"><Trend title="People active" height={210} series={[{ name: "People", color: 4 }]} points={fill(use.timeline, data.period, ["active"])} /></Block><Block className="w5"><Split title="Where they use it" items={use.platforms.map((row) => ({ label: platforms[row.name] ?? words(row.name), value: row.people }))} />{stay && stay.eligible_users > 0 ? <p className="d-hint" style={{ marginTop: 18 }}><strong>{percent(stay.returned_users, stay.eligible_users)}</strong> of people first seen in the last 90 days came back a week later ({count(stay.returned_users)} of {count(stay.eligible_users)}).</p> : null}</Block></div>
    <div className="d-cols"><Block className="w6"><Ranking title="Screens people open" items={use.screens.map((row) => ({ label: screen(row.name), value: row.views, note: `${count(row.people)} people` }))} /></Block>
      <Block className="w6"><Ranking title="What people ask Kira for" note={kira.requests ? `${count(kira.requests)} requests, ${percent(kira.failed, kira.requests)} failed. ${kira.likes + kira.dislikes ? `${percent(kira.likes, kira.likes + kira.dislikes)} of ${count(kira.likes + kira.dislikes)} ratings are likes.` : "No ratings yet."}` : undefined} items={kira.modes.map((row) => ({ label: words(row.mode), value: row.requests, note: `${count(row.people)} people` }))} side={<Go href="/admin/controls/kira" kind="plain" small>Kira settings</Go>} /></Block></div>
  </div>; }}</Show></>;
}
