"use client";
import { useEffect, useState } from "react";
import { portalApi } from "@/lib/api";
import { useDesk } from "../context";
import { useRead } from "../read";
import type { Alert } from "../types";
import { Block, Empty, Go, Head, Pick, Show, Tag } from "../ui";
import { AlertLine } from "./today";

const kinds = [["", "Every kind"], ["PAYMENT", "Payments"], ["SUBSCRIPTION", "Kira subscriptions"], ["SIGNUP", "New people"], ["CONTENT", "Flagged content"], ["REPORT", "Reports"], ["SUPPORT", "Support"], ["APPLICATION", "Applications"], ["PAYOUT", "Payouts"], ["SYSTEM", "System"], ["DIGEST", "Daily summary"]].map(([value, label]) => ({ value: value!, label: label! }));
export default function Alerts() {
  const { at, owner } = useDesk(), [kind, setKind] = useState(""), read = useRead<{ alerts: Alert[]; unread: number }>(at("/v1/admin/noah/alerts", { kind }), { every: 45_000 }), seen = Boolean(read.data?.unread);
  // Opening the page counts as reading, without wiping the marks the reader is looking at.
  useEffect(() => { if (seen) void portalApi("/v1/admin/noah/alerts/read", { method: "POST", body: "{}" }).catch(() => undefined); }, [seen]);
  return <><Head title="Alerts" lead="What happened on Campus One, newest first. The same alerts can go to Slack.">{owner ? <Go href="/admin/controls/noah" icon="controls">Choose alerts for Slack</Go> : null}</Head>
    <Block side={<Pick small label="Kind" value={kind} onChange={setKind} options={kinds} />}><Show read={read} rows={8}>{(data) => data.alerts.length ? <ul className="d-lines">{data.alerts.map((alert) => <li key={alert.id}><AlertLine alert={alert} long />{alert.fresh || alert.school ? <span className="d-row" style={{ paddingLeft: 32, marginTop: 4 }}>{alert.fresh ? <Tag tone="note">New</Tag> : null}{alert.school ? <span className="d-hint">{alert.school}</span> : null}</span> : null}</li>)}</ul> : <Empty title="No alerts here yet">{kind ? "Choose another kind, or wait for the next one." : "Payments, new people, reports and support messages appear as they happen."}</Empty>}</Show></Block></>;
}
