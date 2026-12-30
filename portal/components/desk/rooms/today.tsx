"use client";
import Link from "next/link";
import { useState } from "react";
import { Trend, Split } from "../charts";
import { useDesk } from "../context";
import { ago, count, money, plural, when } from "../format";
import { Icon, type IconName } from "../icons";
import { useNoah } from "../noah";
import { LinkBox } from "../link";
import { BadgeSheet, fill, NoticeSheet } from "../parts";
import { useRead } from "../read";
import type { Alert, Insights } from "../types";
import { Block, Button, Empty, Go, Note, Sheet, Show } from "../ui";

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
  const { at, can, owner, school, schoolName } = useDesk();
  const { mine, ask, busy } = useNoah();
  const [text, setText] = useState(""), [start, setStart] = useState<Start | null>(null);
  const now = useRead<Insights>(at("/v1/admin/insights", { period: "today" }), { every: 60_000, warnOnFailure:true, exact:true });
  const alerts = useRead<{ alerts: Alert[] }>(at("/v1/admin/noah/alerts"), { every: 60_000, warnOnFailure:true, exact:true });
  const waiting = jobs.filter(job => can(job.need)).map(job => ({
    ...job, n: job.keys.reduce((sum, key) => sum + (now.data?.queues[key] ?? 0), 0),
  })).filter(job => job.n).sort((a,b)=>b.n-a.n);
  const total = waiting.reduce((sum, job) => sum + job.n, 0), data = now.data;
  const issue = waiting.find(job => job.keys.includes("jobs")) ?? waiting[0];
  const failed = can("ai.view") ? data?.kira.failed ?? 0 : 0;
  const analytics = can("analytics.view");
  return <>
    <section className="d-board" aria-label="Daily briefing">
      <div className="d-brief-label"><Icon name={mine?"noah":"today"} size={21}/>{mine ? "Noah’s briefing" : "Today"}<span>·</span>{schoolName(school)}</div>
      <h1 className="d-board__say">{data ?
        issue ? <><Link href={issue.href} prefetch={false}>{count(issue.n)} {issue.n === 1 ? issue.one : issue.many}</Link>{total > issue.n ? <> and <a href="#waiting">{count(total-issue.n)} more to review.</a></> : "."}</>
        : failed ? <Link href="/admin/controls/kira" prefetch={false}>{plural(failed,"Kira request")} failed today.</Link>
        : <>You’re caught up.</> : now.error ? "Couldn’t load your briefing." : "Checking today’s activity…"}</h1>
      {data && <p className="d-brief-copy">{plural(data.people.joined,"new verified account")}{data.money ? " · "+plural(data.money.sales,"paid sale") : ""}{data.website ? " · "+plural(data.website.visitors,"website visitor") : ""} today.</p>}
      {mine && <form className="d-board__ask" onSubmit={event=>{event.preventDefault();if(text.trim()&&!busy){ask(text.trim());setText("");}}}>
        <input value={text} onChange={event=>setText(event.target.value)} placeholder="Ask Noah about today…" aria-label="Ask Noah" maxLength={4000}/>
        <button type="submit" aria-label="Ask" disabled={busy||!text.trim()}><Icon name="up"/></button>
      </form>}
    </section>
    <div className="d-stack">
      <div className="d-row d-row--apart d-livebar">
        <div className="d-row">
          <h2>Today</h2>
          <span className="d-hint">{now.error ? "Refresh failed" : data ? "Updated "+when(data.generatedAt).replace(/^Today, /,"")+" WAT" : "Updating…"}</span>
          <Button small icon="refresh" label="Refresh dashboard" busy={now.busy} onClick={()=>{now.reload();alerts.reload()}}/>
        </div>
        {analytics && <Go small icon="chart" href="/admin/reports">Reports &amp; milestones</Go>}
      </div>
      {now.error && <Note tone="warn">{data?"Showing the last available figures. ":""}{now.error} <button type="button" onClick={now.reload}>Retry</button></Note>}
      {data && <LiveMetrics data={data}/>}
      <div className="d-cols">
        <Block className="w5 d-attention" title="Needs attention" id="waiting" side={<Go small kind="plain" href="/admin/controls/system">System health</Go>}>
          {data ? <>
            {waiting.length || failed ? <ul className="d-lines">
              {failed>0 && <li><Link className="d-line" href="/admin/controls/kira" prefetch={false}><strong className="is-bad">{count(failed)}</strong><span className="grow">Failed Kira requests today</span><Icon name="right" size={18}/></Link></li>}
              {waiting.map(job=><li key={job.href}><Link href={job.href} className="d-line" prefetch={false}><strong className={job.keys.includes("jobs")?"is-bad":""}>{count(job.n)}</strong><span className="grow">{job.n===1?job.one:job.many}</span><Icon name="right" size={18}/></Link></li>)}
            </ul> : <Empty title="All caught up">New tasks and failures will appear here.</Empty>}
            {can("ai.view") && <div className="d-feedback"><Link href="/admin/controls/kira" prefetch={false}>Kira feedback <Icon name="right" size={16}/></Link>
              <span>{count(data.kira.likes)} helpful · {count(data.kira.dislikes)} unhelpful</span></div>}
          </> : <p className="d-hint">{now.error?"Task counts unavailable":"Checking queues…"}</p>}
        </Block>
        <Block className="w7" title="Latest activity" side={<Go href="/admin/alerts" kind="plain" small>All alerts</Go>}>
          <Show read={alerts} rows={4}>{result=>result.alerts.length ? <ul className="d-lines">{result.alerts.slice(0,5).map(alert=><li key={alert.id}><AlertLine alert={alert}/></li>)}</ul> : <Empty title="No alerts yet">New activity will show up here.</Empty>}</Show>
        </Block>
      </div>
      <Block title="Quick actions">
    <nav className="d-tiles" aria-label="Start something">{quick.filter((item) => can(item.need) && (!item.owner || owner)).map((item) => item.href ? <Link key={item.label} href={item.href} prefetch={false}><Icon name={item.icon} size={24} /><span>{item.label}</span></Link> : <button key={item.label} type="button" onClick={() => setStart(item.open ?? null)}><Icon name={item.icon} size={24} /><span>{item.label}</span></button>)}</nav>
      </Block>
    </div>
    {start === "notice" ? <NoticeSheet onClose={() => setStart(null)} /> : start === "badge" ? <BadgeSheet onClose={() => setStart(null)} /> : start === "link" ? <Sheet title="Open a link" lead="A post, product, shop, lesson, event, group or profile." onClose={() => setStart(null)}><LinkBox /></Sheet> : null}
  </>;
}

function LiveMetrics({data}:{data:Insights}) {
  const {can,owner,setPeriod}=useDesk();
  const {money:cash,people,period,website:web,activity}=data;
  const [selection,select]=useState("");
  const metrics = [
    ...(cash && owner && can("finance.view") ? [{
      id:"sales",icon:"money",name:"Paid sales",value:money(cash.gross),note:plural(cash.sales,"payment"),
      href:"/admin/growth/sales",detail:"Sales breakdown",points:fill(cash.timeline,period,["gross"]),color:1,
    } as const] : []),
    {id:"joined",icon:"people",name:"Sign ups",value:count(people.joined),note:"Verified accounts",
      href:can("analytics.view")?"/admin/growth":can("users.view")?"/admin/people":"",detail:"View growth",
      points:fill(people.timeline,period,["joined"]),color:2} as const,
    ...(activity && activity.signedIn!=null && activity.signInTimeline ? [{
      id:"signins",icon:"id",name:"Sign ins",value:count(activity.signedIn),note:"Distinct accounts",
      href:"/admin/reports",detail:"Daily report",points:fill(activity.signInTimeline,period,["people"]),color:4,
    } as const] : []),
    ...(web ? [{
      id:"visitors",icon:"globe",name:"Website visitors",value:count(web.visitors),note:web.recentVisitors==null?plural(web.views,"page view"):count(web.recentVisitors)+" in the last 5 min",
      href:"/admin/growth",detail:"Traffic sources",points:fill(web.timeline,period,["visitors"]),color:3,
    } as const] : []),
  ];
  const current=metrics.find(item=>item.id===selection)??metrics[0]!;
  return <div className="d-live">
    <div className="d-measures" role="group" aria-label="Choose an hourly chart">
      {metrics.map(metric=><button key={metric.id} type="button" aria-pressed={current===metric} onClick={()=>select(metric.id)}>
        <span><Icon name={metric.icon} size={18}/>{metric.name}</span>
        <strong>{metric.value}</strong><small>{metric.note}</small>
      </button>)}
    </div>
    <div className="d-cols">
      <Block className={cash?.sales || activity?"w8":""}>
        <Trend key={current.id} title={current.name+" by hour"} height={215}
          note={current.id==="signins" || current.id==="visitors"?"People are counted once per hour and once in the daily total.":"The final hour is still in progress."}
          unit={current.id==="sales"?"naira":"count"} kind={current.id==="joined"?"bar":"line"}
          series={[{name:current.name,color:current.color}]} points={current.points}
          side={current.href?<Link className="d-link" prefetch={false} onClick={()=>setPeriod("today")} href={current.href}>{current.detail}</Link>:null}/>
      </Block>
      {cash?.sales ? <Block className="w4">
        <Split title="What sold today" unit="naira" items={cash.kinds.map(item=>({label:item.name,value:item.gross}))}/>
        <div className="d-row d-row--apart d-takings"><span>Service charges</span><strong>{money(cash.service)}</strong></div>
        {can("marketplace.view") && <Go small href="/admin/finance/orders">View orders</Go>}
      </Block> : activity ? <Block className="w4">
        <Trend title="App activity" note={plural(activity.active,"person","people")+" viewed screens today"} kind="bar" points={fill(activity.timeline,period,["views"])} series={[{name:"Screen views",color:4}]} height={215}/>
      </Block> : null}
    </div>
  </div>;
}
export const alertIcons: Record<string, Parameters<typeof Icon>[0]["name"]> = { PAYMENT: "money", SUBSCRIPTION: "money", SIGNUP: "people", REPORT: "alert", CONTENT: "alert", APPLICATION: "people", SUPPORT: "noah", PAYOUT: "money", SYSTEM: "alert", DIGEST: "growth", STAFF: "team", SECURITY: "shield" };
export function AlertLine({ alert, long }: { alert: Alert; long?: boolean }) {
  const inside = <><Icon name={alertIcons[alert.kind] ?? "info"} size={20} /><span className="grow"><strong>{alert.title}</strong>{alert.body ? <span className="d-sub">{long || alert.body.length < 110 ? alert.body : `${alert.body.slice(0, 106)}…`}</span> : null}</span><time dateTime={alert.created_at}>{ago(alert.created_at)}</time></>;
  return alert.path?.startsWith("/admin") ? <Link href={alert.path} className="d-line" prefetch={false}>{inside}</Link> : <div className="d-line">{inside}</div>;
}
