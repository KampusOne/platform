"use client";
import { Ranking, Split, Trend } from "../charts";
import { useDesk } from "../context";
import { count, money, plural } from "../format";
import { comparedWith, fill, PeriodPick } from "../parts";
import { useRead } from "../read";
import type { Insights, Leader } from "../types";
import { Block, Empty, Figures, Go, Head, Show } from "../ui";

const ranked = (list: Leader[], link = false) => list.map((row) => ({ label: row.name, value: row.gross, note: plural(row.sales, "sale"), ...(link ? { href: `/admin/people?person=${row.id}` } : {}) }));
export default function Sales() {
  const { at, period } = useDesk(), read = useRead<Insights>(at("/v1/admin/insights", { period }), { every: period === "today" ? 60_000 : undefined, warnOnFailure: true });
  return <><Head title="Sales" lead="What students paid for, who sold it and what KampusOne kept."><PeriodPick /></Head><Show read={read} rows={9}>{(data) => { const cash = data.money, against = comparedWith(data.period); if (!cash) return <Empty title="Your access does not include money">Ask the platform administrator for the finance permission.</Empty>; return <div className="d-stack">
    <Figures items={[{ label: "Sales", value: count(cash.sales), now: cash.sales, before: cash.previous.sales, against }, { label: "Paid by students", value: money(cash.gross), now: cash.gross, before: cash.previous.gross, against }, { label: "Average sale", value: money(cash.sales ? Math.round(cash.gross / cash.sales / 100) * 100 : 0) }, { label: "Service charge kept", value: money(cash.service), now: cash.service, before: cash.previous.service, against }]} />
    {cash.mrr!=null && cash.arr!=null && <Block title="Active plans now" note="Yearly purchases count at one twelfth of the paid price each month. ARR projects that monthly value over a year. Gifts are excluded.">
       <Figures items={[{label:"Paying accounts",value:count(cash.paidSubscribers??0)},{label:"MRR",value:money(cash.mrr)},{label:"ARR",value:money(cash.arr)}]}/>
    </Block>}
    {cash.sales ? <><Block><Trend title="Money paid each day" unit="naira" height={250} series={[{ name: "Paid by students", color: 1 }]} points={fill(cash.timeline, data.period, ["gross"])} side={<Go href="/admin/finance/orders" kind="plain" small>Orders</Go>} /></Block>
      <div className="d-cols"><Block className="w6"><Split title="What was bought" unit="naira" items={cash.kinds.map((row) => ({ label: row.name, value: row.gross }))} /></Block><Block className="w6"><Split title="Where the money went" unit="naira" items={[{ label: "Sellers", value: cash.sellers }, { label: "Service charge", value: cash.service }, { label: "Delivery", value: cash.delivery }]} /></Block></div>
      <div className="d-cols"><Block className="w6"><Trend title="Sales each day" kind="bar" height={200} series={[{ name: "Sales", color: 2 }]} points={fill(cash.timeline, data.period, ["sales"])} /></Block><Block className="w6"><Ranking title="Best selling items" unit="naira" items={ranked(cash.topItems)} /></Block></div>
      <div className="d-cols"><Block className="w4"><Ranking title="Top sellers" unit="naira" items={ranked(cash.topSellers, true)} /></Block><Block className="w4"><Ranking title="Top buyers" unit="naira" items={ranked(cash.topBuyers, true)} /></Block><Block className="w4"><Ranking title="Schools" unit="naira" items={ranked(cash.schools)} /></Block></div></>
      : <Empty title="No sales in this period">Choose a longer period to see earlier sales.</Empty>}
  </div>; }}</Show></>;
}
