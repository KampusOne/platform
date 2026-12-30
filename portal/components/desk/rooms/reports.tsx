"use client";
import { useState } from "react";
import { Ranking } from "../charts";
import { useDesk } from "../context";
import { count, day, money, today, when } from "../format";
import { useRead } from "../read";
import { Block, Button, Empty, Figures, Head, Show } from "../ui";
import { Milestones } from "./marketing";

type Report = {
  day:string; generatedAt:string; provisional:boolean;
  counts:Record<string,number|null>;
  finance:null|{platform_revenue_kobo:number; expenses_kobo:number; profit_kobo:number};
};
type Result = {ready:false;message:string}|{ready:true;report:Report};
const labels:Record<string,string> = {
  signups:"Accounts created",signed_in_users:"People who signed in",resumed_users:"Resumed sessions by user",active_users:"Active users",
  posts_created:"Posts created",posts_published:"Posts published",products_created:"Products added",product_updates:"Products updated",
  sales_recorded:"Sales recorded",coupons_created:"Coupons created",agents_approved:"Agents approved",messages_sent:"Messages sent",
};
const financial = (report:Report) => report.finance ? [
  {label:"Platform revenue",value:report.finance.platform_revenue_kobo},
  {label:"Recorded expenses",value:report.finance.expenses_kobo},
  {label:"Recorded profit",value:report.finance.profit_kobo},
] : [];
function exportReport(report:Report) {
  const rows = Object.entries(labels).map(([key,label])=>[label,report.counts[key]??"","count"]);
  rows.push(...financial(report).map(({label,value})=>[label,(value/100).toFixed(2),"NGN"]));
  const file = new Blob([["Date,Metric,Value,Unit",...rows.map(row=>[report.day,...row].join(","))].join("\r\n")],{type:"text/csv;charset=utf-8"});
  const link=document.createElement("a");
  link.href=URL.createObjectURL(file);link.download="KampusOne-"+report.day+".csv";
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}

export default function Reports() {
  const {at,school,schoolName}=useDesk();
  const [date,choose]=useState(today),[goals,setGoals]=useState(false);
  const read=useRead<Result>(at("/v1/admin/reports/daily",{date}),{exact:true});
  return <>
    <Head title="Reports and milestones" lead={schoolName(school)+" · Lagos time"}>
      <input className="d-input d-report-date" aria-label="Report date" type="date" min="2020-01-01" max={today()} value={date} onChange={event=>{if(event.target.value && event.target.validity.valid)choose(event.target.value)}}/>
      <Button icon="refresh" label="Refresh report" busy={read.busy} onClick={read.reload}/>
      <Button kind="main" icon="growth" onClick={()=>setGoals(true)}>Milestones</Button>
    </Head>
    <Show read={read} rows={8}>{result=>{
      if(!result.ready)return <Empty title="Daily reports unavailable">{result.message}</Empty>;
      const report=result.report;
      const items=Object.entries(labels).map(([key,label])=>({key,label,value:report.counts[key]}));
      const detail=items.slice(4).flatMap(({label,value})=>value==null?[]:[{label,value}]);
      return <div className="d-stack">
        <Block title={day(report.day)} note={(report.provisional?"Provisional · ":"")+"Generated "+when(report.generatedAt)} side={<Button small icon="down" onClick={()=>exportReport(report)}>Download CSV</Button>}>
          <Figures items={items.slice(0,4).map(({label,value})=>({label,value:value==null?"Unavailable":count(value)}))}/>
          <p className="d-hint">This report includes all accounts created that day. Today’s sign up chart counts verified accounts. A returning session can be active without a new sign in.</p>
        </Block>
        {report.finance && <Block title="Income and expenses" note="Amounts posted to the ledger. Sales totals are available under Growth.">
          <Figures items={financial(report).map(({label,value})=>({label,value:money(value)}))}/>
        </Block>}
        <Block><Ranking title="Daily activity" items={detail} note="Totals from recorded events. Offline activity can arrive up to 48 hours later."/></Block>
      </div>;
    }}</Show>
    {goals && <Milestones onClose={()=>setGoals(false)}/>}
  </>;
}
