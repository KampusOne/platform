"use client";
import { useState } from "react";
import { PortalShell } from "@/components/portal-shell";
import { useAdminContext } from "@/components/admin-context";
import { CHART_COLORS, ProgressBar, TrendChart } from "./charts";
import { formatCompact, formatDate, formatNumber, relativeTime } from "./format";
import { OpsIcon } from "./icons";
import { useResource } from "./use-resource";
import type { MilestoneMetric, MilestonesResponse } from "./types";

const ICONS: Record<MilestoneMetric["key"], string> = { users: "user", active_users: "pulse", activity: "spark", website_views: "external", downloads: "upload", waitlist: "clock" };
const COLORS: Record<MilestoneMetric["key"], string> = { users: CHART_COLORS.brand, active_users: CHART_COLORS.blue, activity: CHART_COLORS.green, website_views: CHART_COLORS.blue, downloads: CHART_COLORS.brand, waitlist: CHART_COLORS.amber };

function NextUp({ metric }: { metric: MilestoneMetric }) {
  const p = metric.progress!;
  const pct = Math.round(p.progress * 100);
  const r = 46, c = 2 * Math.PI * r;
  return (
    <article className="ops-hero ops-hero--milestone">
      <div className="ops-ring" aria-hidden="true">
        <svg viewBox="0 0 110 110" width="110" height="110">
          <circle cx="55" cy="55" r={r} fill="none" stroke="rgb(255 255 255 / 18%)" strokeWidth="9" />
          <circle cx="55" cy="55" r={r} fill="none" stroke="#E9B18E" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 55 55)" />
        </svg>
        <span>{pct}%</span>
      </div>
      <div>
        <p className="ops-hero__kicker">Closest milestone</p>
        <h2><span className="ops-hero__number">{formatNumber(p.next)}</span> {metric.label.toLowerCase()}</h2>
        <p className="ops-hero__sub">{formatNumber(p.remaining)} to go from {formatNumber(metric.value)}. {metric.reached.length ? `Last reached ${formatNumber(metric.reached.at(-1)!.threshold)} on ${formatDate(metric.reached.at(-1)!.reachedAt)}.` : "This will be the first milestone for this measure."}</p>
      </div>
    </article>
  );
}

function MetricCard({ metric }: { metric: MilestoneMetric }) {
  if (metric.state === "not_connected") {
    return (
      <article className="ops-card ops-milestone ops-milestone--off">
        <header className="ops-milestone__head"><span className="ops-milestone__icon"><OpsIcon name={ICONS[metric.key]} size={18} /></span><h2>{metric.label}</h2><span className="ops-status ops-status--unknown"><i aria-hidden="true" />Not connected</span></header>
        <p className="ops-milestone__value">—</p>
        <p className="ops-milestone__note">{metric.message}</p>
        <p className="ops-milestone__def">{metric.definition}</p>
      </article>
    );
  }
  const p = metric.progress!;
  return (
    <article className="ops-card ops-milestone">
      <header className="ops-milestone__head"><span className="ops-milestone__icon" style={{ color: COLORS[metric.key] }}><OpsIcon name={ICONS[metric.key]} size={18} /></span><h2>{metric.label}</h2>{p.next === null && <span className="ops-status ops-status--clear"><i aria-hidden="true" />Top of the ladder</span>}</header>
      <p className="ops-milestone__value">{formatNumber(metric.value)}</p>
      {p.next !== null ? (
        <>
          <ProgressBar value={p.progress} tone={metric.key === "users" || metric.key === "downloads" ? "brand" : metric.key === "activity" ? "green" : "blue"} label={`${metric.label}: ${Math.round(p.progress * 100)}% from ${formatNumber(p.previous)} to ${formatNumber(p.next)}`} />
          <p className="ops-milestone__next"><span>Next: <strong>{formatNumber(p.next)}</strong></span><span>{formatNumber(p.remaining)} to go</span></p>
        </>
      ) : null}
      {metric.series.length > 1 && <TrendChart label={`${metric.label}, last 90 days`} height={120} area series={[{ label: metric.label, color: COLORS[metric.key], points: metric.series.map((s) => ({ x: s.day, y: s.value })) }]} />}
      <div className="ops-milestone__reached">
        {metric.reached.length ? metric.reached.slice(-4).reverse().map((r) => (
          <span key={r.threshold} className="ops-chip ops-chip--soft" title={r.exact ? "Exact date from the records" : "Date the dashboard first observed this level"}><OpsIcon name="check" size={14} />{formatCompact(r.threshold)} · {formatDate(r.reachedAt)}{r.exact ? "" : "*"}</span>
        )) : <span className="ops-milestone__note">No milestone reached yet.</span>}
      </div>
      <p className="ops-milestone__def">{metric.definition}{metric.coverageStartedAt ? ` Counted from ${formatDate(metric.coverageStartedAt)}.` : ""}</p>
    </article>
  );
}

export function OpsMilestones() {
  const { scopedPath, can } = useAdminContext();
  const [refresh, setRefresh] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [data, retry] = useResource<MilestonesResponse>(can("analytics.view") ? scopedPath("/v1/admin/reports/milestones/progress") : null, refresh);
  const metrics = data.state === "ready" ? data.data.metrics : [];
  const closest = metrics.filter((m) => m.state === "ready" && m.progress?.next).sort((a, b) => (b.progress!.progress) - (a.progress!.progress))[0];
  const history = metrics.flatMap((m) => m.reached.map((r) => ({ ...r, metric: m.label, key: m.key }))).sort((a, b) => b.reachedAt.localeCompare(a.reachedAt));
  return (
    <PortalShell active="admin" eyebrow="Growth" title="Milestones" description="Where KampusOne is, where it is heading, and when each milestone was reached. Celebrations no longer disappear."
      actions={<button type="button" className="ops-button ops-button--ghost" onClick={() => setRefresh((n) => n + 1)}><OpsIcon name="refresh" size={16} />Refresh</button>}>
      {data.state === "loading" ? (
        <div className="ops-skeleton" aria-busy="true" aria-label="Loading milestones"><div className="ops-skeleton__hero" /><div className="ops-skeleton__row"><div /><div /><div /></div></div>
      ) : data.state === "error" ? (
        <section className="ops-state ops-state--error" role="alert"><h2>Milestones could not load</h2><p>{data.error}</p><button type="button" className="ops-button" onClick={retry}>Try again</button></section>
      ) : (
        <div className="ops-stack">
          {closest && <NextUp metric={closest} />}
          {!data.data.recordingReady && <p className="ops-banner ops-banner--info"><OpsIcon name="alert" size={16} />Reach dates for active users, activity and website views are kept once the milestone database update is applied. Until then they show today&apos;s date.</p>}
          <section className="ops-milestone-grid" aria-label="Milestones by measure">
            {metrics.map((metric) => <MetricCard key={metric.key} metric={metric} />)}
          </section>
          <section className="ops-card">
            <header className="ops-card__head"><div><p className="ops-eyebrow">History</p><h2>Milestones reached</h2></div><span className="ops-muted">Updated {relativeTime(data.data.generatedAt)}</span></header>
            {history.length ? (
              <ol className="ops-timeline">
                {(showAll ? history : history.slice(0, 12)).map((h) => (
                  <li key={`${h.key}-${h.threshold}`}>
                    <span className="ops-timeline__dot" style={{ background: COLORS[h.key] }} aria-hidden="true" />
                    <span><strong>{formatNumber(h.threshold)} {h.metric.toLowerCase()}</strong><small>{formatDate(h.reachedAt)}{h.exact ? "" : " · first observed"}</small></span>
                  </li>
                ))}
              </ol>
            ) : <p className="ops-empty-inline">The first milestone will be listed here when it is reached.</p>}
            {history.length > 12 && <button type="button" className="ops-link-button ops-timeline__more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? "Show the latest 12" : `Show all ${history.length} milestones`}</button>}
            <p className="ops-footnote">* Dates marked with an asterisk are when the dashboard first observed the level; others come from the records themselves.</p>
          </section>
        </div>
      )}
    </PortalShell>
  );
}
