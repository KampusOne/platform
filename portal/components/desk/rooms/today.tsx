"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Trend } from "../charts";
import { useDesk } from "../context";
import { ago, count, money, plural } from "../format";
import { Icon, type IconName } from "../icons";
import { useNoah } from "../noah";
import { LinkBox } from "../link";
import { BadgeSheet, fill, NoticeSheet } from "../parts";
import { useRead } from "../read";
import type { Alert, Insights } from "../types";
import { Block, Bones, Empty, Figures, Go, Sheet, Show } from "../ui";

type Queue = keyof Insights["queues"];
const jobs: { keys: Queue[]; one: string; many: string; href: string; need: string }[] = [
  { keys: ["reviews", "reports"], one: "post or product to check", many: "posts and products to check", href: "/admin/moderation", need: "content.manage" },
  { keys: ["support"], one: "person waiting for an answer", many: "people waiting for an answer", href: "/admin/support", need: "support.view" },
  { keys: ["payouts"], one: "payout to release", many: "payouts to release", href: "/admin/finance/payouts", need: "finance.view" },
  { keys: ["disputes"], one: "order in dispute", many: "orders in dispute", href: "/admin/finance/orders?state=disputes", need: "marketplace.view" },
  { keys: ["applications"], one: "seller application", many: "seller applications", href: "/admin/sellers", need: "agents.view" },
  { keys: ["products"], one: "product to approve", many: "products to approve", href: "/admin/sellers/stores", need: "marketplace.view" },
  { keys: ["materials"], one: "lesson or material to approve", many: "lessons and materials to approve", href: "/admin/content/materials", need: "content.view" },
  { keys: ["jobs"], one: "background job failing", many: "background jobs failing", href: "/admin/controls/system", need: "overview.view" },
];

type Start = "notice" | "link" | "badge";
const quick: { label: string; icon: IconName; href?: string; open?: Start; need: string; owner?: boolean }[] = [
  { label: "Open a link", icon: "link", open: "link", need: "content.view" }, { label: "Post news", icon: "news", href: "/admin/content/newsletter", need: "content.manage" }, { label: "Send email", icon: "mail", href: "/admin/content/email", need: "broadcasts.manage" }, { label: "Send notice", icon: "bell", open: "notice", need: "notifications.manage" },
  { label: "Answer support", icon: "help", href: "/admin/support", need: "support.view" }, { label: "Check posts", icon: "shield", href: "/admin/moderation", need: "content.manage" }, { label: "Groups", icon: "groups", href: "/admin/content/groups", need: "content.view" }, { label: "Give a badge", icon: "star", open: "badge", need: "users.verify" },
  { label: "Boost a post", icon: "boost", href: "/admin/content/feed", need: "content.manage" }, { label: "Write article", icon: "edit", href: "/admin/content/blog", need: "content.manage" }, { label: "Add staff", icon: "team", href: "/admin/people/staff", need: "staff.manage", owner: true }, { label: "Storage", icon: "wrench", href: "/admin/controls/repairs", need: "overview.view", owner: true },
];
export default function Today() {
  const { at, can, owner, school, schoolName } = useDesk(), { mine, ask, busy } = useNoah(), [text, setText] = useState(""), [start, setStart] = useState<Start | null>(null);
  const now = useRead<Insights>(at("/v1/admin/insights", { period: "today" }), { every: 60_000 }), month = useRead<Insights>(at("/v1/admin/insights", { period: "30d" })), alerts = useRead<{ alerts: Alert[] }>(at("/v1/admin/noah/alerts"), { every: 60_000 });
  const waiting = jobs.filter((job) => can(job.need)).map((job) => ({ ...job, n: job.keys.reduce((sum, key) => sum + (now.data?.queues[key] ?? 0), 0) })).filter((job) => job.n);
  const total = waiting.reduce((sum, job) => sum + job.n, 0);
  return <>
    <h1 className="sr">Today</h1>
    <section className="d-board" aria-label="Today in one line">
      {now.data ? <p className="d-board__say"><Sentence data={now.data} waiting={total} place={school ? schoolName(school) : ""} /></p> : now.error ? <p className="d-board__say">Today’s numbers did not load. <button type="button" onClick={now.reload}>Try again</button></p> : <p className="d-board__say" aria-busy="true">Reading today’s numbers…</p>}
      {mine ? <form className="d-board__ask" onSubmit={(event) => { event.preventDefault(); if (text.trim() && !busy) { ask(text); setText(""); } }}><input value={text} onChange={(event) => setText(event.target.value)} placeholder="Ask Noah, or paste a link and say what to do" aria-label="Ask Noah" maxLength={4000} /><button type="submit" aria-label="Ask" disabled={busy || !text.trim()}><Icon name="up" /></button></form> : null}
    </section>
    <nav className="d-tiles" aria-label="Start something">{quick.filter((item) => can(item.need) && (!item.owner || owner)).map((item) => item.href ? <Link key={item.label} href={item.href} prefetch={false}><Icon name={item.icon} size={24} /><span>{item.label}</span></Link> : <button key={item.label} type="button" onClick={() => setStart(item.open ?? null)}><Icon name={item.icon} size={24} /><span>{item.label}</span></button>)}</nav>
    <div className="d-stack">
      <div className="d-cols">
        <Block title="Waiting for you" className="w5" id="waiting">{now.data ? waiting.length ? <ul className="d-lines">{waiting.map((job) => <li key={job.href}><Link href={job.href} className="d-line" prefetch={false}><strong style={{ font: "900 22px/1.1 var(--head)", minWidth: 40 }}>{count(job.n)}</strong><span className="grow">{job.n === 1 ? job.one : job.many}</span><Icon name="right" size={18} /></Link></li>)}</ul> : <Empty title="Nothing is waiting">New reports, applications, payouts and messages will show here.</Empty> : <Bones rows={4} />}</Block>
        <Block title="Latest" className="w7" side={<Link className="d-link" href="/admin/alerts" prefetch={false}>All alerts</Link>}><Show read={alerts} rows={6}>{(data) => data.alerts.length ? <ul className="d-lines">{data.alerts.slice(0, 7).map((alert) => <li key={alert.id}><AlertLine alert={alert} /></li>)}</ul> : <Empty title="No alerts yet">Payments, new people, reports and support messages appear here as they happen.</Empty>}</Show></Block>
      </div>
      <Block title="Last 30 days" side={<><Go href="/admin/growth" kind="plain" small>Marketing</Go><Go href="/admin/growth/product" kind="plain" small>Product</Go>{can("finance.view") ? <Go href="/admin/growth/sales" kind="plain" small>Sales</Go> : null}</>}><Show read={month} rows={8}>{(data) => <Month data={data} />}</Show></Block>
    </div>
    {start === "notice" ? <NoticeSheet onClose={() => setStart(null)} /> : start === "badge" ? <BadgeSheet onClose={() => setStart(null)} /> : start === "link" ? <Sheet title="Open a link" lead="A post, product, shop, lesson, event, group or profile." onClose={() => setStart(null)}><LinkBox /></Sheet> : null}
  </>;
}
function Sentence({ data, waiting, place }: { data: Insights; waiting: number; place: string }) {
  const joined = data.people.joined, sales = data.money?.sales ?? 0, parts: ReactNode[] = [];
  parts.push(<span key="p">{joined ? <><Link href="/admin/people" prefetch={false}>{plural(joined, "person", "people")}</Link> joined{place ? ` at ${place}` : ""}</> : `nobody new has joined${place ? ` at ${place}` : ""}`}</span>);
  if (data.money) parts.push(<span key="m">{sales ? <><Link href="/admin/growth/sales" prefetch={false}>{money(data.money.gross)}</Link> came in from {plural(sales, "sale")}</> : "no sale has come in"}</span>);
  if (data.website?.visitors) parts.push(<span key="w"><Link href="/admin/growth" prefetch={false}>{plural(data.website.visitors, "person", "people")}</Link> visited the website</span>);
  return <>So far today, {parts.map((part, index) => <span key={index}>{index ? index === parts.length - 1 ? " and " : ", " : ""}{part}</span>)}. {waiting ? <><a href="#waiting">{plural(waiting, "thing")}</a> {waiting === 1 ? "is" : "are"} waiting for you.</> : "Nothing is waiting for you."}</>;
}
function Month({ data }: { data: Insights }) {
  const { money: cash, people, activity, period } = data;
  return <div className="d-stack d-stack--tight"><Figures items={[
    ...(cash ? [{ label: "Paid by students", value: money(cash.gross), now: cash.gross, before: cash.previous.gross, against: "the 30 days before", href: "/admin/growth/sales" }, { label: "Kept as service charge", value: money(cash.service), now: cash.service, before: cash.previous.service, against: "the 30 days before", href: "/admin/finance" }] : []),
    { label: "People joined", value: count(people.joined), now: people.joined, before: people.joinedBefore, against: "the 30 days before", note: `${count(people.total)} in all`, href: "/admin/people" },
    ...(activity ? [{ label: "People active", value: count(activity.active), now: activity.active, before: activity.activeBefore, against: "the 30 days before", href: "/admin/growth/product" }] : [])]} />
    <div className="d-cols">{cash ? <div className="w4"><Trend title="Money in" unit="naira" height={180} series={[{ name: "Paid", color: 1 }]} points={fill(cash.timeline, period, ["gross"])} /></div> : null}
      <div className="w4"><Trend title="People joined" kind="bar" height={180} series={[{ name: "Joined", color: 2 }]} points={fill(people.timeline, period, ["joined"])} /></div>
      {activity ? <div className="w4"><Trend title="People active each day" height={180} series={[{ name: "Active", color: 4 }]} points={fill(activity.timeline, period, ["active"])} /></div> : null}</div></div>;
}
export const alertIcons: Record<string, Parameters<typeof Icon>[0]["name"]> = { PAYMENT: "money", SUBSCRIPTION: "money", SIGNUP: "people", REPORT: "alert", CONTENT: "alert", APPLICATION: "people", SUPPORT: "noah", PAYOUT: "money", SYSTEM: "alert", DIGEST: "growth", STAFF: "team", SECURITY: "shield" };
export function AlertLine({ alert, long }: { alert: Alert; long?: boolean }) {
  const inside = <><Icon name={alertIcons[alert.kind] ?? "info"} size={20} /><span className="grow"><strong>{alert.title}</strong>{alert.body ? <span className="d-sub">{long || alert.body.length < 110 ? alert.body : `${alert.body.slice(0, 106)}…`}</span> : null}</span><time dateTime={alert.created_at}>{ago(alert.created_at)}</time></>;
  return alert.path?.startsWith("/admin") ? <Link href={alert.path} className="d-line" prefetch={false}>{inside}</Link> : <div className="d-line">{inside}</div>;
}
