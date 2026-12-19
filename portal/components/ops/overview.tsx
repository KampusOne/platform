"use client";
import Link from "next/link";
import { useState } from "react";
import { PortalShell } from "@/components/portal-shell";
import { AdminMilestones } from "@/components/admin-milestones";
import { useAdminContext } from "@/components/admin-context";
import { fillDays, describeDaily, weeklyChange } from "@/lib/operations-trends";
import { BarChart, CHART_COLORS, DonutChart, HBarList, ProgressBar, Sparkline, TrendChart } from "./charts";
import { formatCompact, formatNumber, formatDate, relativeTime, titleCase } from "./format";
import { OpsIcon } from "./icons";
import { useResource, type Resource } from "./use-resource";
import type { AttentionItem, AttentionResponse, DashboardMetrics, EngagementReport, MilestonesResponse, SupportList, WorkspaceReport } from "./types";

const SEVERITY_LABEL: Record<AttentionItem["severity"], string> = { critical: "Act now", attention: "Waiting", clear: "Clear", unknown: "Not connected" };
const ITEM_ICON: Record<string, string> = { support: "inbox", calendar: "calendar", moderation: "flag", applications: "user", failures: "pulse", payments: "wallet" };

function SectionError({ resource, retry, what }: { resource: Resource<unknown>; retry(): void; what: string }) {
  if (resource.state !== "error") return null;
  if (resource.status === 403) return <p className="ops-empty-inline">{what} is not part of your access.</p>;
  return <div className="ops-inline-error" role="alert"><span>{what} could not load. {resource.error}</span><button type="button" className="ops-link-button" onClick={retry}>Retry</button></div>;
}

function AttentionPanel({ data, now }: { data: AttentionResponse; now: number }) {
  const ordered = [...data.items].sort((a, b) => ({ critical: 0, attention: 1, unknown: 2, clear: 3 }[a.severity] - { critical: 0, attention: 1, unknown: 2, clear: 3 }[b.severity]));
  return (
    <section className="ops-card ops-attention" aria-labelledby="attention-heading">
      <header className="ops-card__head">
        <h2 id="attention-heading">Today’s queue</h2>
        <span className="ops-muted">Updated {relativeTime(data.generatedAt, now)}</span>
      </header>
      {!ordered.length && <p className="ops-empty-inline">No queues in this scope.</p>}
        <ul className="ops-attention__list">
          {ordered.map((item) => {
            const body = (
              <>
                <span className={`ops-attention__icon ops-tone--${item.severity}`}><OpsIcon name={ITEM_ICON[item.key] ?? "alert"} size={18} /></span>
                <span className="ops-attention__text"><strong>{item.label}</strong><small>{item.detail}</small></span>
                <span className="ops-attention__meta">
                  <b className="ops-attention__count">{item.count === null ? "—" : formatNumber(item.count)}</b>
                  <span className={`ops-status ops-status--${item.severity}`}><i aria-hidden="true" />{SEVERITY_LABEL[item.severity]}</span>
                </span>
              </>
            );
            return <li key={item.key}>{item.href ? <Link href={item.href} className="ops-attention__row">{body}<OpsIcon name="chevron" size={16} /></Link> : <div className="ops-attention__row">{body}</div>}</li>;
          })}
        </ul>
    </section>
  );
}

export function OpsOverview() {
  const { can, scopedPath } = useAdminContext();
  const [refresh, setRefresh] = useState(0);
  const [period, setPeriod] = useState(30);
  const [now, setNow] = useState(() => Date.now());
  const [attention, retryAttention] = useResource<AttentionResponse>(can("overview.view") ? scopedPath("/v1/admin/attention") : null, refresh);
  const [dashboard, retryDashboard] = useResource<DashboardMetrics>(can("overview.view") ? scopedPath("/v1/admin/dashboard") : null, refresh);
  const [engagement, retryEngagement] = useResource<EngagementReport>(can("analytics.view") ? scopedPath("/v1/admin/reports/engagement?days=30") : null, refresh);
  const [signups, retrySignups] = useResource<WorkspaceReport>(can("analytics.view") ? scopedPath("/v1/admin/reports/workspace?module=users") : null, refresh);
  const [milestones, retryMilestones] = useResource<MilestonesResponse>(can("analytics.view") ? scopedPath("/v1/admin/reports/milestones/progress") : null, refresh);
  const [support, retrySupport] = useResource<SupportList>(can("support.view") ? scopedPath("/v1/manage/support?queue=waiting") : null, refresh);
  const all = [attention, dashboard, engagement, signups, milestones, support];
  const loading = all.some((r) => r.state === "loading");

  const engagementReady = engagement.state === "ready" && engagement.data.ready !== false ? engagement.data : null;
  const dau = engagementReady ? fillDays(engagementReady.daily, 30, (r) => r.active_users, now) : [];
  const events = engagementReady ? fillDays(engagementReady.daily, 30, (r) => r.events, now) : [];
  const newAccounts = signups.state === "ready" && signups.data.ready ? fillDays(signups.data.daily, 30, (r) => Number(r.events), now) : [];
  const selectedDays = dau.slice(-period), selectedAccounts = newAccounts.slice(-period);
  const activity = describeDaily(selectedDays), signupsInPeriod = describeDaily(selectedAccounts);
  const comparison = weeklyChange(newAccounts);
  const metrics = dashboard.state === "ready" ? dashboard.data.metrics : null;
  const nextMilestones = milestones.state === "ready" ? milestones.data.metrics.filter((m) => m.state === "ready" && m.progress?.next).sort((a, b) => (b.progress?.progress ?? 0) - (a.progress?.progress ?? 0)).slice(0, 3) : [];
  const waiting = support.state === "ready" && support.data.threaded ? support.data.rows.slice(0, 4) : [];

  return (
    <PortalShell active="admin" eyebrow="Operations" title="Overview" description={formatDate(new Date(now).toISOString()) + " · West Africa Time"}
      actions={<><Link href="/admin/summary" className="ops-button ops-button--ghost">Summary</Link><button type="button" disabled={loading} className="ops-button" onClick={() => { setNow(Date.now()); setRefresh((n) => n + 1); }}><OpsIcon name="refresh" size={16} />Refresh</button></>}>
      <AdminMilestones />
      {loading ? (
        <div className="ops-skeleton" aria-busy="true" aria-label="Loading the overview"><div className="ops-skeleton__hero" /><div className="ops-skeleton__row"><div /><div /><div /><div /></div><div className="ops-skeleton__chart" /></div>
      ) : (
        <div className="ops-stack">

          <section className="ops-kpis" aria-label="Key numbers">
            <article className="ops-kpi">
              <span className="ops-kpi__label"><OpsIcon name="user" size={16} />Accounts</span>
              <strong>{metrics ? formatNumber(metrics.users.total) : "—"}</strong>
              <span className="ops-kpi__foot"><span className="ops-delta ops-delta--up">+{metrics ? formatNumber(metrics.users.new_30d) : "—"}</span> joined in 30 days</span>
              <Sparkline values={newAccounts.map((p) => p.y)} color={CHART_COLORS.blue} />
            </article>
            <article className="ops-kpi">
              <span className="ops-kpi__label"><OpsIcon name="pulse" size={16} />Active users · 30 days</span>
              <strong>{engagementReady ? formatNumber(engagementReady.totals.active_users) : "—"}</strong>
              <span className="ops-kpi__foot">{engagementReady ? `${formatNumber(dau.at(-1)?.y ?? 0)} active today` : engagement.state === "ready" && engagement.data.ready === false ? "Collection not connected" : "Not available"}</span>
              <Sparkline values={dau.map((p) => p.y)} color={CHART_COLORS.brand} />
            </article>
            <article className="ops-kpi">
              <span className="ops-kpi__label"><OpsIcon name="spark" size={16} />Activity · 30 days</span>
              <strong>{engagementReady ? formatCompact(engagementReady.totals.events) : "—"}</strong>
              <span className="ops-kpi__foot">Recorded events</span>
              <Sparkline values={events.map((p) => p.y)} color={CHART_COLORS.green} />
            </article>
            <article className="ops-kpi">
              <span className="ops-kpi__label"><OpsIcon name="file" size={16} />Pending applications</span>
              <strong>{metrics ? formatNumber(metrics.applications.pending) : "—"}</strong>
              <span className="ops-kpi__foot">{metrics ? `${formatNumber(metrics.applications.approved)} approved agents` : "Not available"}</span>
              {can("agents.view") && <Link className="ops-metric-link" href="/admin/applications">Review applications</Link>}
            </article>
          </section>
          <SectionError resource={dashboard} retry={retryDashboard} what="Account totals" />

          {can("analytics.view") && <>
          <header className="ops-trend-heading">
            <h2>Activity and growth</h2>
            <div role="group" aria-label="Chart date range" className="ops-period">
              {[7, 14, 30].map(days => <button type="button" key={days} onClick={() => setPeriod(days)} aria-pressed={days === period}>{days} days</button>)}
            </div>
          </header>
          <section className="ops-grid ops-grid--wide-left">
            <article className="ops-card">
              <header className="ops-card__head"><h2>Daily active users</h2>
                {activity && <span className="ops-chip ops-chip--soft">{formatNumber(activity.average)} daily average</span>}
              </header>
              {activity && <p className="ops-chart__summary">{activity.peak.y ? `Peak of ${formatNumber(activity.peak.y)} on ${formatDate(activity.peak.x)}` : "No activity recorded"} · Includes today so far</p>}
              {engagementReady ? <TrendChart key={period} label={`Daily active users, last ${period} days`} series={[{ label: "Active users", color: CHART_COLORS.brand, points: selectedDays }]} /> : engagement.state === "ready" && engagement.data.ready === false ? <p className="ops-empty-inline">{engagement.data.message}</p> : <SectionError resource={engagement} retry={retryEngagement} what="Activity" />}
            </article>
            <article className="ops-card">
              <header className="ops-card__head"><h2>New accounts</h2>
                {signupsInPeriod && <span className="ops-chip ops-chip--soft">{formatNumber(signupsInPeriod.total)} new</span>}
              </header>
              {comparison && <p className="ops-chart__summary">Last 7 full days · {formatNumber(comparison.current)} vs {formatNumber(comparison.previous)} prior{comparison.change !== null && ` (${comparison.change > 0 ? "+" : ""}${comparison.change}%)`}</p>}
              {selectedAccounts.length ? <BarChart key={period} height={220} label="New accounts per day" color={CHART_COLORS.brand} points={selectedAccounts.map((p) => ({ label: formatDate(p.x).replace(/ \d{4}$/, ""), title: formatDate(p.x), value: p.y }))} /> : signups.state === "ready" && !signups.data.ready ? <p className="ops-empty-inline">{signups.data.message}</p> : <SectionError resource={signups} retry={retrySignups} what="Sign-ups" />}
            </article>
          </section>
          </>}
          {attention.state === "ready" ? <AttentionPanel data={attention.data} now={now} /> : <SectionError resource={attention} retry={retryAttention} what="Today's queue" />}

          {can("analytics.view") &&
          <section className="ops-grid ops-grid--three">
            <article className="ops-card">
              <header className="ops-card__head"><div><p className="ops-eyebrow">Last 30 days</p><h2>Activity by platform</h2></div></header>
              {engagementReady ? <DonutChart label="Event share by platform" centerLabel="events" slices={engagementReady.platforms.map((p) => ({ label: titleCase(String(p.platform ?? p.label ?? "unknown")).replace("Ios", "iPhone"), value: Number(p.events ?? 0) }))} /> : <p className="ops-empty-inline">Activity collection is not connected.</p>}
            </article>
            <article className="ops-card">
              <header className="ops-card__head"><div><p className="ops-eyebrow">Last 30 days</p><h2>Most used screens</h2></div><Link className="ops-link" href="/admin/reports">Full report</Link></header>
              {engagementReady ? <HBarList color={CHART_COLORS.blue} rows={(engagementReady.screens ?? []).map((s) => ({ label: s.screen, value: s.views }))} /> : <p className="ops-empty-inline">Activity collection is not connected.</p>}
            </article>
            <article className="ops-card">
              <header className="ops-card__head"><div><p className="ops-eyebrow">Milestones</p><h2>Next milestones</h2></div><Link className="ops-link" href="/admin/milestones">All milestones</Link></header>
              {nextMilestones.length ? (
                <ul className="ops-milestone-mini">
                  {nextMilestones.map((m) => (
                    <li key={m.key}>
                      <span><strong>{m.label}</strong><small>{formatNumber(m.value)} of {formatNumber(m.progress!.next)}</small></span>
                      <ProgressBar value={m.progress!.progress} tone="green" label={`${m.label}: ${Math.round(m.progress!.progress * 100)}% of the way to ${formatNumber(m.progress!.next)}`} />
                    </li>
                  ))}
                </ul>
              ) : milestones.state === "error" ? <SectionError resource={milestones} retry={retryMilestones} what="Milestones" /> : <p className="ops-empty-inline">Every tracked milestone is reached or not connected yet.</p>}
            </article>
          </section>}

          {can("support.view") && (
            <section className="ops-card">
              <header className="ops-card__head"><div><p className="ops-eyebrow">Support</p><h2>Waiting for a reply</h2></div><Link className="ops-link" href="/admin/support?queue=waiting">Open inbox</Link></header>
              {support.state === "ready" && !support.data.threaded ? <p className="ops-empty-inline">Threaded support is waiting for its database update. The inbox still shows tickets.</p>
                : waiting.length ? (
                <ul className="ops-ticket-mini">
                  {waiting.map((t) => (
                    <li key={t.id}>
                      <Link href={`/admin/support?queue=waiting&ticket=${t.id}`}>
                        <span className="ops-avatar ops-avatar--soft" aria-hidden="true">{(t.display_name ?? t.email).slice(0, 2).toUpperCase()}</span>
                        <span className="ops-ticket-mini__text"><strong>{t.subject}</strong><small>{t.display_name ?? t.email} · {titleCase(t.category)}</small></span>
                        <span className={`ops-status ${t.overdue ? "ops-status--critical" : "ops-status--attention"}`}><i aria-hidden="true" />{relativeTime(t.last_message_at, now)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : support.state === "ready" ? <p className="ops-empty-inline">No ticket is waiting for a reply.</p> : <SectionError resource={support} retry={retrySupport} what="Support" />}
            </section>
          )}
        </div>
      )}
    </PortalShell>
  );
}
