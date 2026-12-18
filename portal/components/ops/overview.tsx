"use client";
import Link from "next/link";
import { useState } from "react";
import { PortalShell } from "@/components/portal-shell";
import { AdminMilestones } from "@/components/admin-milestones";
import { useAdminContext } from "@/components/admin-context";
import { usePortalAuth } from "@/components/auth-provider";
import { BarChart, CHART_COLORS, DonutChart, HBarList, ProgressBar, Sparkline, TrendChart } from "./charts";
import { formatCompact, formatNumber, greeting, relativeTime, titleCase } from "./format";
import { OpsIcon } from "./icons";
import { useResource, type Resource } from "./use-resource";
import type { AttentionItem, AttentionResponse, DashboardMetrics, EngagementReport, MilestonesResponse, SupportList, WorkspaceReport } from "./types";

/** Fill every day of the window so missing days read as zero, not as a gap the line jumps across. */
export function fillDays<T extends { day: string }>(rows: T[], days: number, pick: (row: T) => number) {
  const byDay = new Map(rows.map((row) => [row.day, pick(row)]));
  const out: { x: string; y: number }[] = [];
  const today = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos" }).format(new Date()) + "T12:00:00Z");
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(today.getTime() - i * 86400000).toISOString().slice(0, 10);
    out.push({ x: day, y: byDay.get(day) ?? 0 });
  }
  return out;
}

const SEVERITY_LABEL: Record<AttentionItem["severity"], string> = { critical: "Act now", attention: "Waiting", clear: "Clear", unknown: "Not connected" };
const ITEM_ICON: Record<string, string> = { support: "inbox", calendar: "calendar", moderation: "flag", applications: "user", failures: "pulse", payments: "wallet" };

function SectionError({ resource, retry, what }: { resource: Resource<unknown>; retry(): void; what: string }) {
  if (resource.state !== "error") return null;
  if (resource.status === 403) return <p className="ops-empty-inline">{what} is not part of your access.</p>;
  return <div className="ops-inline-error" role="alert"><span>{what} could not load. {resource.error}</span><button type="button" className="ops-link-button" onClick={retry}>Retry</button></div>;
}

function AttentionPanel({ data, now }: { data: AttentionResponse; now: number }) {
  const open = data.items.filter((item) => item.state === "ready" && (item.count ?? 0) > 0);
  const total = open.reduce((sum, item) => sum + (item.count ?? 0), 0);
  const critical = open.filter((item) => item.severity === "critical");
  const { user } = usePortalAuth();
  const name = user?.email.split("@")[0]?.split(/[._-]/)[0];
  const ordered = [...data.items].sort((a, b) => ({ critical: 0, attention: 1, unknown: 2, clear: 3 }[a.severity] - { critical: 0, attention: 1, unknown: 2, clear: 3 }[b.severity]));
  return (
    <section className="ops-attention-grid" aria-labelledby="attention-heading">
      <article className="ops-hero">
        <p className="ops-hero__kicker">{greeting(new Date(now))}{name ? `, ${name.charAt(0).toUpperCase()}${name.slice(1)}` : ""}</p>
        <h2 id="attention-heading">{total ? <><span className="ops-hero__number">{formatNumber(total)}</span> {total === 1 ? "thing needs" : "things need"} your team today</> : "Nothing is waiting on your team right now"}</h2>
        <p className="ops-hero__sub">{critical.length ? `${critical.map((item, i) => (i ? item.label.toLowerCase() : item.label)).join(" and ")} need action first.` : total ? "Nothing is overdue. Work through the queue below." : "New tickets, drafts and reports will appear here as they arrive."}</p>
        <div className="ops-hero__actions">
          {open[0]?.href && <Link className="ops-button ops-button--light" href={open[0].href}>Start with {open[0].label.toLowerCase()} <OpsIcon name="chevron" size={16} /></Link>}
          <span className="ops-hero__stamp">Updated {relativeTime(data.generatedAt, now)}</span>
        </div>
      </article>
      <article className="ops-card ops-attention">
        <header className="ops-card__head"><div><p className="ops-eyebrow">Needs attention</p><h2>Today&apos;s queue</h2></div></header>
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
      </article>
    </section>
  );
}

export function OpsOverview() {
  const { can, scopedPath } = useAdminContext();
  const [refresh, setRefresh] = useState(0);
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
  const dau = engagementReady ? fillDays(engagementReady.daily, 30, (r) => r.active_users) : [];
  const events = engagementReady ? fillDays(engagementReady.daily, 30, (r) => r.events) : [];
  const newAccounts = signups.state === "ready" && signups.data.ready ? fillDays(signups.data.daily, 30, (r) => Number(r.events)) : [];
  const metrics = dashboard.state === "ready" ? dashboard.data.metrics : null;
  const nextMilestones = milestones.state === "ready" ? milestones.data.metrics.filter((m) => m.state === "ready" && m.progress?.next).sort((a, b) => (b.progress?.progress ?? 0) - (a.progress?.progress ?? 0)).slice(0, 3) : [];
  const waiting = support.state === "ready" && support.data.threaded ? support.data.rows.slice(0, 4) : [];

  return (
    <PortalShell active="admin" eyebrow="Operations" title="Overview" description="What needs your team's attention today, then how KampusOne is doing."
      actions={<button type="button" className="ops-button ops-button--ghost" onClick={() => { setNow(Date.now()); setRefresh((n) => n + 1); }}><OpsIcon name="refresh" size={16} />Refresh</button>}>
      <AdminMilestones />
      {loading ? (
        <div className="ops-skeleton" aria-busy="true" aria-label="Loading the overview"><div className="ops-skeleton__hero" /><div className="ops-skeleton__row"><div /><div /><div /><div /></div><div className="ops-skeleton__chart" /></div>
      ) : (
        <div className="ops-stack">
          {attention.state === "ready" ? <AttentionPanel data={attention.data} now={now} /> : <SectionError resource={attention} retry={retryAttention} what="Today's queue" />}

          <section className="ops-kpis" aria-label="Key numbers">
            <article className="ops-kpi">
              <span className="ops-kpi__label"><OpsIcon name="user" size={16} />Users</span>
              <strong>{metrics ? formatNumber(metrics.users.total) : "—"}</strong>
              <span className="ops-kpi__foot"><span className="ops-delta ops-delta--up">+{metrics ? formatNumber(metrics.users.new_30d) : "—"}</span> joined in 30 days</span>
              <Sparkline values={newAccounts.map((p) => p.y)} color={CHART_COLORS.blue} />
            </article>
            <article className="ops-kpi">
              <span className="ops-kpi__label"><OpsIcon name="pulse" size={16} />Active people · 30 days</span>
              <strong>{engagementReady ? formatNumber(engagementReady.totals.active_users) : "—"}</strong>
              <span className="ops-kpi__foot">{engagementReady ? `${formatNumber(dau.at(-1)?.y ?? 0)} active today` : engagement.state === "ready" && engagement.data.ready === false ? "Collection not connected" : "Not available"}</span>
              <Sparkline values={dau.map((p) => p.y)} color={CHART_COLORS.brand} />
            </article>
            <article className="ops-kpi">
              <span className="ops-kpi__label"><OpsIcon name="spark" size={16} />Activities · 30 days</span>
              <strong>{engagementReady ? formatCompact(engagementReady.totals.events) : "—"}</strong>
              <span className="ops-kpi__foot">Screens, posts, messages and actions</span>
              <Sparkline values={events.map((p) => p.y)} color={CHART_COLORS.green} />
            </article>
            <article className="ops-kpi">
              <span className="ops-kpi__label"><OpsIcon name="file" size={16} />Agent applications</span>
              <strong>{metrics ? formatNumber(metrics.applications.pending) : "—"}</strong>
              <span className="ops-kpi__foot">{metrics ? `${formatNumber(metrics.applications.approved)} approved agents` : "Not available"}</span>
            </article>
          </section>
          <SectionError resource={dashboard} retry={retryDashboard} what="Account totals" />

          <section className="ops-grid ops-grid--wide-left">
            <article className="ops-card">
              <header className="ops-card__head"><div><p className="ops-eyebrow">Last 30 days · WAT</p><h2>Daily active people</h2></div>{engagementReady && <span className="ops-chip ops-chip--brand">{formatNumber(engagementReady.totals.active_users)} people</span>}</header>
              {engagementReady ? <TrendChart label="Daily active people, last 30 days" series={[{ label: "Active people", color: CHART_COLORS.brand, points: dau }]} /> : engagement.state === "ready" && engagement.data.ready === false ? <p className="ops-empty-inline">{engagement.data.message}</p> : <SectionError resource={engagement} retry={retryEngagement} what="Activity" />}
            </article>
            <article className="ops-card">
              <header className="ops-card__head"><div><p className="ops-eyebrow">Last 30 days</p><h2>New accounts</h2></div>{newAccounts.length > 0 && <span className="ops-chip ops-chip--blue">{formatNumber(newAccounts.reduce((n, p) => n + p.y, 0))} new</span>}</header>
              {newAccounts.length ? <BarChart label="New accounts per day" color={CHART_COLORS.blue} points={newAccounts.map((p) => ({ label: new Date(p.x + "T12:00:00Z").getUTCDate().toString(), title: p.x, value: p.y }))} /> : signups.state === "ready" && !signups.data.ready ? <p className="ops-empty-inline">{signups.data.message}</p> : <SectionError resource={signups} retry={retrySignups} what="Sign-ups" />}
            </article>
          </section>

          <section className="ops-grid ops-grid--three">
            <article className="ops-card">
              <header className="ops-card__head"><div><p className="ops-eyebrow">Active people by platform</p><h2>Where they use KampusOne</h2></div></header>
              {engagementReady ? <DonutChart label="Active people by platform" centerLabel="people" slices={engagementReady.platforms.map((p) => ({ label: titleCase(String(p.platform ?? p.label ?? "unknown")).replace("Ios", "iPhone"), value: Number(p.active_users ?? 0) }))} /> : <p className="ops-empty-inline">Activity collection is not connected.</p>}
            </article>
            <article className="ops-card">
              <header className="ops-card__head"><div><p className="ops-eyebrow">Screen views · 30 days</p><h2>Most used screens</h2></div><Link className="ops-link" href="/admin/reports">Full report</Link></header>
              {engagementReady ? <HBarList color={CHART_COLORS.blue} rows={(engagementReady.screens ?? []).map((s) => ({ label: s.screen, value: s.views }))} /> : <p className="ops-empty-inline">Activity collection is not connected.</p>}
            </article>
            <article className="ops-card">
              <header className="ops-card__head"><div><p className="ops-eyebrow">Where we&apos;re heading</p><h2>Next milestones</h2></div><Link className="ops-link" href="/admin/milestones">All milestones</Link></header>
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
          </section>

          {can("support.view") && (
            <section className="ops-card">
              <header className="ops-card__head"><div><p className="ops-eyebrow">Support</p><h2>Waiting longest for a reply</h2></div><Link className="ops-link" href="/admin/support?queue=waiting">Open inbox</Link></header>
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
